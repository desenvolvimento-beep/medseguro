import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { hashPassword, verifyPassword, encryptField, decryptField } from '../src/crypto.js';

describe('propriedades criptográficas', () => {
  it('armazena senha como Argon2id e valida sem recuperar o original', async () => {
    const hash = await hashPassword('uma-senha-bem-longa');
    expect(hash).toMatch(/^\$argon2id\$/);
    expect(hash).not.toContain('uma-senha-bem-longa');
    expect(await verifyPassword(hash, 'uma-senha-bem-longa')).toBe(true);
    expect(await verifyPassword(hash, 'senha-incorreta')).toBe(false);
  });
  it('AEAD recupera dado autêntico e rejeita adulteração', () => {
    const key = crypto.randomBytes(32);
    const encrypted = encryptField('diagnóstico fictício', key, 'paciente-1');
    expect(decryptField(encrypted, key, 'paciente-1')).toBe('diagnóstico fictício');
    encrypted.ciphertext = `A${encrypted.ciphertext.slice(1)}`;
    expect(() => decryptField(encrypted, key, 'paciente-1')).toThrow();
  });
  it('usa nonce novo em cada cifragem', () => {
    const key = crypto.randomBytes(32);
    expect(encryptField('igual', key).iv).not.toBe(encryptField('igual', key).iv);
  });
});
