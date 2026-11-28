import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import { config } from './config.js';
import { query } from './db.js';
import { registerGateway } from './gateway.js';
import { migrate } from './migrate.js';
import { registerRoutes } from './routes.js';
import { ensureBucket } from './storage.js';

const app = Fastify({
  // Never log request bodies: they can contain invite codes.
  logger: { level: 'info', redact: ['req.headers.authorization'] },
  bodyLimit: 1024 * 1024,
  trustProxy: true,
});

await app.register(jwt, { secret: config.jwtSecret });
await app.register(rateLimit, { global: true, max: 300, timeWindow: '1 minute' });
await app.register(websocket, { options: { maxPayload: 1024 * 1024 } });

app.setErrorHandler((err, _req, reply) => {
  if (err instanceof ZodError) return reply.code(400).send({ error: 'invalid_request', issues: err.issues });
  app.log.error(err);
  return reply.code(500).send({ error: 'server_error' });
});

await registerRoutes(app);
await registerGateway(app);

await migrate();
await ensureBucket();

// Housekeeping: drop delivered envelopes after the retention window and stale invites.
setInterval(
  () => {
    query(
      `DELETE FROM envelope WHERE delivered_at IS NOT NULL AND delivered_at < now() - make_interval(days => $1)`,
      [config.envelopeRetentionDays],
    ).catch((err) => app.log.error(err));
    query(`DELETE FROM invite WHERE used_by IS NULL AND expires_at < now()`).catch((err) => app.log.error(err));
  },
  60 * 60 * 1000,
);

await app.listen({ port: config.port, host: '0.0.0.0' });
