import crypto from 'node:crypto';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { hashPassword, verifyPassword } from './crypto.js';
import { store } from './store.js';
import { securityState } from './cache.js';
import { cryptoProvider } from './vault.js';
import {
  authenticate,
  issueToken,
  authenticator,
  revokeSession,
  verifyTotpOnce
} from './auth.js';

const publicDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const cookieOptions = {
  httpOnly: true,
  secure: config.production,
  sameSite: 'strict',
  path: '/',
  maxAge: 600
};

let servicesInitialized = false;

function setSession(reply, token) {
  reply.setCookie('access_token', token, cookieOptions);
}

function publicUser(user) {
  const doctor = user.role === 'doctor';
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    doctorStatus: doctor ? user.doctorStatus : null,
    mfaEnabled: doctor && Boolean(user.mfaSecret),
    mfaSetupRequired: doctor && user.doctorStatus === 'approved' && !user.mfaSecret
  };
}

async function initializeServices() {
  if (servicesInitialized) return;
  await store.init();
  await securityState.init();
  await cryptoProvider.init();

  if (config.requireDoctorApproval && (!config.adminEmail || !config.adminPassword)) {
    throw new Error('ADMIN_EMAIL e ADMIN_PASSWORD são obrigatórios quando a aprovação médica está ativa');
  }
  if (config.adminEmail && config.adminPassword) {
    if (config.adminPassword.length < 12) throw new Error('ADMIN_PASSWORD deve ter pelo menos 12 caracteres');
    const existing = await store.findByEmail(config.adminEmail);
    if (!existing) {
      await store.createUser({
        name: 'Administração MedSeguro',
        email: config.adminEmail,
        role: 'admin',
        doctorStatus: 'approved',
        passwordHash: await hashPassword(config.adminPassword),
        mfaSecret: null,
        mfaPendingSecret: null
      });
    } else if (existing.role !== 'admin') {
      throw new Error('ADMIN_EMAIL já pertence a uma conta que não é administrativa');
    }
  }
  servicesInitialized = true;
}

function ipHash(request) {
  return crypto.createHmac('sha256', config.auditKey).update(String(request.ip || 'unknown')).digest('hex');
}

async function audit(request, event) {
  try {
    await store.audit({ ...event, ipHash: ipHash(request) });
  } catch (error) {
    request.log.error({ err: error, action: event.action }, 'falha ao registrar auditoria');
  }
}

async function requireAdmin(request, reply) {
  const user = await store.findUser(request.user.sub);
  if (!user || user.role !== 'admin') {
    reply.code(403).send({ error: 'Acesso administrativo necessário' });
    return null;
  }
  return user;
}

async function requireDoctorWithMfa(request, reply) {
  const user = await store.findUser(request.user.sub);
  if (!user || user.role !== 'doctor') {
    reply.code(403).send({ error: 'Acesso exclusivo para médicos' });
    return null;
  }
  if (user.doctorStatus !== 'approved') {
    reply.code(403).send({ error: 'Cadastro médico aguardando aprovação', code: 'DOCTOR_PENDING_APPROVAL' });
    return null;
  }
  if (!user.mfaSecret || request.user.mfa !== true) {
    reply.code(403).send({
      error: 'Ative o segundo fator antes de acessar dados clínicos',
      code: 'MFA_SETUP_REQUIRED'
    });
    return null;
  }
  return user;
}

function recordContext(record) {
  return record.patientId + ':' + record.doctorId;
}

async function recordSummary(record) {
  const [patient, doctor] = await Promise.all([
    store.findUser(record.patientId),
    store.findUser(record.doctorId)
  ]);
  return {
    id: record.id,
    patientId: record.patientId,
    patientName: patient?.name || 'Paciente',
    doctorId: record.doctorId,
    doctorName: doctor?.name || 'Médico(a)',
    createdAt: record.createdAt
  };
}

async function servePublic(reply, filename, contentType) {
  const body = await readFile(path.join(publicDirectory, filename));
  return reply
    .type(contentType)
    .header('Cache-Control', filename === 'index.html' ? 'no-cache' : 'public, max-age=3600')
    .send(body);
}

export async function buildApp() {
  await initializeServices();

  const app = Fastify({
    logger: process.env.NODE_ENV === 'test' ? false : {
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers.set-cookie']
    },
    trustProxy: true,
    bodyLimit: 32_768
  });

  await app.register(cookie, { secret: config.cookieKey.toString('hex') });
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], baseUri: ["'self'"], connectSrc: ["'self'"],
        fontSrc: ["'self'"], formAction: ["'self'"], frameAncestors: ["'none'"],
        imgSrc: ["'self'", 'data:'], objectSrc: ["'none'"], scriptSrc: ["'self'"], styleSrc: ["'self'"]
      }
    },
    crossOriginEmbedderPolicy: false,
    hsts: config.production
  });
  await app.register(rateLimit, {
    global: false,
    ...(securityState.redis ? { redis: securityState.redis } : {})
  });

  app.addHook('onSend', async (request, reply, payload) => {
    if (request.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error }, 'erro não tratado');
    if (error.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send({
        statusCode: error.statusCode,
        error: error.name === 'FastifyError' ? 'Requisição inválida' : error.name,
        message: error.message
      });
    }
    return reply.code(500).send({ error: 'Falha interna. Tente novamente.' });
  });

  app.get('/health', async (_request, reply) => {
    const checks = await Promise.allSettled([
      store.ping(), securityState.ping(), cryptoProvider.ping()
    ]);
    const names = ['database', 'redis', 'vault'];
    const dependencies = Object.fromEntries(checks.map((check, index) => [
      names[index], check.status === 'fulfilled' && check.value ? 'ok' : 'error'
    ]));
    const healthy = Object.values(dependencies).every((status) => status === 'ok');
    return reply.code(healthy ? 200 : 503).send({
      status: healthy ? 'ok' : 'degraded',
      service: 'medseguro',
      storage: store.kind,
      securityState: securityState.kind,
      cryptography: cryptoProvider.kind,
      dependencies,
      time: new Date().toISOString()
    });
  });

  app.get('/', async (_request, reply) => servePublic(reply, 'index.html', 'text/html; charset=utf-8'));
  app.get('/styles.css', async (_request, reply) => servePublic(reply, 'styles.css', 'text/css; charset=utf-8'));
  app.get('/app.js', async (_request, reply) => servePublic(reply, 'app.js', 'text/javascript; charset=utf-8'));
  app.get('/favicon.svg', async (_request, reply) => servePublic(reply, 'favicon.svg', 'image/svg+xml'));

  app.post('/api/auth/register', async (request, reply) => {
    const { name, email, password, role = 'patient' } = request.body || {};
    const normalizedName = typeof name === 'string' ? name.trim() : '';
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (
      normalizedName.length < 2 || normalizedName.length > 100 ||
      !/^\S+@\S+\.\S+$/.test(normalizedEmail) || typeof password !== 'string' ||
      password.length < 12 || password.length > 256
    ) {
      await audit(request, { action: 'auth.register', outcome: 'denied', metadata: { reason: 'validation' } });
      return reply.code(400).send({ error: 'Nome, e-mail válido e senha com 12+ caracteres são obrigatórios' });
    }
    if (!['patient', 'doctor'].includes(role)) {
      return reply.code(400).send({ error: 'Perfil inválido' });
    }

    try {
      const user = await store.createUser({
        name: normalizedName,
        email: normalizedEmail,
        role,
        passwordHash: await hashPassword(password),
        mfaSecret: null,
        mfaPendingSecret: null,
        doctorStatus: role === 'doctor' && config.requireDoctorApproval ? 'pending' : 'approved'
      });
      await audit(request, {
        actorId: user.id, action: 'auth.register', outcome: 'success', targetType: 'user', targetId: user.id,
        metadata: { role: user.role, doctorStatus: user.doctorStatus }
      });
      return reply.code(201).send({
        id: user.id, name: user.name, role: user.role, doctorStatus: user.doctorStatus,
        message: user.doctorStatus === 'pending' ? 'Cadastro enviado para aprovação administrativa' : 'Conta criada'
      });
    } catch (error) {
      if (error.message === 'EMAIL_EXISTS') return reply.code(409).send({ error: 'E-mail já cadastrado' });
      throw error;
    }
  });

  app.post('/api/auth/login', {
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } }
  }, async (request, reply) => {
    const { email, password, totp } = request.body || {};
    const user = await store.findByEmail(typeof email === 'string' ? email : '');
    if (!user || typeof password !== 'string' || !(await verifyPassword(user.passwordHash, password))) {
      await audit(request, { action: 'auth.login', outcome: 'denied', metadata: { reason: 'credentials' } });
      return reply.code(401).send({ error: 'Credenciais inválidas' });
    }
    if (user.role === 'doctor' && user.doctorStatus !== 'approved') {
      await audit(request, {
        actorId: user.id, action: 'auth.login', outcome: 'denied', targetType: 'user', targetId: user.id,
        metadata: { reason: 'doctor_pending' }
      });
      return reply.code(403).send({
        error: user.doctorStatus === 'rejected'
          ? 'Cadastro médico não aprovado'
          : 'Cadastro médico aguardando aprovação administrativa',
        code: 'DOCTOR_PENDING_APPROVAL'
      });
    }
    if (user.role === 'doctor' && user.mfaSecret) {
      const secret = await cryptoProvider.revealMfa(user.mfaSecret, `mfa:${user.id}`);
      if (!(await verifyTotpOnce(user.id, secret, String(totp || '')))) {
        await audit(request, {
          actorId: user.id, action: 'auth.login', outcome: 'denied', targetType: 'user', targetId: user.id,
          metadata: { reason: 'mfa' }
        });
        return reply.code(401).send({ error: 'Segundo fator inválido ou já utilizado', mfaRequired: true });
      }
    }

    const token = await issueToken(user);
    setSession(reply, token);
    await audit(request, {
      actorId: user.id, action: 'auth.login', outcome: 'success', targetType: 'user', targetId: user.id,
      metadata: { role: user.role }
    });
    return { token, expiresIn: 600, user: publicUser(user) };
  });

  app.get('/api/auth/me', { preHandler: authenticate }, async (request, reply) => {
    const user = await store.findUser(request.user.sub);
    if (!user) return reply.code(401).send({ error: 'Sessão inválida' });
    return { user: publicUser(user) };
  });

  app.post('/api/auth/logout', { preHandler: authenticate }, async (request, reply) => {
    await revokeSession(request.user);
    await audit(request, {
      actorId: request.user.sub, action: 'auth.logout', outcome: 'success', targetType: 'user', targetId: request.user.sub
    });
    reply.clearCookie('access_token', { path: '/', secure: config.production, sameSite: 'strict' });
    return reply.code(204).send();
  });

  app.post('/api/auth/mfa/setup', { preHandler: authenticate }, async (request, reply) => {
    const user = await store.findUser(request.user.sub);
    if (!user || user.role !== 'doctor' || user.doctorStatus !== 'approved') {
      return reply.code(403).send({ error: 'MFA disponível para médicos aprovados' });
    }
    if (user.mfaSecret) return reply.code(409).send({ error: 'Segundo fator já está ativo' });

    const secret = authenticator.generateSecret();
    const protectedSecret = await cryptoProvider.protectMfa(secret, `mfa:${user.id}`);
    await store.updateUser(user.id, { mfaPendingSecret: protectedSecret });
    await audit(request, {
      actorId: user.id, action: 'mfa.setup', outcome: 'success', targetType: 'user', targetId: user.id
    });
    return { secret, otpauth: authenticator.keyuri(user.email, 'MedSeguro', secret) };
  });

  app.post('/api/auth/mfa/confirm', { preHandler: authenticate }, async (request, reply) => {
    const user = await store.findUser(request.user.sub);
    if (!user || user.role !== 'doctor' || user.doctorStatus !== 'approved') {
      return reply.code(403).send({ error: 'MFA disponível para médicos aprovados' });
    }
    if (user.mfaSecret) return reply.code(409).send({ error: 'Segundo fator já está ativo' });
    if (!user.mfaPendingSecret) return reply.code(400).send({ error: 'Inicie a configuração do segundo fator' });

    const secret = await cryptoProvider.revealMfa(user.mfaPendingSecret, `mfa:${user.id}`);
    const token = String(request.body?.totp || '');
    if (!(await verifyTotpOnce(user.id, secret, token))) {
      await audit(request, {
        actorId: user.id, action: 'mfa.confirm', outcome: 'denied', targetType: 'user', targetId: user.id
      });
      return reply.code(400).send({ error: 'Código inválido ou já utilizado' });
    }

    const updated = await store.updateUser(user.id, {
      mfaSecret: user.mfaPendingSecret,
      mfaPendingSecret: null
    });
    const sessionToken = await issueToken(updated);
    setSession(reply, sessionToken);
    await audit(request, {
      actorId: user.id, action: 'mfa.confirm', outcome: 'success', targetType: 'user', targetId: user.id
    });
    return { enabled: true, token: sessionToken, user: publicUser(updated) };
  });

  app.get('/api/patients', { preHandler: authenticate }, async (request, reply) => {
    if (!(await requireDoctorWithMfa(request, reply))) return;
    const users = await store.listUsersByRole('patient');
    return {
      items: users
        .map((user) => ({ id: user.id, name: user.name, email: user.email }))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    };
  });

  app.post('/api/records', { preHandler: authenticate }, async (request, reply) => {
    const { patientId, text } = request.body || {};
    const doctor = await requireDoctorWithMfa(request, reply);
    if (!doctor) return;
    const patient = typeof patientId === 'string' ? await store.findUser(patientId) : null;
    if (!patient || patient.role !== 'patient') return reply.code(400).send({ error: 'Selecione um paciente válido' });
    if (typeof text !== 'string' || !text.trim() || text.length > 10_000) {
      return reply.code(400).send({ error: 'O prontuário deve conter entre 1 e 10.000 caracteres' });
    }

    const draft = { patientId: patient.id, doctorId: doctor.id };
    const record = await store.createRecord({
      ...draft,
      encrypted: await cryptoProvider.encryptRecord(text.trim(), recordContext(draft))
    });
    await audit(request, {
      actorId: doctor.id, action: 'record.create', outcome: 'success', targetType: 'record', targetId: record.id,
      metadata: { patientId: patient.id }
    });
    return reply.code(201).send(await recordSummary(record));
  });

  app.get('/api/records', { preHandler: authenticate }, async (request, reply) => {
    const user = await store.findUser(request.user.sub);
    if (!user) return reply.code(401).send({ error: 'Sessão inválida' });
    if (user.role === 'admin') return reply.code(403).send({ error: 'Administradores não acessam prontuários' });
    if (user.role === 'doctor' && !(await requireDoctorWithMfa(request, reply))) return;
    const records = await store.listRecordsForUser(user);
    const items = await Promise.all(records.map(recordSummary));
    return { items: items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
  });

  app.get('/api/records/:id', { preHandler: authenticate }, async (request, reply) => {
    const record = await store.findRecord(request.params.id);
    if (!record) return reply.code(404).send({ error: 'Prontuário não encontrado' });
    const user = await store.findUser(request.user.sub);
    if (!user) return reply.code(401).send({ error: 'Sessão inválida' });
    if (user.role === 'admin') return reply.code(403).send({ error: 'Administradores não acessam prontuários' });

    if (user.role === 'doctor') {
      if (!(await requireDoctorWithMfa(request, reply))) return;
      if (record.doctorId !== user.id) return reply.code(403).send({ error: 'Acesso negado' });
    } else if (record.patientId !== user.id) {
      return reply.code(403).send({ error: 'Acesso negado' });
    }

    try {
      const summary = await recordSummary(record);
      const text = await cryptoProvider.decryptRecord(record.encrypted, recordContext(record));
      await audit(request, {
        actorId: user.id, action: 'record.read', outcome: 'success', targetType: 'record', targetId: record.id
      });
      return { ...summary, text };
    } catch (error) {
      await audit(request, {
        actorId: user.id, action: 'record.read', outcome: 'error', targetType: 'record', targetId: record.id,
        metadata: { reason: 'integrity' }
      });
      request.log.error({ err: error, recordId: record.id }, 'falha de integridade');
      return reply.code(500).send({ error: 'Falha de integridade do prontuário' });
    }
  });

  app.get('/api/admin/doctors', { preHandler: authenticate }, async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    const status = ['pending', 'approved', 'rejected'].includes(request.query?.status)
      ? request.query.status
      : undefined;
    const doctors = await store.listDoctors(status);
    return { items: doctors.map(publicUser) };
  });

  app.post('/api/admin/doctors/:id/approve', { preHandler: authenticate }, async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;
    const doctor = await store.findUser(request.params.id);
    if (!doctor || doctor.role !== 'doctor') return reply.code(404).send({ error: 'Médico não encontrado' });
    const updated = await store.updateUser(doctor.id, { doctorStatus: 'approved' });
    await audit(request, {
      actorId: admin.id, action: 'doctor.approve', outcome: 'success', targetType: 'user', targetId: doctor.id
    });
    return { user: publicUser(updated) };
  });

  app.post('/api/admin/doctors/:id/reject', { preHandler: authenticate }, async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;
    const doctor = await store.findUser(request.params.id);
    if (!doctor || doctor.role !== 'doctor') return reply.code(404).send({ error: 'Médico não encontrado' });
    const updated = await store.updateUser(doctor.id, { doctorStatus: 'rejected' });
    await audit(request, {
      actorId: admin.id, action: 'doctor.reject', outcome: 'success', targetType: 'user', targetId: doctor.id
    });
    return { user: publicUser(updated) };
  });

  app.get('/api/admin/audit', { preHandler: authenticate }, async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    return { items: await store.listAudit(request.query?.limit) };
  });

  return app;
}

if (process.env.NODE_ENV !== 'test') {
  const app = await buildApp();
  await app.listen({ port: config.port, host: '0.0.0.0' });
}
