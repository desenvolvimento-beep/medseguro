import crypto from 'node:crypto';

const production = process.env.NODE_ENV === 'production';

function booleanValue(name, fallback) {
  const value = process.env[name];
  if (value == null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function base64Key(name, required = false) {
  const configured = process.env[name];
  if (configured) {
    const value = Buffer.from(configured, 'base64');
    if (value.length !== 32) throw new Error(`${name} deve conter 32 bytes em Base64`);
    return value;
  }
  if (required) throw new Error(`${name} é obrigatório neste ambiente`);
  return crypto.randomBytes(32);
}

const vaultAddress = process.env.VAULT_ADDR?.replace(/\/$/, '') || null;
const cookieKey = base64Key('COOKIE_SECRET', production);

export const config = {
  port: Number(process.env.PORT || 3000),
  production,
  issuer: 'medseguro-api',
  audience: 'medseguro-web',
  jwtKey: base64Key('JWT_SECRET', production),
  cookieKey,
  auditKey: process.env.AUDIT_HMAC_KEY
    ? base64Key('AUDIT_HMAC_KEY', true)
    : cookieKey,
  fieldKey: vaultAddress ? null : base64Key('FIELD_KEY', production),
  databaseUrl: process.env.DATABASE_URL || null,
  databasePoolSize: Math.max(1, Number(process.env.DATABASE_POOL_SIZE || 10)),
  redisUrl: process.env.REDIS_URL || null,
  redisPrefix: process.env.REDIS_PREFIX || 'medseguro:',
  vaultAddress,
  vaultToken: process.env.VAULT_TOKEN || null,
  vaultTokenFile: process.env.VAULT_TOKEN_FILE || null,
  vaultRecordKey: process.env.VAULT_RECORD_KEY || 'medseguro-records',
  vaultMfaKey: process.env.VAULT_MFA_KEY || 'medseguro-mfa',
  vaultTimeoutMs: Math.max(1_000, Number(process.env.VAULT_TIMEOUT_MS || 5_000)),
  requireDoctorApproval: booleanValue('REQUIRE_DOCTOR_APPROVAL', production),
  adminEmail: process.env.ADMIN_EMAIL?.trim().toLowerCase() || null,
  adminPassword: process.env.ADMIN_PASSWORD || null
};
