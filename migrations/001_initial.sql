CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  name varchar(100) NOT NULL,
  email varchar(320) NOT NULL,
  role varchar(20) NOT NULL CHECK (role IN ('patient', 'doctor', 'admin')),
  password_hash text NOT NULL,
  mfa_secret text,
  mfa_pending_secret text,
  doctor_status varchar(20) NOT NULL DEFAULT 'approved'
    CHECK (doctor_status IN ('pending', 'approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uq ON users (lower(email));
CREATE INDEX IF NOT EXISTS users_role_status_idx ON users (role, doctor_status);

CREATE TABLE IF NOT EXISTS medical_records (
  id uuid PRIMARY KEY,
  patient_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  doctor_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  encrypted jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT different_patient_and_doctor CHECK (patient_id <> doctor_id)
);

CREATE INDEX IF NOT EXISTS medical_records_patient_idx
  ON medical_records (patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS medical_records_doctor_idx
  ON medical_records (doctor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  id bigserial PRIMARY KEY,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action varchar(80) NOT NULL,
  outcome varchar(20) NOT NULL CHECK (outcome IN ('success', 'denied', 'error')),
  target_type varchar(40),
  target_id uuid,
  ip_hash varchar(64),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_events_created_idx ON audit_events (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_actor_idx ON audit_events (actor_id, created_at DESC);
