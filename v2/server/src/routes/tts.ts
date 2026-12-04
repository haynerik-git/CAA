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

/**
 * Débit vers Azure : au plus perMinute demandes par minute. Un mot touché par l'enfant attend
 * son tour (8 s au plus) ; un téléchargement en arrière-plan (en-tête x-prefetch) laisse
 * toujours de la place aux mots touchés et repasse plus tard.
 */
let stamps: number[] = [];
/** Diagnostic, visible dans GET /api/tts/status : ce qu'Azure a répondu en dernier. */
const diag = { azureOk: 0, azureErrors: 0, waitingRefusals: 0, lastError: null as null | { at: string; status: number | null; message: string; azure: string } };
function azureFailed(status: number | null, message: string, body = ''): never {
  diag.azureErrors++;
  diag.lastError = { at: new Date().toISOString(), status, message, azure: body.slice(0, 300) };
  console.warn(`[voix] Azure ${status ?? 'injoignable'} : ${message} ${body.slice(0, 300)}`);
  throw new HttpError(status === 429 ? 503 : 502, message);
}
async function slot(prefetch: boolean): Promise<void> {
  for (let waited = 0; ; ) {
    const now = Date.now();
    stamps = stamps.filter((t) => now - t < 60_000);
    if (config.azure.perMinute - stamps.length > (prefetch ? 3 : 0)) { stamps.push(now); return; }
    if (prefetch || waited >= 8000) {
      diag.waitingRefusals++;
      throw new HttpError(503, `En attente : le serveur limite à ${config.azure.perMinute} voix par minute`);
    }
    const ms = Math.max(100, Math.min(500, 60_000 - (now - stamps[0])));
    await new Promise((r) => setTimeout(r, ms));
    waited += ms;
  }
}

async function synthesize(voice: string, locale: string, rate: number, pitch: number, text: string, prefetch: boolean): Promise<Buffer> {
  if (Date.now() - windowStart > 3600_000) { windowStart = Date.now(); generated = 0; }
  if (generated >= config.azure.maxPerHour) throw new HttpError(503, 'Trop de voix générées cette heure-ci');
  await slot(prefetch);
  const pct = Math.round((rate - 1) * 100);
  const sign = (n: number) => `${n >= 0 ? '+' : ''}${n}%`;
  const ssml = `<speak version="1.0" xml:lang="${locale}"><voice name="${xml(voice)}"><prosody rate="${sign(pct)}" pitch="${sign(pitch)}">${xml(text)}</prosody></voice></speak>`;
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
  } catch (e) {
    azureFailed(null, `Azure ne répond pas (${config.azure.url.split('/')[2]})`, String((e as Error).message ?? e));
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    // Offre gratuite Azure : 20 requêtes par minute, et un quota mensuel de caractères.
    if (res.status === 429) azureFailed(429, `Azure limite les demandes (429)${res.headers.get('retry-after') ? `, réessayer dans ${res.headers.get('retry-after')} s` : ''} : limite par minute ou quota mensuel de l'offre gratuite`, body);
    if (res.status === 401 || res.status === 403) azureFailed(res.status, `Azure refuse la clé (${res.status}) : vérifiez AZURE_SPEECH_KEY et AZURE_SPEECH_REGION (région de la ressource Speech) dans .env`, body);
    if (res.status === 400) azureFailed(400, `Azure refuse la demande (400) : nom de voix inconnu ? (${voice})`, body);
    azureFailed(res.status, `Azure a refusé la demande (${res.status})`, body);
  }
  diag.azureOk++;
  generated++;
  return Buffer.from(await res.arrayBuffer());
}

/** Les voix Azure d'enfant connues (le catalogue Azure ne donne pas l'âge des voix). */
const CHILD = new Set(['fr-FR-EloiseNeural', 'en-GB-MaisieNeural', 'en-US-AnaNeural', 'de-DE-GiselaNeural', 'it-IT-PierinaNeural']);

type AzureVoice = { ShortName: string; DisplayName?: string; LocalName?: string; Gender?: string; Locale: string };
let catalog: { at: number; list: AzureVoice[] } | null = null;
/** Catalogue des voix Azure, gardé 24 h (null si indisponible). */
async function azureVoices(): Promise<AzureVoice[] | null> {
  if (catalog && Date.now() - catalog.at < 86400_000) return catalog.list;
  try {
    const r = await fetch(config.azure.voicesUrl, { headers: { 'Ocp-Apim-Subscription-Key': config.azure.key! }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return catalog?.list ?? null;
    catalog = { at: Date.now(), list: (await r.json()) as AzureVoice[] };
    return catalog.list;
  } catch {
    return catalog?.list ?? null;
  }
}

/** Une voix est acceptée si elle est de la langue demandée (Azure refuse les noms inconnus). */
const VOICE_NAME = /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z]+Neural$/;

export async function ttsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/tts/status', async (req) => {
    await requireAuth(req);
    if (!config.azure.key) return { enabled: false, langs: [], defaults: {} };
    const defaults = Object.fromEntries(Object.entries(config.azure.voices).map(([l, v]) => [l, { fille: v.fille, garcon: v.garcon }]));
    return {
      enabled: true, langs: Object.keys(config.azure.voices), defaults,
      // Pour comprendre un problème de voix : ouvrir cette adresse dans le navigateur, connecté.
      diagnostic: { region: config.azure.url.split('/')[2], perMinute: config.azure.perMinute, generatedThisHour: generated, ...diag },
    };
  });

  /** Voix Azure d'une langue, pour le choix dans le mode aidant. */
  app.get('/api/tts/voices', async (req) => {
    await requireAuth(req);
    if (!config.azure.key) return [];
    const { l } = z.object({ l: z.string().regex(/^[a-z]{2}$/) }).parse(req.query);
    const conf = config.azure.voices[l];
    if (!conf) return [];
    const list = (await azureVoices()) ?? [conf.fille.voice, conf.garcon.voice].map((n) => ({ ShortName: n, Locale: conf.locale } as AzureVoice));
    return list
      .filter((v) => v.Locale.toLowerCase().startsWith(`${l}-`) && VOICE_NAME.test(v.ShortName))
      .map((v) => ({
        name: v.ShortName,
        label: v.LocalName || v.DisplayName || v.ShortName.split('-')[2].replace(/Neural$/, ''),
        gender: v.Gender === 'Male' ? 'homme' : v.Gender === 'Female' ? 'femme' : '',
        locale: v.Locale,
        child: CHILD.has(v.ShortName),
      }))
      .sort((a, b) => Number(b.locale === conf.locale) - Number(a.locale === conf.locale) || Number(b.child) - Number(a.child) || a.label.localeCompare(b.label));
  });

  app.get('/api/tts', async (req, reply) => {
    await requireAuth(req);
    if (!config.azure.key) throw new HttpError(404, 'Voix d\'enfant non configurée');
    const q = z.object({
      l: z.string().regex(/^[a-z]{2}$/),
      /** voix Azure (par défaut : celle d'une fille dans cette langue) */
      v: z.string().regex(VOICE_NAME).optional(),
      /** hauteur en % (−30 à +40) */
      p: z.coerce.number().min(-30).max(40).default(0),
      r: z.coerce.number().min(0.5).max(1.5).default(1),
      t: z.string().trim().min(1).max(300),
    }).parse(req.query);
    const conf = config.azure.voices[q.l];
    if (!conf) throw new HttpError(404, 'Pas de voix pour cette langue');
    const voice = q.v ?? conf.fille.voice;
    // La voix doit parler la langue demandée : jamais une voix française pour de l'espagnol.
    if (!voice.toLowerCase().startsWith(`${q.l}-`)) throw new HttpError(400, 'Cette voix ne parle pas cette langue');
    const rate = Math.round(q.r * 20) / 20; // pas de 0,05 et de 5 % : moins de variantes à générer
    const pitch = Math.round(q.p / 5) * 5;
    const key = createHash('sha256').update(`${voice}|${rate}|${pitch}|${q.t}`).digest('hex');
    const file = path.join(config.ttsDir, key.slice(0, 2), `${key}.${EXT}`);

    let audio: Buffer;
    try {
      audio = await readFile(file);
    } catch {
      let p = inflight.get(key);
      if (!p) {
        p = (async () => {
          const buf = await synthesize(voice, `${voice.split('-')[0]}-${voice.split('-')[1]}`, rate, pitch, q.t, req.headers['x-prefetch'] === '1');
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
