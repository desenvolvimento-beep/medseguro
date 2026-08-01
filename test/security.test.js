import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/server.js';
import { store } from '../src/store.js';

describe('controles de segurança HTTP', () => {
  beforeEach(() => store.reset());

  it('aplica cabeçalhos defensivos e impede cache das respostas da API', async () => {
    const app = await buildApp();

    const page = await app.inject({ method: 'GET', url: '/' });
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-security-policy']).toContain("default-src 'self'");
    expect(page.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(page.headers['x-content-type-options']).toBe('nosniff');
    expect(page.headers['referrer-policy']).toBe('no-referrer');

    const api = await app.inject({ method: 'GET', url: '/api/records' });
    expect(api.statusCode).toBe(401);
    expect(api.headers['cache-control']).toBe('no-store');

    await app.close();
  });

  it('limita tentativas repetidas de login', async () => {
    const app = await buildApp();
    const request = {
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email: 'inexistente@example.test',
        password: 'senha-incorreta'
      }
    };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await app.inject(request);
      expect(response.statusCode).toBe(401);
    }

    const blocked = await app.inject(request);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();

    await app.close();
  });

  it('rejeita cadastros inválidos e corpos maiores que o limite', async () => {
    const app = await buildApp();

    const invalidRegistration = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        name: 'A',
        email: 'email-invalido',
        password: 'curta',
        role: 'administrator'
      }
    });
    expect(invalidRegistration.statusCode).toBe(400);

    const oversizedRequest = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        name: 'Paciente Fictício',
        email: 'grande@example.test',
        password: 'senha-segura-123',
        role: 'patient',
        padding: 'x'.repeat(40_000)
      }
    });
    expect(oversizedRequest.statusCode).toBe(413);

    await app.close();
  });
});
