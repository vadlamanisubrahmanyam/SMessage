import type { SQLiteDatabase } from 'expo-sqlite';
import { ulid } from 'ulid';
import { api, socketUrl, type Envelope } from './api';
import { getOrCreateIdentity, openFrom, sealFor } from './crypto';
import { devicePublicKey, useFamily } from './family';
import {
  getKv,
  insertMessage,
  queuedMessages,
  rowToPayload,
  setKv,
  setStatus,
  type MessagePayload,
} from './localDb';
import { requireSession } from './session';

type Listener = (conversationId: string) => void;

/**
 * Keeps one WebSocket open to the family server, sends queued messages and
 * receives, decrypts and stores incoming ones. Messages are written to SQLite
 * first (status 'queued'), so they survive going offline or closing the app.
 */
class Messenger {
  private db: SQLiteDatabase | null = null;
  private ws: WebSocket | null = null;
  private ready = false;
  private retryMs = 1000;
  private stopped = true;
  private inFlight = new Set<string>();
  private listeners = new Set<Listener>();

  start(db: SQLiteDatabase) {
    this.db = db;
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    this.ws?.close();
    this.ws = null;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get connected() {
    return this.ready;
  }

  /** Saves the message locally, shows it straight away, then tries to send it. */
  async send(conversationId: string, partial: Omit<MessagePayload, 'id' | 'sentAt'>): Promise<void> {
    const db = this.requireDb();
    const { memberId } = requireSession();
    const payload: MessagePayload = { ...partial, id: ulid(), sentAt: new Date().toISOString() };
    await insertMessage(db, conversationId, memberId, payload, 'queued');
    this.emit(conversationId);
    void this.flushOutbox();
  }

  sendTyping(conversationId: string) {
    if (this.ready) this.ws?.send(JSON.stringify({ type: 'typing', conversationId }));
  }

  private connect() {
    if (this.stopped) return;
    const ws = new WebSocket(socketUrl());
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: requireSession().token }));
    ws.onmessage = (ev) => void this.onFrame(JSON.parse(String(ev.data)));
    ws.onclose = () => {
      this.ready = false;
      this.inFlight.clear();
      if (this.stopped) return;
      setTimeout(() => this.connect(), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, 30_000);
    };
    ws.onerror = () => ws.close();
  }

  private async onFrame(frame: { type: string; [k: string]: unknown }) {
    switch (frame.type) {
      case 'ready':
        this.ready = true;
        this.retryMs = 1000;
        await useFamily.getState().refresh().catch(() => undefined);
        await this.catchUp();
        await this.flushOutbox();
        break;
      case 'envelope':
        await this.receive(frame as unknown as Envelope);
        break;
      case 'sent': {
        const id = frame.clientMsgId as string;
        this.inFlight.delete(id);
        await setStatus(this.requireDb(), id, 'sent');
        this.emitAll();
        break;
      }
      case 'typing':
        useFamily.getState().setTyping(frame.conversationId as string, frame.memberId as string);
        break;
      case 'error':
        if (typeof frame.clientMsgId === 'string') {
          this.inFlight.delete(frame.clientMsgId);
          await setStatus(this.requireDb(), frame.clientMsgId, 'failed');
          this.emitAll();
        }
        break;
    }
  }

  private async catchUp() {
    const db = this.requireDb();
    let since = (await getKv(db, 'lastEnvelopeId')) ?? undefined;
    for (;;) {
      const batch = await api.pendingEnvelopes(since);
      for (const env of batch) await this.receive(env);
      if (batch.length < 500) break;
      since = batch[batch.length - 1].id;
    }
  }

  private async receive(env: Envelope) {
    const db = this.requireDb();
    const identity = await getOrCreateIdentity();
    let senderKey = devicePublicKey(env.senderDeviceId);
    if (!senderKey) {
      await useFamily.getState().refresh();
      senderKey = devicePublicKey(env.senderDeviceId);
    }
    const payload = senderKey ? openFrom<MessagePayload>(env.ciphertext, senderKey, identity.secretKey) : null;
    if (payload) {
      await insertMessage(db, env.conversationId, env.senderMemberId, payload, 'received');
      this.emit(env.conversationId);
    }
    // Ack even undecryptable envelopes so they are not redelivered forever.
    this.ws?.send(JSON.stringify({ type: 'ack', ids: [env.id] }));
    await setKv(db, 'lastEnvelopeId', env.id);
  }

  private async flushOutbox() {
    if (!this.ready || !this.ws) return;
    const db = this.requireDb();
    const { deviceId } = requireSession();
    const identity = await getOrCreateIdentity();
    const { conversations, members } = useFamily.getState();

    for (const row of await queuedMessages(db)) {
      if (this.inFlight.has(row.id)) continue;
      const conv = conversations.find((c) => c.id === row.conversation_id);
      if (!conv) continue;
      // Every active device of every participant, including my own other phones.
      const recipients = conv.memberIds
        .flatMap((id) => members[id]?.devices ?? [])
        .filter((d) => d.id !== deviceId);
      if (recipients.length === 0) {
        await setStatus(db, row.id, 'sent'); // nobody else in the chat yet
        continue;
      }
      const payload = rowToPayload(row);
      const envelopes = recipients.map((d) => ({
        recipientDeviceId: d.id,
        ciphertext: sealFor(payload, d.identityPubKey, identity.secretKey),
      }));
      this.inFlight.add(row.id);
      this.ws.send(JSON.stringify({ type: 'send', clientMsgId: row.id, conversationId: conv.id, envelopes }));
    }
    this.emitAll();
  }

  private requireDb(): SQLiteDatabase {
    if (!this.db) throw new Error('Messenger not started');
    return this.db;
  }

  private emit(conversationId: string) {
    for (const fn of this.listeners) fn(conversationId);
  }

  private emitAll() {
    this.emit('*');
  }
}

export const messenger = new Messenger();
