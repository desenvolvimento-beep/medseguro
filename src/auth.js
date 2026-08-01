import crypto from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { authenticator } from 'otplib';
import { config } from './config.js';
import { securityState } from './cache.js';

export async function issueToken(user) {
  return new SignJWT({
    role: user.role,
    name: user.name,
    mfa: user.role !== 'doctor' || Boolean(user.mfaSecret)
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.id)
    .setIssuer(config.issuer)
    .setAudience(config.audience)
    .setIssuedAt()
    .setExpirationTime('10m')
    .setJti(crypto.randomUUID())
    .sign(config.jwtKey);
}

export async function authenticate(request, reply) {
  const authorization = request.headers.authorization;
  const bearer = typeof authorization === 'string' && /^Bearer\s+/i.test(authorization)
    ? authorization.replace(/^Bearer\s+/i, '')
    : null;
  const token = request.cookies.access_token || bearer;
  if (!token) return reply.code(401).send({ error: 'Autenticação necessária' });
  try {
    const { payload } = await jwtVerify(token, config.jwtKey, {
      algorithms: ['HS256'], issuer: config.issuer, audience: config.audience
    });
    if (await securityState.isRevoked(payload.jti)) {
      return reply.code(401).send({ error: 'Sessão revogada' });
    }
    request.user = payload;
    request.sessionToken = token;
  } catch {
    return reply.code(401).send({ error: 'Token inválido ou expirado' });
  }
}

export async function revokeSession(payload) {
  await securityState.revoke(payload?.jti, payload?.exp);
}

export async function verifyTotpOnce(userId, secret, token) {
  if (!/^\d{6}$/.test(token)) return false;
  if (!authenticator.check(token, secret)) return false;
  return securityState.claimTotp(userId, token);
}

export { authenticator };
