import type { FastifyReply, FastifyRequest } from 'fastify';
import { one } from './db.js';

/** Claims carried in every device token. */
export interface DeviceClaims {
  deviceId: string;
  memberId: string;
  familyId: string;
}

export interface AuthedDevice extends DeviceClaims {
  role: 'admin' | 'member';
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: DeviceClaims;
    user: DeviceClaims;
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    device: AuthedDevice;
  }
}

/**
 * Looks the device up on every request so that a revoked device or removed
 * member loses access immediately, even with a still-valid token.
 */
export async function loadDevice(claims: DeviceClaims): Promise<AuthedDevice | undefined> {
  const row = await one<{ role: 'admin' | 'member' }>(
    `SELECT m.role FROM device d JOIN member m ON m.id = d.member_id
     WHERE d.id = $1 AND d.member_id = $2 AND m.family_id = $3
       AND d.status = 'active' AND m.status = 'active'`,
    [claims.deviceId, claims.memberId, claims.familyId],
  );
  return row ? { ...claims, role: row.role } : undefined;
}

export async function requireDevice(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  try {
    const claims = await req.jwtVerify<DeviceClaims>();
    const device = await loadDevice(claims);
    if (!device) return reply.code(401).send({ error: 'device_revoked' });
    req.device = device;
  } catch {
    return reply.code(401).send({ error: 'unauthorized' });
  }
}

export async function requireAdmin(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  await requireDevice(req, reply);
  if (reply.sent) return;
  if (req.device.role !== 'admin') return reply.code(403).send({ error: 'admin_only' });
}
