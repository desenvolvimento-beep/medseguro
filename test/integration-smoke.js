import { authenticator } from 'otplib';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const baseUrl = (process.env.MEDSEGURO_BASE_URL || 'https://localhost').replace(/\/$/, '');
const adminEmail = process.env.ADMIN_EMAIL;
const adminPassword = process.env.ADMIN_PASSWORD;
if (!adminEmail || !adminPassword) throw new Error('ADMIN_EMAIL e ADMIN_PASSWORD são obrigatórios');

const suffix = Date.now().toString(36);
const patient = {
  name: 'Paciente Integração',
  email: `paciente-${suffix}@example.test`,
  password: 'senha-paciente-123',
  role: 'patient'
};
const doctor = {
  name: 'Dra. Integração',
  email: `medica-${suffix}@example.test`,
  password: 'senha-medica-123',
  role: 'doctor'
};

async function request(path, { method = 'GET', token, body, expected = 200 } = {}) {
  const response = await fetch(baseUrl + path, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const data = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (response.status !== expected) {
    throw new Error(`${method} ${path}: esperado ${expected}, recebido ${response.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

function passed(message) { console.log(`✓ ${message}`); }

const health = await request('/health');
if (health.storage !== 'postgresql' || health.securityState !== 'redis' || health.cryptography !== 'vault-transit') {
  throw new Error(`Dependências externas não ativas: ${JSON.stringify(health)}`);
}
passed('PostgreSQL, Redis e Vault Transit ativos');

await request('/api/auth/register', { method: 'POST', body: patient, expected: 201 });
const doctorRegistration = await request('/api/auth/register', { method: 'POST', body: doctor, expected: 201 });
if (doctorRegistration.doctorStatus !== 'pending') throw new Error('Médico deveria aguardar aprovação');
await request('/api/auth/login', {
  method: 'POST', body: { email: doctor.email, password: doctor.password }, expected: 403
});
passed('cadastro médico bloqueado até aprovação administrativa');

const adminLogin = await request('/api/auth/login', {
  method: 'POST', body: { email: adminEmail, password: adminPassword }
});
const pending = await request('/api/admin/doctors?status=pending', { token: adminLogin.token });
const pendingDoctor = pending.items.find((item) => item.email === doctor.email);
if (!pendingDoctor) throw new Error('Solicitação médica não apareceu no painel administrativo');
await request(`/api/admin/doctors/${pendingDoctor.id}/approve`, {
  method: 'POST', token: adminLogin.token
});
passed('médico aprovado por administrador');

const doctorLogin = await request('/api/auth/login', {
  method: 'POST', body: { email: doctor.email, password: doctor.password }
});
const setup = await request('/api/auth/mfa/setup', { method: 'POST', token: doctorLogin.token });
const confirmation = await request('/api/auth/mfa/confirm', {
  method: 'POST', token: doctorLogin.token, body: { totp: authenticator.generate(setup.secret) }
});
passed('segredo TOTP protegido pelo Vault e MFA confirmado');

const patients = await request('/api/patients', { token: confirmation.token });
const storedPatient = patients.items.find((item) => item.email === patient.email);
if (!storedPatient) throw new Error('Paciente não persistido no PostgreSQL');
const text = 'Prontuário fictício do teste persistente.';
const record = await request('/api/records', {
  method: 'POST', token: confirmation.token, body: { patientId: storedPatient.id, text }, expected: 201
});

const patientLogin = await request('/api/auth/login', {
  method: 'POST', body: { email: patient.email, password: patient.password }
});
const opened = await request(`/api/records/${record.id}`, { token: patientLogin.token });
if (opened.text !== text) throw new Error('Prontuário persistido não foi recuperado corretamente');
passed('prontuário cifrado pelo Vault, persistido e autorizado');

await request('/api/auth/logout', { method: 'POST', token: patientLogin.token, expected: 204 });
await request('/api/auth/me', { token: patientLogin.token, expected: 401 });
passed('sessão revogada no Redis após logout');

const audit = await request('/api/admin/audit?limit=100', { token: adminLogin.token });
if (!audit.items.some((event) => event.action === 'record.create')) throw new Error('Evento de prontuário ausente da auditoria');
if (JSON.stringify(audit).includes(text)) throw new Error('Auditoria contém texto clínico');
passed('auditoria registrada sem conteúdo clínico');

console.log('\nIntegração MedSeguro: 7 verificações aprovadas.');
