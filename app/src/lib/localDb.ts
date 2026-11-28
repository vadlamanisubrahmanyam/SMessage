import type { SQLiteDatabase } from 'expo-sqlite';
import type { MediaKey } from './crypto';

/** Plaintext lives only here, on the device. */
export async function migrateDb(db: SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const version = row?.user_version ?? 0;
  if (version < 1) {
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS message (
        id               TEXT PRIMARY KEY NOT NULL,
        conversation_id  TEXT NOT NULL,
        sender_member_id TEXT NOT NULL,
        type             TEXT NOT NULL,
        body             TEXT,
        media_json       TEXT,
        reply_to         TEXT,
        status           TEXT NOT NULL,
        sent_at          TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS message_conv_idx ON message (conversation_id, sent_at);
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY NOT NULL, v TEXT NOT NULL);
      PRAGMA user_version = 1;
    `);
  }
}

export type MessageType = 'text' | 'voice' | 'video';
export type MessageStatus = 'queued' | 'sent' | 'received' | 'failed';

export interface MediaRef extends MediaKey {
  blobId: string;
  durationMs?: number;
  mime: string;
}

/** The plaintext payload that is encrypted into every envelope. */
export interface MessagePayload {
  id: string;
  type: MessageType;
  body?: string;
  media?: MediaRef;
  replyTo?: string;
  sentAt: string;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  sender_member_id: string;
  type: MessageType;
  body: string | null;
  media_json: string | null;
  reply_to: string | null;
  status: MessageStatus;
  sent_at: string;
}

export async function insertMessage(
  db: SQLiteDatabase,
  conversationId: string,
  senderMemberId: string,
  payload: MessagePayload,
  status: MessageStatus,
): Promise<void> {
  await db.runAsync(
    `INSERT OR IGNORE INTO message (id, conversation_id, sender_member_id, type, body, media_json, reply_to, status, sent_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    payload.id,
    conversationId,
    senderMemberId,
    payload.type,
    payload.body ?? null,
    payload.media ? JSON.stringify(payload.media) : null,
    payload.replyTo ?? null,
    status,
    payload.sentAt,
  );
}

export async function setStatus(db: SQLiteDatabase, id: string, status: MessageStatus): Promise<void> {
  await db.runAsync('UPDATE message SET status = ? WHERE id = ?', status, id);
}

export function listMessages(db: SQLiteDatabase, conversationId: string, limit = 200): Promise<MessageRow[]> {
  return db.getAllAsync<MessageRow>(
    'SELECT * FROM message WHERE conversation_id = ? ORDER BY sent_at DESC LIMIT ?',
    conversationId,
    limit,
  );
}

export function lastMessages(db: SQLiteDatabase): Promise<MessageRow[]> {
  return db.getAllAsync<MessageRow>(
    `SELECT m.* FROM message m
     JOIN (SELECT conversation_id, MAX(sent_at) AS s FROM message GROUP BY conversation_id) x
       ON x.conversation_id = m.conversation_id AND x.s = m.sent_at`,
  );
}

export function queuedMessages(db: SQLiteDatabase): Promise<MessageRow[]> {
  return db.getAllAsync<MessageRow>("SELECT * FROM message WHERE status = 'queued' ORDER BY sent_at");
}

export function rowToPayload(row: MessageRow): MessagePayload {
  return {
    id: row.id,
    type: row.type,
    body: row.body ?? undefined,
    media: row.media_json ? (JSON.parse(row.media_json) as MediaRef) : undefined,
    replyTo: row.reply_to ?? undefined,
    sentAt: row.sent_at,
  };
}

export async function getKv(db: SQLiteDatabase, k: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ v: string }>('SELECT v FROM kv WHERE k = ?', k);
  return row?.v ?? null;
}

export async function setKv(db: SQLiteDatabase, k: string, v: string): Promise<void> {
  await db.runAsync('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)', k, v);
}
