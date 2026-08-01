import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from './config.js';

const { Pool } = pg;

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

class MemoryStore {
  constructor() {
    this.users = new Map();
    this.records = new Map();
    this.auditEvents = [];
    this.kind = 'memory';
  }

  async init() {}
  async ping() { return true; }
  async close() {}

  async createUser(user) {
    const email = normalizeEmail(user.email);
    if ([...this.users.values()].some((candidate) => candidate.email === email)) {
      throw new Error('EMAIL_EXISTS');
    }
    const now = new Date().toISOString();
    const saved = {
      id: crypto.randomUUID(), createdAt: now, updatedAt: now, doctorStatus: 'approved', ...user, email
    };
    this.users.set(saved.id, saved);
    return saved;
  }

  async findByEmail(email) {
    return [...this.users.values()].find((user) => user.email === normalizeEmail(email));
  }

  async findUser(id) { return this.users.get(id); }

  async listUsersByRole(role) {
    return [...this.users.values()].filter((user) => user.role === role);
  }

  async listDoctors(status) {
    return [...this.users.values()]
      .filter((user) => user.role === 'doctor' && (!status || user.doctorStatus === status))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  async updateUser(id, patch) {
    const user = this.users.get(id);
    if (!user) return null;
    Object.assign(user, patch, { updatedAt: new Date().toISOString() });
    return user;
  }

  async createRecord(record) {
    const saved = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...record };
    this.records.set(saved.id, saved);
    return saved;
  }

  async findRecord(id) { return this.records.get(id); }

  async listRecordsForUser(user) {
    return [...this.records.values()].filter((record) =>
      user.role === 'doctor' ? record.doctorId === user.id : record.patientId === user.id
    );
  }

  async audit(event) {
    const saved = { id: this.auditEvents.length + 1, createdAt: new Date().toISOString(), ...event };
    this.auditEvents.unshift(saved);
    this.auditEvents = this.auditEvents.slice(0, 500);
    return saved;
  }

  async listAudit(limit = 50) { return this.auditEvents.slice(0, limit); }

  async reset() {
    this.users.clear();
    this.records.clear();
    this.auditEvents = [];
  }
}

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    passwordHash: row.password_hash,
    mfaSecret: row.mfa_secret,
    mfaPendingSecret: row.mfa_pending_secret,
    doctorStatus: row.doctor_status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  };
}

function mapRecord(row) {
  if (!row) return null;
  return {
    id: row.id,
    patientId: row.patient_id,
    doctorId: row.doctor_id,
    encrypted: row.encrypted,
    createdAt: row.created_at.toISOString()
  };
}

class PostgresStore {
  constructor(connectionString) {
    this.kind = 'postgresql';
    this.pool = new Pool({
      connectionString,
      max: config.databasePoolSize,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000
    });
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return;
    const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
    const migration = await readFile(path.resolve(currentDirectory, '..', 'migrations', '001_initial.sql'), 'utf8');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(migration);
      await client.query('COMMIT');
      this.initialized = true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async ping() {
    await this.pool.query('SELECT 1');
    return true;
  }

  async close() { await this.pool.end(); }

  async createUser(user) {
    const saved = { id: crypto.randomUUID(), doctorStatus: 'approved', ...user, email: normalizeEmail(user.email) };
    try {
      const result = await this.pool.query(
        `INSERT INTO users
          (id, name, email, role, password_hash, mfa_secret, mfa_pending_secret, doctor_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [saved.id, saved.name, saved.email, saved.role, saved.passwordHash,
          saved.mfaSecret || null, saved.mfaPendingSecret || null, saved.doctorStatus]
      );
      return mapUser(result.rows[0]);
    } catch (error) {
      if (error.code === '23505') throw new Error('EMAIL_EXISTS');
      throw error;
    }
  }

  async findByEmail(email) {
    const result = await this.pool.query('SELECT * FROM users WHERE lower(email) = lower($1)', [normalizeEmail(email)]);
    return mapUser(result.rows[0]);
  }

  async findUser(id) {
    const result = await this.pool.query('SELECT * FROM users WHERE id = $1', [id]);
    return mapUser(result.rows[0]);
  }

  async listUsersByRole(role) {
    const result = await this.pool.query('SELECT * FROM users WHERE role = $1 ORDER BY name', [role]);
    return result.rows.map(mapUser);
  }

  async listDoctors(status) {
    const values = ['doctor'];
    let sql = 'SELECT * FROM users WHERE role = $1';
    if (status) {
      values.push(status);
      sql += ' AND doctor_status = $2';
    }
    const result = await this.pool.query(sql + ' ORDER BY name', values);
    return result.rows.map(mapUser);
  }

  async updateUser(id, patch) {
    const columns = {
      name: 'name', email: 'email', passwordHash: 'password_hash', mfaSecret: 'mfa_secret',
      mfaPendingSecret: 'mfa_pending_secret', doctorStatus: 'doctor_status'
    };
    const entries = Object.entries(patch).filter(([key]) => columns[key]);
    if (!entries.length) return this.findUser(id);
    const values = entries.map(([, value]) => value);
    values.push(id);
    const assignments = entries.map(([key], index) => `${columns[key]} = $${index + 1}`);
    const result = await this.pool.query(
      `UPDATE users SET ${assignments.join(', ')}, updated_at = now()
       WHERE id = $${values.length} RETURNING *`, values
    );
    return mapUser(result.rows[0]);
  }

  async createRecord(record) {
    const result = await this.pool.query(
      `INSERT INTO medical_records (id, patient_id, doctor_id, encrypted)
       VALUES ($1, $2, $3, $4::jsonb) RETURNING *`,
      [crypto.randomUUID(), record.patientId, record.doctorId, JSON.stringify(record.encrypted)]
    );
    return mapRecord(result.rows[0]);
  }

  async findRecord(id) {
    const result = await this.pool.query('SELECT * FROM medical_records WHERE id = $1', [id]);
    return mapRecord(result.rows[0]);
  }

  async listRecordsForUser(user) {
    const column = user.role === 'doctor' ? 'doctor_id' : 'patient_id';
    const result = await this.pool.query(
      `SELECT * FROM medical_records WHERE ${column} = $1 ORDER BY created_at DESC`, [user.id]
    );
    return result.rows.map(mapRecord);
  }

  async audit(event) {
    const result = await this.pool.query(
      `INSERT INTO audit_events
        (actor_id, action, outcome, target_type, target_id, ip_hash, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       RETURNING *`,
      [event.actorId || null, event.action, event.outcome, event.targetType || null,
        event.targetId || null, event.ipHash || null, JSON.stringify(event.metadata || {})]
    );
    const row = result.rows[0];
    return {
      id: row.id, actorId: row.actor_id, action: row.action, outcome: row.outcome,
      targetType: row.target_type, targetId: row.target_id, ipHash: row.ip_hash,
      metadata: row.metadata, createdAt: row.created_at.toISOString()
    };
  }

  async listAudit(limit = 50) {
    const result = await this.pool.query(
      `SELECT id, actor_id, action, outcome, target_type, target_id, metadata, created_at
       FROM audit_events ORDER BY created_at DESC LIMIT $1`,
      [Math.min(Math.max(Number(limit) || 50, 1), 200)]
    );
    return result.rows.map((row) => ({
      id: row.id, actorId: row.actor_id, action: row.action, outcome: row.outcome,
      targetType: row.target_type, targetId: row.target_id, metadata: row.metadata,
      createdAt: row.created_at.toISOString()
    }));
  }

  async reset() {
    await this.pool.query('TRUNCATE audit_events, medical_records, users RESTART IDENTITY CASCADE');
  }
}

export const store = config.databaseUrl ? new PostgresStore(config.databaseUrl) : new MemoryStore();
