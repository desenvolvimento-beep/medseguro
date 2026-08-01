import crypto from 'node:crypto';
import Redis from 'ioredis';
import { config } from './config.js';

class SecurityState {
  constructor() {
    this.redis = config.redisUrl
      ? new Redis(config.redisUrl, {
          lazyConnect: true,
          connectTimeout: 5_000,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
          keyPrefix: config.redisPrefix
        })
      : null;
    this.replay = new Map();
    this.revoked = new Map();
    this.initialized = false;
    this.kind = this.redis ? 'redis' : 'memory';
  }

  async init() {
    if (!this.redis || this.initialized) return;
    await this.redis.connect();
    await this.redis.ping();
    this.initialized = true;
  }

  async ping() {
    if (!this.redis) return true;
    return (await this.redis.ping()) === 'PONG';
  }

  async close() {
    if (this.redis && this.initialized) {
      await this.redis.quit();
      this.initialized = false;
    }
  }

  replayKey(userId, token) {
    return 'totp:' + crypto.createHash('sha256').update(`${userId}:${token}`).digest('hex');
  }

  async claimTotp(userId, token, ttlSeconds = 90) {
    const key = this.replayKey(userId, token);
    if (this.redis) return (await this.redis.set(key, '1', 'EX', ttlSeconds, 'NX')) === 'OK';

    const now = Date.now();
    for (const [candidate, expiresAt] of this.replay) {
      if (expiresAt <= now) this.replay.delete(candidate);
    }
    if (this.replay.has(key)) return false;
    this.replay.set(key, now + ttlSeconds * 1_000);
    return true;
  }

  async revoke(jti, expiresAtSeconds) {
    if (!jti) return;
    const ttl = Math.max(1, Number(expiresAtSeconds || 0) - Math.floor(Date.now() / 1_000));
    if (this.redis) {
      await this.redis.set(`revoked:${jti}`, '1', 'EX', ttl);
      return;
    }
    this.revoked.set(jti, Date.now() + ttl * 1_000);
  }

  async isRevoked(jti) {
    if (!jti) return false;
    if (this.redis) return Boolean(await this.redis.get(`revoked:${jti}`));
    const expiresAt = this.revoked.get(jti);
    if (!expiresAt) return false;
    if (expiresAt <= Date.now()) {
      this.revoked.delete(jti);
      return false;
    }
    return true;
  }

  reset() {
    this.replay.clear();
    this.revoked.clear();
  }
}

export const securityState = new SecurityState();
