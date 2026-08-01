import { readFile } from 'node:fs/promises';
import { config } from './config.js';
import { decryptField, encryptField } from './crypto.js';

class LocalCryptoProvider {
  constructor() { this.kind = 'local-aes-gcm'; }
  async init() {}
  async ping() { return true; }

  async encryptRecord(plaintext, context) {
    return { provider: this.kind, payload: encryptField(plaintext, config.fieldKey, context) };
  }

  async decryptRecord(encrypted, context) {
    return decryptField(encrypted.payload, config.fieldKey, context);
  }

  async protectMfa(secret, context) {
    return JSON.stringify({ provider: this.kind, payload: encryptField(secret, config.fieldKey, context) });
  }

  async revealMfa(value, context) {
    const encrypted = JSON.parse(value);
    return decryptField(encrypted.payload, config.fieldKey, context);
  }
}

class VaultTransitProvider {
  constructor() { this.kind = 'vault-transit'; }

  async token() {
    if (config.vaultToken) return config.vaultToken;
    if (config.vaultTokenFile) return (await readFile(config.vaultTokenFile, 'utf8')).trim();
    throw new Error('VAULT_TOKEN ou VAULT_TOKEN_FILE é obrigatório');
  }

  async request(path, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.vaultTimeoutMs);
    try {
      const response = await fetch(config.vaultAddress + path, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          'X-Vault-Token': await this.token(),
          ...(options.headers || {})
        },
        signal: controller.signal
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`Vault respondeu ${response.status}: ${body.errors?.join('; ') || 'erro'}`);
      return body;
    } finally {
      clearTimeout(timeout);
    }
  }

  async init() { await this.ping(); }

  async ping() {
    const response = await fetch(config.vaultAddress + '/v1/sys/health?standbyok=true', {
      signal: AbortSignal.timeout(config.vaultTimeoutMs)
    });
    return response.ok;
  }

  async encrypt(key, plaintext, context) {
    const body = {
      plaintext: Buffer.from(plaintext, 'utf8').toString('base64'),
      context: Buffer.from(context, 'utf8').toString('base64')
    };
    const result = await this.request(`/v1/transit/encrypt/${encodeURIComponent(key)}`, {
      method: 'POST', body: JSON.stringify(body)
    });
    return result.data.ciphertext;
  }

  async decrypt(key, ciphertext, context) {
    const body = {
      ciphertext,
      context: Buffer.from(context, 'utf8').toString('base64')
    };
    const result = await this.request(`/v1/transit/decrypt/${encodeURIComponent(key)}`, {
      method: 'POST', body: JSON.stringify(body)
    });
    return Buffer.from(result.data.plaintext, 'base64').toString('utf8');
  }

  async encryptRecord(plaintext, context) {
    return {
      provider: this.kind,
      ciphertext: await this.encrypt(config.vaultRecordKey, plaintext, context)
    };
  }

  async decryptRecord(encrypted, context) {
    return this.decrypt(config.vaultRecordKey, encrypted.ciphertext, context);
  }

  async protectMfa(secret, context) {
    return JSON.stringify({
      provider: this.kind,
      ciphertext: await this.encrypt(config.vaultMfaKey, secret, context)
    });
  }

  async revealMfa(value, context) {
    const encrypted = JSON.parse(value);
    return this.decrypt(config.vaultMfaKey, encrypted.ciphertext, context);
  }
}

export const cryptoProvider = config.vaultAddress
  ? new VaultTransitProvider()
  : new LocalCryptoProvider();
