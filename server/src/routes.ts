import { createHash, randomInt, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { requireAdmin, requireDevice, type DeviceClaims } from './auth.js';
import { config } from './config.js';
import { one, query, tx } from './db.js';
import { presignDownload, presignUpload } from './storage.js';

const hashCode = (code: string) => createHash('sha256').update(code).digest('hex');

const deviceInput = {
  displayName: z.string().trim().min(1).max(40),
  identityPubKey: z.string().min(40).max(64), // base64 of a 32-byte X25519 key
  platform: z.enum(['ios', 'android']),
  pushToken: z.string().max(200).optional(),
};

async function createMemberAndDevice(
  client: pg.PoolClient,
  familyId: string,
  role: 'admin' | 'member',
  input: { displayName: string; identityPubKey: string; platform: string; pushToken?: string },
) {
  const member = await client.query<{ id: string }>(
    `INSERT INTO member (family_id, display_name, role) VALUES ($1, $2, $3) RETURNING id`,
    [familyId, input.displayName, role],
  );
  const memberId = member.rows[0].id;
  const device = await client.query<{ id: string }>(
    `INSERT INTO device (member_id, identity_pubkey, platform, push_token) VALUES ($1, $2, $3, $4) RETURNING id`,
    [memberId, input.identityPubKey, input.platform, input.pushToken ?? null],
  );
  return { memberId, deviceId: device.rows[0].id };
}

export async function registerRoutes(app: FastifyInstance) {
  const sign = (claims: DeviceClaims) => app.jwt.sign(claims, { expiresIn: '30d' });

  app.get('/health', async () => ({ ok: true }));

  /** First run only: creates the family, its first admin and the family group chat. */
  app.post('/v1/bootstrap', async (req, reply) => {
    const body = z.object({ familyName: z.string().trim().min(1).max(60), ...deviceInput }).parse(req.body);
    const existing = await one(`SELECT id FROM family LIMIT 1`);
    if (existing) return reply.code(409).send({ error: 'already_bootstrapped' });

    const result = await tx(async (client) => {
      const fam = await client.query<{ id: string }>(`INSERT INTO family (name) VALUES ($1) RETURNING id`, [
        body.familyName,
      ]);
      const familyId = fam.rows[0].id;
      const ids = await createMemberAndDevice(client, familyId, 'admin', body);
      const conv = await client.query<{ id: string }>(
        `INSERT INTO conversation (family_id, type, title) VALUES ($1, 'group', $2) RETURNING id`,
        [familyId, body.familyName],
      );
      await client.query(`INSERT INTO participant (conversation_id, member_id) VALUES ($1, $2)`, [
        conv.rows[0].id,
        ids.memberId,
      ]);
      return { familyId, ...ids };
    });
    return { token: sign(result), ...result, role: 'admin' };
  });

  /** Admin creates a single-use 6-digit invite code. */
  app.post('/v1/invites', { preHandler: requireAdmin }, async (req) => {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + config.inviteTtlHours * 3600_000);
    await query(`INSERT INTO invite (code_hash, family_id, created_by, expires_at) VALUES ($1, $2, $3, $4)`, [
      hashCode(code),
      req.device.familyId,
      req.device.memberId,
      expiresAt,
    ]);
    return { code, expiresAt };
  });

  /** New member redeems an invite. Rate limited to stop code guessing. */
  app.post(
    '/v1/join',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = z.object({ code: z.string().regex(/^\d{6}$/), ...deviceInput }).parse(req.body);
      const result = await tx(async (client) => {
        const inv = await client.query<{ family_id: string }>(
          `SELECT family_id FROM invite WHERE code_hash = $1 AND used_by IS NULL AND expires_at > now() FOR UPDATE`,
          [hashCode(body.code)],
        );
        if (inv.rowCount === 0) return undefined;
        const familyId = inv.rows[0].family_id;
        const ids = await createMemberAndDevice(client, familyId, 'member', body);
        await client.query(`UPDATE invite SET used_by = $1 WHERE code_hash = $2`, [ids.memberId, hashCode(body.code)]);
        // Add the newcomer to every family-wide group chat.
        await client.query(
          `INSERT INTO participant (conversation_id, member_id)
           SELECT id, $1 FROM conversation WHERE family_id = $2 AND type = 'group' AND title = (SELECT name FROM family WHERE id = $2)`,
          [ids.memberId, familyId],
        );
        return { familyId, ...ids };
      });
      if (!result) return reply.code(400).send({ error: 'invalid_or_expired_code' });
      return { token: sign(result), ...result, role: 'member' };
    },
  );

  /** Everyone in the family with their active devices' public keys. */
  app.get('/v1/members', { preHandler: requireDevice }, async (req) => {
    const rows = await query<{
      id: string;
      display_name: string;
      role: string;
      simple_mode: boolean;
      devices: { id: string; identityPubKey: string; platform: string }[] | null;
    }>(
      `SELECT m.id, m.display_name, m.role, m.simple_mode,
              json_agg(json_build_object('id', d.id, 'identityPubKey', d.identity_pubkey, 'platform', d.platform))
                FILTER (WHERE d.id IS NOT NULL) AS devices
       FROM member m
       LEFT JOIN device d ON d.member_id = m.id AND d.status = 'active'
       WHERE m.family_id = $1 AND m.status = 'active'
       GROUP BY m.id ORDER BY m.display_name`,
      [req.device.familyId],
    );
    return rows.map((r) => ({
      id: r.id,
      displayName: r.display_name,
      role: r.role,
      simpleMode: r.simple_mode,
      devices: r.devices ?? [],
    }));
  });

  app.post('/v1/devices/push-token', { preHandler: requireDevice }, async (req) => {
    const body = z.object({ pushToken: z.string().max(200) }).parse(req.body);
    await query(`UPDATE device SET push_token = $1 WHERE id = $2`, [body.pushToken, req.device.deviceId]);
    return { ok: true };
  });

  /** Admin removes a lost phone: its token stops working and it gets no new messages. */
  app.delete('/v1/devices/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const rows = await query(
      `UPDATE device d SET status = 'revoked', push_token = NULL
       FROM member m WHERE d.member_id = m.id AND d.id = $1 AND m.family_id = $2 RETURNING d.id`,
      [id, req.device.familyId],
    );
    if (rows.length === 0) return reply.code(404).send({ error: 'not_found' });
    return { ok: true };
  });

  /** Admin removes a member and all their devices. */
  app.delete('/v1/members/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    if (id === req.device.memberId) return reply.code(400).send({ error: 'cannot_remove_self' });
    const rows = await query(`UPDATE member SET status = 'removed' WHERE id = $1 AND family_id = $2 RETURNING id`, [
      id,
      req.device.familyId,
    ]);
    if (rows.length === 0) return reply.code(404).send({ error: 'not_found' });
    await query(`UPDATE device SET status = 'revoked', push_token = NULL WHERE member_id = $1`, [id]);
    return { ok: true };
  });

  app.get('/v1/conversations', { preHandler: requireDevice }, async (req) => {
    return query(
      `SELECT c.id, c.type, c.title,
              array_agg(p2.member_id) AS "memberIds"
       FROM conversation c
       JOIN participant p ON p.conversation_id = c.id AND p.member_id = $1
       JOIN participant p2 ON p2.conversation_id = c.id
       GROUP BY c.id ORDER BY c.created_at`,
      [req.device.memberId],
    );
  });

  /** Creates a group, or returns the existing 1:1 chat with that member. */
  app.post('/v1/conversations', { preHandler: requireDevice }, async (req, reply) => {
    const body = z
      .object({
        type: z.enum(['direct', 'group']),
        title: z.string().trim().max(60).optional(),
        memberIds: z.array(z.string().uuid()).min(1).max(100),
      })
      .parse(req.body);
    const memberIds = [...new Set([req.device.memberId, ...body.memberIds])];
    const valid = await query(`SELECT id FROM member WHERE id = ANY($1) AND family_id = $2 AND status = 'active'`, [
      memberIds,
      req.device.familyId,
    ]);
    if (valid.length !== memberIds.length) return reply.code(400).send({ error: 'unknown_member' });

    if (body.type === 'direct') {
      if (memberIds.length !== 2) return reply.code(400).send({ error: 'direct_needs_one_other_member' });
      const existing = await one<{ id: string }>(
        `SELECT c.id FROM conversation c
         JOIN participant a ON a.conversation_id = c.id AND a.member_id = $1
         JOIN participant b ON b.conversation_id = c.id AND b.member_id = $2
         WHERE c.type = 'direct'`,
        memberIds,
      );
      if (existing) return { id: existing.id, type: 'direct', title: null, memberIds };
    }

    const id = randomUUID();
    await tx(async (client) => {
      await client.query(`INSERT INTO conversation (id, family_id, type, title) VALUES ($1, $2, $3, $4)`, [
        id,
        req.device.familyId,
        body.type,
        body.title ?? null,
      ]);
      for (const memberId of memberIds) {
        await client.query(`INSERT INTO participant (conversation_id, member_id) VALUES ($1, $2)`, [id, memberId]);
      }
    });
    return { id, type: body.type, title: body.title ?? null, memberIds };
  });

  /** Catch-up after reconnecting: undelivered envelopes for this device, oldest first. */
  app.get('/v1/envelopes', { preHandler: requireDevice }, async (req) => {
    const { since } = z.object({ since: z.string().max(26).optional() }).parse(req.query);
    return query(
      `SELECT e.id, e.conversation_id AS "conversationId", e.sender_device_id AS "senderDeviceId",
              d.member_id AS "senderMemberId", e.ciphertext, e.created_at AS "createdAt"
       FROM envelope e JOIN device d ON d.id = e.sender_device_id
       WHERE e.recipient_device_id = $1 AND e.delivered_at IS NULL AND ($2::text IS NULL OR e.id > $2)
       ORDER BY e.id LIMIT 500`,
      [req.device.deviceId, since ?? null],
    );
  });

  app.post('/v1/envelopes/ack', { preHandler: requireDevice }, async (req) => {
    const { ids } = z.object({ ids: z.array(z.string().max(26)).max(500) }).parse(req.body);
    await query(`UPDATE envelope SET delivered_at = now() WHERE id = ANY($1) AND recipient_device_id = $2`, [
      ids,
      req.device.deviceId,
    ]);
    return { ok: true };
  });

  /** Presigned upload for an already-encrypted media file. */
  app.post('/v1/blobs', { preHandler: requireDevice }, async (req, reply) => {
    const { sizeBytes } = z.object({ sizeBytes: z.number().int().positive() }).parse(req.body);
    if (sizeBytes > config.maxBlobBytes) return reply.code(413).send({ error: 'too_large' });
    const id = randomUUID();
    const storageKey = `${req.device.familyId}/${id}`;
    await query(`INSERT INTO blob (id, owner_member_id, size_bytes, storage_key) VALUES ($1, $2, $3, $4)`, [
      id,
      req.device.memberId,
      sizeBytes,
      storageKey,
    ]);
    return { blobId: id, uploadUrl: await presignUpload(storageKey, sizeBytes) };
  });

  app.get('/v1/blobs/:id', { preHandler: requireDevice }, async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const blob = await one<{ storage_key: string }>(
      `SELECT b.storage_key FROM blob b JOIN member m ON m.id = b.owner_member_id WHERE b.id = $1 AND m.family_id = $2`,
      [id, req.device.familyId],
    );
    if (!blob) return reply.code(404).send({ error: 'not_found' });
    return { downloadUrl: await presignDownload(blob.storage_key) };
  });
}
