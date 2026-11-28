import type { FastifyInstance } from 'fastify';
import { ulid } from 'ulid';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import { loadDevice, type AuthedDevice, type DeviceClaims } from './auth.js';
import { one, query, tx } from './db.js';
import { notifyDevices } from './push.js';

/**
 * Real-time gateway. Protocol (JSON frames):
 *   client -> {type:'auth', token}
 *   client -> {type:'send', clientMsgId, conversationId, envelopes:[{recipientDeviceId, ciphertext}]}
 *   client -> {type:'typing', conversationId}
 *   client -> {type:'ack', ids:[envelopeId]}
 *   server -> {type:'ready'} | {type:'sent', clientMsgId, envelopeIds, sentAt}
 *   server -> {type:'envelope', id, conversationId, senderDeviceId, senderMemberId, ciphertext, createdAt}
 *   server -> {type:'typing', conversationId, memberId} | {type:'error', error}
 */
const sockets = new Map<string, Set<WebSocket>>(); // deviceId -> open sockets

const frame = z.discriminatedUnion('type', [
  z.object({ type: z.literal('auth'), token: z.string() }),
  z.object({
    type: z.literal('send'),
    clientMsgId: z.string().max(64),
    conversationId: z.string().uuid(),
    envelopes: z
      .array(z.object({ recipientDeviceId: z.string().uuid(), ciphertext: z.string().max(64_000) }))
      .min(1)
      .max(200),
  }),
  z.object({ type: z.literal('typing'), conversationId: z.string().uuid() }),
  z.object({ type: z.literal('ack'), ids: z.array(z.string().max(26)).max(500) }),
]);

function sendTo(deviceId: string, payload: unknown): boolean {
  const set = sockets.get(deviceId);
  if (!set || set.size === 0) return false;
  const text = JSON.stringify(payload);
  for (const ws of set) ws.send(text);
  return true;
}

export async function registerGateway(app: FastifyInstance) {
  app.get('/v1/socket', { websocket: true }, (socket) => {
    let device: AuthedDevice | undefined;
    const authTimer = setTimeout(() => socket.close(4001, 'auth timeout'), 10_000);

    socket.on('message', async (raw) => {
      let msg: z.infer<typeof frame>;
      try {
        msg = frame.parse(JSON.parse(raw.toString()));
      } catch {
        socket.send(JSON.stringify({ type: 'error', error: 'bad_frame' }));
        return;
      }

      try {
        if (msg.type === 'auth') {
          const claims = app.jwt.verify<DeviceClaims>(msg.token);
          device = await loadDevice(claims);
          if (!device) return socket.close(4003, 'device revoked');
          clearTimeout(authTimer);
          if (!sockets.has(device.deviceId)) sockets.set(device.deviceId, new Set());
          sockets.get(device.deviceId)!.add(socket);
          await query(`UPDATE device SET last_seen = now() WHERE id = $1`, [device.deviceId]);
          socket.send(JSON.stringify({ type: 'ready' }));
          return;
        }
        if (!device) return socket.close(4001, 'not authenticated');

        if (msg.type === 'send') await handleSend(socket, device, msg);
        else if (msg.type === 'typing') await handleTyping(device, msg.conversationId);
        else if (msg.type === 'ack') {
          await query(`UPDATE envelope SET delivered_at = now() WHERE id = ANY($1) AND recipient_device_id = $2`, [
            msg.ids,
            device.deviceId,
          ]);
        }
      } catch (err) {
        app.log.error(err);
        socket.send(JSON.stringify({ type: 'error', error: 'server_error' }));
      }
    });

    socket.on('close', () => {
      clearTimeout(authTimer);
      if (device) sockets.get(device.deviceId)?.delete(socket);
    });
  });
}

async function handleSend(
  socket: WebSocket,
  device: AuthedDevice,
  msg: Extract<z.infer<typeof frame>, { type: 'send' }>,
) {
  // Every recipient device must belong to an active participant of this conversation.
  const allowed = await query<{ id: string }>(
    `SELECT d.id FROM device d
     JOIN participant p ON p.member_id = d.member_id AND p.conversation_id = $1
     JOIN member m ON m.id = d.member_id
     WHERE d.status = 'active' AND m.status = 'active' AND m.family_id = $2
       AND EXISTS (SELECT 1 FROM participant me WHERE me.conversation_id = $1 AND me.member_id = $3)`,
    [msg.conversationId, device.familyId, device.memberId],
  );
  const allowedIds = new Set(allowed.map((r) => r.id));
  if (allowedIds.size === 0) {
    socket.send(JSON.stringify({ type: 'error', error: 'not_a_participant', clientMsgId: msg.clientMsgId }));
    return;
  }
  const envelopes = msg.envelopes.filter((e) => allowedIds.has(e.recipientDeviceId));

  const createdAt = new Date();
  const stored = await tx(async (client) => {
    const out: { id: string; recipientDeviceId: string; ciphertext: string }[] = [];
    for (const e of envelopes) {
      const id = ulid();
      await client.query(
        `INSERT INTO envelope (id, conversation_id, sender_device_id, recipient_device_id, ciphertext, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, msg.conversationId, device.deviceId, e.recipientDeviceId, e.ciphertext, createdAt],
      );
      out.push({ id, ...e });
    }
    return out;
  });

  const offline: string[] = [];
  for (const e of stored) {
    const delivered = sendTo(e.recipientDeviceId, {
      type: 'envelope',
      id: e.id,
      conversationId: msg.conversationId,
      senderDeviceId: device.deviceId,
      senderMemberId: device.memberId,
      ciphertext: e.ciphertext,
      createdAt,
    });
    if (!delivered && e.recipientDeviceId !== device.deviceId) offline.push(e.recipientDeviceId);
  }

  socket.send(
    JSON.stringify({ type: 'sent', clientMsgId: msg.clientMsgId, envelopeIds: stored.map((s) => s.id), sentAt: createdAt }),
  );

  if (offline.length > 0) {
    const sender = await one<{ display_name: string }>(`SELECT display_name FROM member WHERE id = $1`, [
      device.memberId,
    ]);
    await notifyDevices(offline, sender?.display_name ?? 'family', msg.conversationId);
  }
}

async function handleTyping(device: AuthedDevice, conversationId: string) {
  const rows = await query<{ id: string }>(
    `SELECT d.id FROM device d JOIN participant p ON p.member_id = d.member_id
     WHERE p.conversation_id = $1 AND d.status = 'active' AND d.member_id <> $2
       AND EXISTS (SELECT 1 FROM participant me WHERE me.conversation_id = $1 AND me.member_id = $2)`,
    [conversationId, device.memberId],
  );
  for (const r of rows) sendTo(r.id, { type: 'typing', conversationId, memberId: device.memberId });
}
