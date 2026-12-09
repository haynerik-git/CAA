import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import { HttpError } from './auth.js';
import { config } from './config.js';
import { pool } from './db.js';
import { authRoutes } from './routes/auth.js';
import { editRoutes } from './routes/edit.js';
import { profileRoutes } from './routes/profiles.js';
import { ttsRoutes } from './routes/tts.js';
import { mediaRoutes } from './media.js';
import { signsRoutes } from './routes/signs.js';
import { userRoutes } from './routes/users.js';
import { traductionRoutes } from './routes/traduction.js';
import { videoRoutes } from './routes/videos.js';

const app = Fastify({ logger: { level: config.production ? 'info' : 'debug' }, trustProxy: true });

await app.register(cookie);

// Erreurs → réponses JSON lisibles, sans détails internes.
// Déclaré AVANT les routes : chaque plugin garde le gestionnaire en place au moment où il est enregistré.
app.setErrorHandler((err, req, reply) => {
  if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message });
  if (err instanceof ZodError) {
    return reply.status(400).send({ error: 'Requête invalide', details: err.issues.map((i) => i.message) });
  }
  // Erreurs de Fastify lui-même (JSON mal formé, corps trop gros…) : on garde leur code 4xx.
  const status = (err as { statusCode?: number }).statusCode;
  if (status && status >= 400 && status < 500) return reply.status(status).send({ error: 'Requête invalide' });
  req.log.error(err);
  return reply.status(500).send({ error: 'Erreur interne' });
});

// Images des pictos et des pages : dossiers existants du projet Symfony (voir media.ts).
await app.register(mediaRoutes);

// Interface web (le prototype pour l'instant, la PWA React ensuite).
// Servis avec max-age=0 : la page et le service worker (sw.js) sont revérifiés à chaque visite,
// c'est ainsi que les mises à jour arrivent sur les tablettes.
await app.register(fastifyStatic, { root: config.webDir, prefix: '/', decorateReply: false });

await app.register(authRoutes);
await app.register(profileRoutes);
await app.register(editRoutes);
await app.register(ttsRoutes);
await app.register(signsRoutes);
await app.register(userRoutes);
await app.register(traductionRoutes);
await app.register(videoRoutes);

// Lien entre le site et l'application Android (v2/android) : sans ce fichier, l'application
// affiche une barre d'adresse en haut de l'écran.
app.get('/.well-known/assetlinks.json', async (_req, reply) => {
  const { appId, sha256 } = config.android;
  if (!appId || !sha256.length) return reply.status(404).send([]);
  return [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: appId, sha256_cert_fingerprints: sha256 },
  }];
});

app.get('/api/health', async () => {
  await pool.query('SELECT 1');
  return { ok: true };
});

await app.listen({ port: config.port, host: '0.0.0.0' });
