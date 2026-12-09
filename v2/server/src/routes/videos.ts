import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, requireAuth } from '../auth.js';
import { config } from '../config.js';

/**
 * Vidéos des signes (dictionnaires : Mira què dic, Spread the Sign, Elix) gardées sur le serveur.
 * GET /api/video?u=<adresse de la vidéo>
 *
 * - la vidéo est téléchargée une seule fois, puis servie depuis le disque (VIDEO_DIR, hors git) ;
 * - même adresse que l'application : la tablette peut la garder pour le hors connexion (service worker) ;
 * - lecture par morceaux (Range), comme le demandent les lecteurs vidéo (iPad surtout).
 * Seuls les sites des dictionnaires sont acceptés (pas un relais ouvert vers n'importe quelle adresse).
 */
const HOTES = ['mqdic.edigital.cat', 'media.spreadthesign.com', 'elix-lsf.s3.rbx.io.cloud.ovh.net'];
const MAX = 40 * 1024 * 1024;
const enCours = new Map<string, Promise<string>>();

function cible(u: string): URL {
  let url: URL; try { url = new URL(u); } catch { throw new HttpError(400, 'Adresse de vidéo invalide'); }
  if (url.protocol !== 'https:' || !HOTES.includes(url.hostname)) throw new HttpError(400, 'Vidéo d\'un site non prévu');
  return url;
}

/** Chemin de la copie sur le disque, téléchargée si besoin (une seule fois même si plusieurs demandes arrivent). */
async function copie(url: URL): Promise<string> {
  const ext = (path.extname(url.pathname).toLowerCase().match(/^\.(mp4|mov|webm|m4v)$/) ?? ['.mp4'])[0];
  const f = path.join(config.videoDir, createHash('sha1').update(url.href).digest('hex') + ext);
  try { await stat(f); return f; } catch { /* pas encore là */ }
  let p = enCours.get(f);
  if (!p) {
    p = (async () => {
      const r = await fetch(url.href, { signal: AbortSignal.timeout(30000), headers: { 'user-agent': 'Mozilla/5.0 (CAA)' } });
      if (!r.ok) throw new HttpError(r.status === 404 ? 404 : 502, 'Vidéo introuvable sur le site du dictionnaire');
      const type = r.headers.get('content-type') ?? '';
      if (!/video|octet-stream|quicktime/.test(type)) throw new HttpError(502, 'Ce n\'est pas une vidéo');
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > MAX) throw new HttpError(502, 'Vidéo trop grosse');
      await mkdir(config.videoDir, { recursive: true });
      await writeFile(`${f}.tmp`, buf); await rename(`${f}.tmp`, f);
      return f;
    })().finally(() => enCours.delete(f));
    enCours.set(f, p);
  }
  return p;
}

export async function videoRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/video', async (req, reply) => {
    await requireAuth(req);
    const { u } = z.object({ u: z.string().max(500) }).parse(req.query);
    const f = await copie(cible(u));
    const { size } = await stat(f);
    const type = f.endsWith('.mov') ? 'video/quicktime' : f.endsWith('.webm') ? 'video/webm' : 'video/mp4';
    reply.header('content-type', type).header('accept-ranges', 'bytes').header('cache-control', 'private, max-age=31536000, immutable');
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (m && (m[1] || m[2])) {
      let a = m[1] ? Number(m[1]) : size - Number(m[2]), b = m[1] && m[2] ? Number(m[2]) : size - 1;
      if (a < 0) a = 0; if (b >= size) b = size - 1;
      if (a > b) return reply.code(416).header('content-range', `bytes */${size}`).send();
      reply.code(206).header('content-range', `bytes ${a}-${b}/${size}`).header('content-length', b - a + 1);
      return reply.send(createReadStream(f, { start: a, end: b }));
    }
    reply.header('content-length', size);
    return reply.send(createReadStream(f));
  });
}
