import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import { HttpError } from './auth.js';
import { config } from './config.js';
import { pool } from './db.js';
import { authRoutes } from './routes/auth.js';
import { profileRoutes } from './routes/profiles.js';

const app = Fastify({ logger: { level: config.production ? 'info' : 'debug' }, trustProxy: true });

await app.register(cookie);

// Images des pictos et des pages : dossiers existants du projet Symfony.
await app.register(fastifyStatic, {
  root: config.imagesDirs,
  prefix: '/media/',
  decorateReply: false,
  maxAge: '30d',
  immutable: true,
});

// Interface web (le prototype pour l'instant, la PWA React ensuite).
await app.register(fastifyStatic, { root: config.webDir, prefix: '/', decorateReply: false });

await app.register(authRoutes);
await app.register(profileRoutes);

app.get('/api/health', async () => {
  await pool.query('SELECT 1');
  return { ok: true };
});

// Erreurs → réponses JSON lisibles, sans détails internes.
app.setErrorHandler((err, req, reply) => {
  if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message });
  if (err instanceof ZodError) {
    return reply.status(400).send({ error: 'Requête invalide', details: err.issues.map((i) => i.message) });
  }
  req.log.error(err);
  return reply.status(500).send({ error: 'Erreur interne' });
});

await app.listen({ port: config.port, host: '0.0.0.0' });
