import { beforeEach, describe, expect, it } from 'vitest';
import { authenticator } from 'otplib';
import { buildApp } from '../src/server.js';
import { store } from '../src/store.js';

const patient = {
  name: 'Ana Fictícia',
  email: 'ana@example.test',
  password: 'senha-segura-123',
  role: 'patient'
};

const doctor = {
  name: 'Dr. Caio Teste',
  email: 'caio@example.test',
  password: 'outra-senha-123',
  role: 'doctor'
};

function cookieFrom(response) {
  const header = response.headers['set-cookie'];
  const value = Array.isArray(header) ? header[0] : header;
  return value.split(';')[0];
}

async function register(app, payload) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload
  });
}

async function login(app, payload) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload
  });
}

async function enableMfa(app, cookie) {
  const setup = await app.inject({
    method: 'POST',
    url: '/api/auth/mfa/setup',
    headers: { cookie }
  });
  expect(setup.statusCode).toBe(200);

  const secret = setup.json().secret;
  const confirmation = await app.inject({
    method: 'POST',
    url: '/api/auth/mfa/confirm',
    headers: { cookie },
    payload: { totp: authenticator.generate(secret) }
  });
  expect(confirmation.statusCode).toBe(200);

  return {
    cookie: cookieFrom(confirmation),
    secret
  };
}

describe('API MedSeguro', () => {
  beforeEach(() => store.reset());

  it('serve a interface e completa cadastro, login, sessão e logout', async () => {
    const app = await buildApp();

    const home = await app.inject({ method: 'GET', url: '/' });
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain('Cuidado conectado');
    expect(home.body).toContain('Criptografia aplicada à saúde');
    expect(home.body).not.toMatch(/[A-Za-zÀ-ÿ]\?[A-Za-zÀ-ÿ]/);
    expect(home.headers['content-security-policy']).toContain("default-src 'self'");

    expect((await app.inject({ method: 'GET', url: '/api/records' })).statusCode).toBe(401);

    const created = await register(app, patient);
    expect(created.statusCode).toBe(201);

    const duplicate = await register(app, { ...patient, email: 'ANA@example.test' });
    expect(duplicate.statusCode).toBe(409);

    const rejected = await login(app, {
      email: patient.email,
      password: 'senha-incorreta'
    });
    expect(rejected.statusCode).toBe(401);
    expect(rejected.json()).toEqual({ error: 'Credenciais inválidas' });

    const accepted = await login(app, {
      email: patient.email,
      password: patient.password
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().token.split('.')).toHaveLength(3);
    expect(accepted.headers['cache-control']).toBe('no-store');

    const cookie = cookieFrom(accepted);
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie }
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().user).toMatchObject({
      name: patient.name,
      role: 'patient',
      mfaSetupRequired: false
    });

    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie }
    });
    expect(logout.statusCode).toBe(204);
    expect(logout.headers['set-cookie']).toContain('access_token=');

    await app.close();
  });

  it('exige MFA médico, confirma TOTP e isola prontuários por vínculo', async () => {
    const app = await buildApp();

    const patientResponse = await register(app, patient);
    const patientId = patientResponse.json().id;
    await register(app, doctor);

    const doctorLogin = await login(app, {
      email: doctor.email,
      password: doctor.password
    });
    expect(doctorLogin.statusCode).toBe(200);
    expect(doctorLogin.json().user.mfaSetupRequired).toBe(true);
    const limitedCookie = cookieFrom(doctorLogin);

    const blockedRecord = await app.inject({
      method: 'POST',
      url: '/api/records',
      headers: { cookie: limitedCookie },
      payload: { patientId, text: 'Registro ainda bloqueado' }
    });
    expect(blockedRecord.statusCode).toBe(403);
    expect(blockedRecord.json().code).toBe('MFA_SETUP_REQUIRED');

    const mfa = await enableMfa(app, limitedCookie);

    const replayedLogin = await login(app, {
      email: doctor.email,
      password: doctor.password,
      totp: authenticator.generate(mfa.secret)
    });
    expect(replayedLogin.statusCode).toBe(401);
    expect(replayedLogin.json().mfaRequired).toBe(true);

    const patients = await app.inject({
      method: 'GET',
      url: '/api/patients',
      headers: { cookie: mfa.cookie }
    });
    expect(patients.statusCode).toBe(200);
    expect(patients.json().items).toEqual([
      { id: patientId, name: patient.name, email: patient.email }
    ]);

    const invalidPatient = await app.inject({
      method: 'POST',
      url: '/api/records',
      headers: { cookie: mfa.cookie },
      payload: { patientId: 'inexistente', text: 'Texto fictício' }
    });
    expect(invalidPatient.statusCode).toBe(400);

    const createdRecord = await app.inject({
      method: 'POST',
      url: '/api/records',
      headers: { cookie: mfa.cookie },
      payload: {
        patientId,
        text: 'Paciente fictícia sem sinais de alarme. Manter acompanhamento.'
      }
    });
    expect(createdRecord.statusCode).toBe(201);
    const recordId = createdRecord.json().id;

    const doctorList = await app.inject({
      method: 'GET',
      url: '/api/records',
      headers: { cookie: mfa.cookie }
    });
    expect(doctorList.statusCode).toBe(200);
    expect(doctorList.json().items).toHaveLength(1);
    expect(doctorList.body).not.toContain('sem sinais de alarme');

    const patientLogin = await login(app, {
      email: patient.email,
      password: patient.password
    });
    const patientCookie = cookieFrom(patientLogin);

    const patientList = await app.inject({
      method: 'GET',
      url: '/api/records',
      headers: { cookie: patientCookie }
    });
    expect(patientList.json().items).toHaveLength(1);

    const decrypted = await app.inject({
      method: 'GET',
      url: '/api/records/' + recordId,
      headers: { cookie: patientCookie }
    });
    expect(decrypted.statusCode).toBe(200);
    expect(decrypted.json()).toMatchObject({
      id: recordId,
      patientId,
      text: 'Paciente fictícia sem sinais de alarme. Manter acompanhamento.'
    });

    const patientCannotWrite = await app.inject({
      method: 'POST',
      url: '/api/records',
      headers: { cookie: patientCookie },
      payload: { patientId, text: 'Tentativa' }
    });
    expect(patientCannotWrite.statusCode).toBe(403);

    await register(app, {
      name: 'Dra. Bia Fictícia',
      email: 'bia@example.test',
      password: 'terceira-senha-123',
      role: 'doctor'
    });
    const otherLogin = await login(app, {
      email: 'bia@example.test',
      password: 'terceira-senha-123'
    });
    const otherMfa = await enableMfa(app, cookieFrom(otherLogin));

    const unrelatedDoctor = await app.inject({
      method: 'GET',
      url: '/api/records/' + recordId,
      headers: { cookie: otherMfa.cookie }
    });
    expect(unrelatedDoctor.statusCode).toBe(403);

    await app.close();
  });
});
