import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, requireAuth } from '../auth.js';
import { config } from '../config.js';

/**
 * Voix d'enfant : synthèse neuronale Azure, une seule fois par texte.
 *
 * GET /api/tts?l=fr&r=0.9&t=ballon → fichier audio. Chaque (voix, vitesse, texte) est
 * généré une fois puis gardé sur le disque du serveur (TTS_DIR) ; la tablette le garde
 * aussi dans son cache (service worker) et l'a donc hors connexion.
 * Sans clé Azure, /api/tts/status répond enabled:false et l'interface garde la voix
 * de l'appareil.
 */

const FORMAT = config.azure.format;
const MIME = FORMAT.startsWith('riff') ? 'audio/wav' : FORMAT.includes('opus') ? 'audio/ogg' : 'audio/mpeg';
const EXT = MIME === 'audio/wav' ? 'wav' : MIME === 'audio/ogg' ? 'ogg' : 'mp3';

const xml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);

/** Limite globale de générations (protège la facture Azure). */
let windowStart = Date.now();
let generated = 0;
const inflight = new Map<string, Promise<Buffer>>();

async function synthesize(voice: string, locale: string, rate: number, text: string): Promise<Buffer> {
  if (Date.now() - windowStart > 3600_000) { windowStart = Date.now(); generated = 0; }
  if (generated >= config.azure.maxPerHour) throw new HttpError(503, 'Trop de voix générées cette heure-ci');
  const pct = Math.round((rate - 1) * 100);
  const ssml = `<speak version="1.0" xml:lang="${locale}"><voice name="${xml(voice)}"><prosody rate="${pct >= 0 ? '+' : ''}${pct}%">${xml(text)}</prosody></voice></speak>`;
  let res: Response;
  try {
    res = await fetch(config.azure.url, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': config.azure.key!,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': FORMAT,
        'User-Agent': 'caa-loui',
      },
      body: ssml,
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new HttpError(502, 'Le service de voix ne répond pas');
  }
  // Offre gratuite Azure : 20 requêtes par minute. L'appareil réessaiera plus tard.
  if (res.status === 429) throw new HttpError(503, 'Service de voix occupé, réessayez dans un moment');
  if (!res.ok) throw new HttpError(502, `Le service de voix a refusé la demande (${res.status})`);
  generated++;
  return Buffer.from(await res.arrayBuffer());
}

export async function ttsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/tts/status', async (req) => {
    await requireAuth(req);
    return { enabled: !!config.azure.key, langs: config.azure.key ? Object.keys(config.azure.voices) : [] };
  });

  app.get('/api/tts', async (req, reply) => {
    await requireAuth(req);
    if (!config.azure.key) throw new HttpError(404, 'Voix d\'enfant non configurée');
    const q = z.object({
      l: z.string().regex(/^[a-z]{2}$/),
      r: z.coerce.number().min(0.5).max(1.5).default(1),
      t: z.string().trim().min(1).max(300),
    }).parse(req.query);
    const v = config.azure.voices[q.l];
    if (!v) throw new HttpError(404, 'Pas de voix pour cette langue');
    const rate = Math.round(q.r * 20) / 20; // pas de 0,05 : moins de variantes à générer
    const key = createHash('sha256').update(`${v.voice}|${rate}|${q.t}`).digest('hex');
    const file = path.join(config.ttsDir, key.slice(0, 2), `${key}.${EXT}`);

    let audio: Buffer;
    try {
      audio = await readFile(file);
    } catch {
      let p = inflight.get(key);
      if (!p) {
        p = (async () => {
          const buf = await synthesize(v.voice, v.locale, rate, q.t);
          await mkdir(path.dirname(file), { recursive: true });
          await writeFile(`${file}.tmp`, buf);
          await rename(`${file}.tmp`, file);
          return buf;
        })().finally(() => inflight.delete(key));
        inflight.set(key, p);
      }
      audio = await p;
    }
    // L'adresse dépend du texte, de la voix et de la vitesse : le contenu ne change jamais.
    return reply.type(MIME).header('cache-control', 'private, max-age=31536000, immutable').send(audio);
  });
}
