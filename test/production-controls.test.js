import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/server.js';
import { store } from '../src/store.js';
import { securityState } from '../src/cache.js';
import { hashPassword } from '../src/crypto.js';

function bearer(token) {
  return { authorization: `Bearer ${token}` };
}

describe('controles de operação persistente', () => {
  beforeEach(async () => {
    await store.reset();
    securityState.reset();
  });

  it('bloqueia médico pendente e permite aprovação administrativa auditada', async () => {
    const app = await buildApp();
    const admin = await store.createUser({
      name: 'Admin Fictício',
      email: 'admin@example.test',
      passwordHash: await hashPassword('senha-admin-123'),
      role: 'admin',
      doctorStatus: 'approved',
      mfaSecret: null,
      mfaPendingSecret: null
    });
    const doctor = await store.createUser({
      name: 'Dra. Pendente',
      email: 'pendente@example.test',
      passwordHash: await hashPassword('senha-medica-123'),
      role: 'doctor',
      doctorStatus: 'pending',
      mfaSecret: null,
      mfaPendingSecret: null
    });

    const blocked = await app.inject({
      method: 'POST', url: '/api/auth/login',
      payload: { email: doctor.email, password: 'senha-medica-123' }
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().code).toBe('DOCTOR_PENDING_APPROVAL');

    const adminLogin = await app.inject({
      method: 'POST', url: '/api/auth/login',
      payload: { email: admin.email, password: 'senha-admin-123' }
    });
    expect(adminLogin.statusCode).toBe(200);
    const adminToken = adminLogin.json().token;

    const pending = await app.inject({
      method: 'GET', url: '/api/admin/doctors?status=pending', headers: bearer(adminToken)
    });
    expect(pending.json().items).toHaveLength(1);

    const approved = await app.inject({
      method: 'POST', url: `/api/admin/doctors/${doctor.id}/approve`, headers: bearer(adminToken)
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().user.doctorStatus).toBe('approved');

    const accepted = await app.inject({
      method: 'POST', url: '/api/auth/login',
      payload: { email: doctor.email, password: 'senha-medica-123' }
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().user.mfaSetupRequired).toBe(true);

    const audit = await app.inject({
      method: 'GET', url: '/api/admin/audit', headers: bearer(adminToken)
    });
    expect(audit.statusCode).toBe(200);
    expect(audit.json().items.some((event) => event.action === 'doctor.approve')).toBe(true);
    expect(JSON.stringify(audit.json())).not.toContain('senha-medica-123');
    await app.close();
  });

  it('revoga o JWT no logout e rejeita sua reutilização', async () => {
    const app = await buildApp();
    await app.inject({
      method: 'POST', url: '/api/auth/register',
      payload: {
        name: 'Paciente Revogação', email: 'revogacao@example.test',
        password: 'senha-segura-123', role: 'patient'
      }
    });
    const login = await app.inject({
      method: 'POST', url: '/api/auth/login',
      payload: { email: 'revogacao@example.test', password: 'senha-segura-123' }
    });
    const token = login.json().token;
    const logout = await app.inject({
      method: 'POST', url: '/api/auth/logout', headers: bearer(token)
    });
    expect(logout.statusCode).toBe(204);

    const reused = await app.inject({
      method: 'GET', url: '/api/auth/me', headers: bearer(token)
    });
    expect(reused.statusCode).toBe(401);
    await app.close();
  });
});
