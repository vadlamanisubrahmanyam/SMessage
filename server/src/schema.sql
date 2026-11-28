-- KinChat schema. The server stores only ciphertext and routing metadata.
CREATE TABLE IF NOT EXISTS family (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS member (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id       UUID NOT NULL REFERENCES family(id) ON DELETE CASCADE,
  display_name    TEXT NOT NULL,
  avatar_blob_id  UUID,
  role            TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  simple_mode     BOOLEAN NOT NULL DEFAULT false,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS device (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id        UUID NOT NULL REFERENCES member(id) ON DELETE CASCADE,
  identity_pubkey  TEXT NOT NULL,          -- base64 X25519 public key
  platform         TEXT NOT NULL CHECK (platform IN ('ios', 'android')),
  push_token       TEXT,
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  last_seen        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS invite (
  code_hash   TEXT PRIMARY KEY,            -- sha256 of the 6-digit code
  family_id   UUID NOT NULL REFERENCES family(id) ON DELETE CASCADE,
  created_by  UUID NOT NULL REFERENCES member(id),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_by     UUID REFERENCES member(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS conversation (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id   UUID NOT NULL REFERENCES family(id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('direct', 'group')),
  title       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS participant (
  conversation_id  UUID NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
  member_id        UUID NOT NULL REFERENCES member(id) ON DELETE CASCADE,
  joined_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  muted_until      TIMESTAMPTZ,
  PRIMARY KEY (conversation_id, member_id)
);

-- One row per recipient device. Deleted 30 days after delivery.
CREATE TABLE IF NOT EXISTS envelope (
  id                   TEXT PRIMARY KEY,   -- ULID, sortable by time
  conversation_id      UUID NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
  sender_device_id     UUID NOT NULL REFERENCES device(id) ON DELETE CASCADE,
  recipient_device_id  UUID NOT NULL REFERENCES device(id) ON DELETE CASCADE,
  ciphertext           TEXT NOT NULL,      -- base64 JSON {nonce, box}
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS envelope_recipient_idx ON envelope (recipient_device_id, id);

CREATE TABLE IF NOT EXISTS blob (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_member_id  UUID NOT NULL REFERENCES member(id) ON DELETE CASCADE,
  size_bytes       BIGINT NOT NULL,
  storage_key      TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
