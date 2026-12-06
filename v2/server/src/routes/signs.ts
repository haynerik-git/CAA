import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { HttpError, requireAuth, type Auth } from '../auth.js';
import { config } from '../config.js';
import { query } from '../db.js';

/**
 * Signes de l'avatar 3D, avec la validation par les adultes.
 *
 * Les gestes de base sont dans le projet : v2/prototype/avatar/signes-<langue>.csv (une ligne par
 * étape, la 1re colonne est le mot). Les corrections et validations faites dans la page
 * « Validation des signes » sont gardées à part, dans SIGNS_DIR/<langue>.json (hors git : un
 * `git pull` ne les écrase pas) :
 *   { "<mot>": { rows: [lignes CSV] | null (retiré) | absent (gestes de base), status, by, at, comment } }
 *
 * GET  /api/signs/:lg           CSV des signes, corrections appliquées (lu par l'application)
 * GET  /api/signs/:lg/revue     tout pour la page de validation (adultes éditeurs)
 * PUT  /api/signs/:lg/revue     enregistre la décision sur un mot
 * DELETE /api/signs/:lg/revue?mot=…  revient aux gestes de base
 * PUT  /api/signs/:lg/source    change la vidéo de référence d'un mot (SIGNS_DIR/<langue>-sources.json)
 * POST /api/signs/:lg/analyse   relit la vidéo de référence avec Claude et propose un geste (rien n'est enregistré)
 */

const HEAD = 'mot;etape;main;forme;lieu;paume;doigts;mouvement;repetitions;duree;visage;note';
type Status = 'valide' | 'a-revoir' | 'retire';
type Override = { rows?: string[] | null; status: Status; by: string; at: string; comment?: string };

const LG = z.string().regex(/^[a-z]{2}$/);
const baseFile = (lg: string) => path.join(config.webDir, 'avatar', `signes-${lg}.csv`);
const dataFile = (lg: string) => path.join(config.signsDir, `${lg}.json`);
const srcFile = (lg: string) => path.join(config.signsDir, `${lg}-sources.json`);
type Source = { source?: string; page?: string; video?: string; sens?: string; by?: string; at?: string };

async function readBase(lg: string): Promise<string[]> {
  let text: string;
  try { text = await readFile(baseFile(lg), 'utf8'); } catch { throw new HttpError(404, 'Pas de signes pour cette langue'); }
  return text.replace(/^﻿/, '').split(/\r?\n/).slice(1).filter((l) => l.trim());
}
async function readJson<T>(f: string): Promise<Record<string, T>> {
  try { return JSON.parse(await readFile(f, 'utf8')); } catch { return {}; }
}
const readOverrides = (lg: string) => readJson<Override>(dataFile(lg));
/** Vidéos de référence : celles du projet (sources-<langue>.json), remplacées par celles choisies sur le serveur. */
async function readSources(lg: string): Promise<Record<string, Source>> {
  const base = await readJson<Source>(path.join(config.webDir, 'avatar', `sources-${lg}.json`));
  return { ...base, ...(await readJson<Source>(srcFile(lg))) };
}
/** Une écriture à la fois par langue, fichier remplacé d'un coup (jamais à moitié écrit). */
const queue = new Map<string, Promise<unknown>>();
function updateFile<T>(f: string, fn: (o: Record<string, T>) => void): Promise<Record<string, T>> {
  const run = (queue.get(f) ?? Promise.resolve()).then(async () => {
    const o = await readJson<T>(f); fn(o);
    await mkdir(config.signsDir, { recursive: true });
    await writeFile(`${f}.tmp`, JSON.stringify(o, null, 1)); await rename(`${f}.tmp`, f);
    return o;
  });
  queue.set(f, run.catch(() => {}));
  return run;
}
const update = (lg: string, fn: (o: Record<string, Override>) => void) => updateFile<Override>(dataFile(lg), fn);

const motOf = (row: string) => row.split(';')[0];
/** Mots dans l'ordre du fichier, avec leurs lignes. */
function group(rows: string[]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const r of rows) { const k = motOf(r); if (!m.has(k)) m.set(k, []); m.get(k)!.push(r); }
  return m;
}
async function merged(lg: string): Promise<string[]> {
  const base = group(await readBase(lg)); const o = await readOverrides(lg); const out: string[] = [];
  for (const [mot, rows] of base) {
    const x = o[mot];
    if (x?.status === 'retire' || x?.rows === null) continue;
    out.push(...(x?.rows ?? rows));
  }
  for (const [mot, x] of Object.entries(o)) if (!base.has(mot) && x.rows && x.status !== 'retire') out.push(...x.rows);
  return out;
}

/** Validation réservée aux adultes connectés, éditeurs ou propriétaires d'au moins un profil. */
async function requireSignEditor(req: FastifyRequest): Promise<Auth> {
  const auth = await requireAuth(req);
  if (auth.kind === 'device' || !auth.user) throw new HttpError(403, 'Connectez-vous avec un compte adulte');
  const r = await query<{ n: number }>("SELECT COUNT(*) AS n FROM profile_member WHERE user_id = ? AND role IN ('owner','editor')", [auth.user.id]);
  if (!Number(r[0]?.n)) throw new HttpError(403, 'Réservé aux éditeurs d\'un profil');
  return auth;
}

const ROW = z.string().max(400).refine((s) => !/[\r\n]/.test(s) && s.split(';').length >= 4, 'Ligne CSV invalide');

export async function signsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/signs/:lg', async (req, reply) => {
    await requireAuth(req);
    const lg = LG.parse((req.params as { lg: string }).lg);
    const rows = await merged(lg);
    return reply.type('text/csv; charset=utf-8').header('cache-control', 'no-cache').send([HEAD, ...rows].join('\n') + '\n');
  });

  app.get('/api/signs/:lg/revue', async (req) => {
    await requireSignEditor(req);
    const lg = LG.parse((req.params as { lg: string }).lg);
    const base = group(await readBase(lg)); const o = await readOverrides(lg);
    const sources = await readSources(lg);
    const mots = [...base.keys(), ...Object.keys(o).filter((m) => !base.has(m))];
    return {
      lg, head: HEAD, analyse: !!config.anthropicKey,
      signs: mots.map((mot) => ({ mot, base: base.get(mot) ?? [], decision: o[mot] ?? null, source: sources[mot]?.video || sources[mot]?.page ? sources[mot] : null })),
    };
  });

  app.put('/api/signs/:lg/revue', async (req) => {
    const auth = await requireSignEditor(req);
    const lg = LG.parse((req.params as { lg: string }).lg);
    await readBase(lg);
    const b = z.object({
      mot: z.string().min(1).max(120),
      status: z.enum(['valide', 'a-revoir', 'retire']),
      rows: z.array(ROW).min(1).max(12).optional(),
      comment: z.string().max(500).optional(),
    }).parse(req.body);
    if (b.rows) {
      const bad = b.rows.find((r) => motOf(r) !== b.mot);
      if (bad) throw new HttpError(400, `Chaque ligne doit commencer par « ${b.mot} »`);
    }
    const o = await update(lg, (all) => {
      const prev = all[b.mot];
      all[b.mot] = {
        // garder une correction déjà enregistrée si on ne fait que changer le statut
        rows: b.status === 'retire' ? null : b.rows ?? (prev?.rows ?? undefined),
        status: b.status, by: auth.user!.login, at: new Date().toISOString(), ...(b.comment ? { comment: b.comment } : {}),
      };
    });
    return { ok: true, decision: o[b.mot] };
  });

  app.delete('/api/signs/:lg/revue', async (req) => {
    await requireSignEditor(req);
    const lg = LG.parse((req.params as { lg: string }).lg);
    const mot = z.object({ mot: z.string().min(1) }).parse(req.query).mot;
    await update(lg, (all) => { delete all[mot]; });
    return { ok: true };
  });

  /** Change (ou retire) la vidéo de référence d'un mot. */
  app.put('/api/signs/:lg/source', async (req) => {
    const auth = await requireSignEditor(req);
    const lg = LG.parse((req.params as { lg: string }).lg);
    const b = z.object({ mot: z.string().min(1).max(120), video: z.string().url().max(500).nullable(), page: z.string().url().max(500).optional() }).parse(req.body);
    if (b.video) safeUrl(b.video);
    const o = await updateFile<Source>(srcFile(lg), (all) => {
      all[b.mot] = b.video ? { source: hostName(b.page ?? b.video), video: b.video, page: b.page ?? b.video, by: auth.user!.login, at: new Date().toISOString() } : { by: auth.user!.login, at: new Date().toISOString() };
    });
    return { ok: true, source: o[b.mot] };
  });

  /**
   * Relit la vidéo de référence (images extraites avec ffmpeg) et demande à Claude d'écrire le geste
   * dans le format de l'avatar, en tenant compte des limites du corps. Renvoie une proposition :
   * c'est l'adulte qui la regarde, la corrige et l'enregistre.
   */
  app.post('/api/signs/:lg/analyse', async (req) => {
    const auth = await requireSignEditor(req);
    const lg = LG.parse((req.params as { lg: string }).lg);
    if (!config.anthropicKey) throw new HttpError(501, 'Analyse automatique non configurée : ajoutez ANTHROPIC_API_KEY dans le fichier .env du serveur, puis redémarrez-le.');
    const b = z.object({
      mot: z.string().min(1).max(120),
      video: z.string().url().max(500).optional(),
      rows: z.array(z.string().max(400)).max(12).default([]),
      remarque: z.string().max(1000).default(''),
    }).parse(req.body);
    if (!allowAnalyse(auth.user!.id)) throw new HttpError(429, 'Trop d\'analyses d\'affilée : attendez une minute.');
    const src = (await readSources(lg))[b.mot];
    const video = b.video ?? src?.video;
    if (!video) throw new HttpError(400, 'Pas de vidéo de référence pour ce mot : indiquez-en une.');
    const frames = await extractFrames(safeUrl(video));
    const reponse = await askClaude(lg, b.mot, src?.source ?? hostName(video), frames, b.rows, b.remarque);
    return { ...reponse, images: frames.map((f) => ({ t: f.t })) };
  });
}

/* ---------- analyse de la vidéo ---------- */
const run = promisify(execFile);
const LANGUES: Record<string, string> = { fr: 'LSF (langue des signes française)', ca: 'LSC (llengua de signes catalana)', es: 'LSE (lengua de signos española)' };
const hostName = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'vidéo'; } };
/** https seulement, pas d'adresse du réseau local (le serveur ne doit pas aller chercher chez lui). */
function safeUrl(u: string): string {
  let url: URL; try { url = new URL(u); } catch { throw new HttpError(400, 'Adresse de vidéo invalide'); }
  if (url.protocol !== 'https:') throw new HttpError(400, 'La vidéo doit être en https');
  const h = url.hostname;
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(h) || /^(\d+\.){3}\d+$/.test(h) || h.includes(':')) throw new HttpError(400, 'Adresse de vidéo refusée');
  return url.href;
}
const recent = new Map<number, number[]>();
function allowAnalyse(user: number): boolean {
  const now = Date.now(), l = (recent.get(user) ?? []).filter((t) => now - t < 60_000);
  if (l.length >= 4) return false; l.push(now); recent.set(user, l); return true;
}

async function extractFrames(video: string): Promise<{ t: number; data: string }[]> {
  const res = await fetch(video, { redirect: 'follow', signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!res || !res.ok) throw new HttpError(502, `Vidéo introuvable (${res ? res.status : 'pas de réponse'})`);
  const type = res.headers.get('content-type') ?? '';
  if (!/^video\/|octet-stream/.test(type)) throw new HttpError(400, `Ce lien n'est pas une vidéo (${type || 'type inconnu'}) : donnez le lien direct du fichier .mp4`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 40 * 1024 * 1024) throw new HttpError(400, 'Vidéo trop lourde (40 Mo au plus)');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'signe-'));
  try {
    const file = path.join(dir, 'v.mp4'); await writeFile(file, buf);
    let dur = 0;
    try { dur = parseFloat((await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])).stdout); }
    catch (e) { if ((e as { code?: string }).code === 'ENOENT') throw new HttpError(501, 'ffmpeg n\'est pas installé sur le serveur : sudo apt install ffmpeg'); throw new HttpError(400, 'Vidéo illisible'); }
    if (!(dur > 0)) throw new HttpError(400, 'Vidéo illisible');
    // 12 images régulières, sans le tout début ni la toute fin (souvent immobiles)
    const n = 12, out: { t: number; data: string }[] = [];
    for (let k = 0; k < n; k++) {
      const t = Math.round(dur * (0.06 + 0.88 * k / (n - 1)) * 100) / 100, img = path.join(dir, `${k}.jpg`);
      await run('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=384:-2', '-q:v', '4', '-y', img]);
      out.push({ t, data: (await readFile(img)).toString('base64') });
    }
    return out;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

/** Le format des gestes, pris dans la documentation du projet (v2/avatar/LISEZMOI.md). */
let FORMAT = '';
async function formatDoc(): Promise<string> {
  if (FORMAT) return FORMAT;
  try { const t = await readFile(path.join(config.webDir, '..', 'avatar', 'LISEZMOI.md'), 'utf8'); const a = t.indexOf('## Les fichiers'), b = t.indexOf('## Valider'); FORMAT = t.slice(a, b > a ? b : undefined); }
  catch { FORMAT = ''; }
  return FORMAT;
}

const SYSTEM = `Tu animes l'avatar 3D d'une application de communication pour un enfant. On te donne des images
tirées d'une vidéo de dictionnaire de langue des signes, dans l'ordre. Tu écris le geste dans le format CSV de l'avatar
(décrit plus bas) : une ligne par étape et par main, sans ligne d'en-tête, la 1re colonne est le mot tel qu'il est donné.

La personne filmée te fait face : SA main droite est à GAUCHE de l'image. Dans le CSV, droite / gauche sont celles du
personnage (la main dominante est la droite).

Le corps a des limites : ne décris jamais un geste qu'un humain ne peut pas faire.
- Le poignet ne tourne pas sur lui-même à 360° : l'avant-bras tourne d'environ 180° au total (paume vers le bas -> paume
  vers le haut). Un mouvement qui « tourne » en continu est en réalité un aller-retour, un cercle de toute la main ou de
  l'avant-bras.
- Le poignet se plie d'environ 70 à 80° vers la paume ou vers le dos de la main, et peu sur les côtés (20 à 30°).
- Le coude se plie mais ne se tord pas à l'envers ; la main ne passe pas à travers le corps ni la tête.
- Les doigts se plient vers la paume, pas vers le dos de la main.
Garde le geste simple et lisible : la bonne forme de main, au bon endroit, le mouvement principal ; ignore les petits
mouvements parasites. Chaque main a sa propre ligne quand elles ne font pas la même chose (par exemple une main qui
bouge pendant que l'autre reste immobile) ; « deux » seulement quand elles font la même chose en miroir.
Une main absente d'une étape garde la position de l'étape d'avant.
N'utilise que les mots du format (formes, lieux, directions, mouvements, visages). Mets dans la colonne note la source
puis une courte description en français.`;

async function askClaude(lg: string, mot: string, source: string, frames: { t: number; data: string }[], rows: string[], remarque: string) {
  const client = new Anthropic({ apiKey: config.anthropicKey });
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  frames.forEach((f, k) => {
    content.push({ type: 'text', text: `Image ${k + 1}, à ${f.t.toFixed(2)} s :` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: f.data } });
  });
  content.push({ type: 'text', text: [
    `Mot : « ${mot} » — langue : ${LANGUES[lg] ?? lg} — vidéo : ${source}.`,
    rows.length ? `Geste actuel de l'avatar (à corriger s'il ne correspond pas à la vidéo) :\n${rows.join('\n')}` : 'Il n\'y a pas encore de geste pour ce mot.',
    remarque ? `Remarque de l'adulte qui vérifie (à respecter en priorité) : ${remarque}` : '',
    'Écris le geste. Dans « explication », dis en quelques phrases simples ce que tu vois dans la vidéo, étape par étape, et pourquoi tu as choisi ces formes et ces mouvements ; dans « doutes », ce qui n\'est pas sûr (vide sinon).',
  ].filter(Boolean).join('\n\n') });

  const system = `${SYSTEM}\n\n${await formatDoc()}`;
  const ask = (secours: boolean) => client.beta.messages.stream({
    model: config.anthropicModel,
    max_tokens: 16000,
    // modèle de secours si la demande est refusée par erreur ; pas disponible sur tous les comptes
    ...(secours ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    output_config: {
      effort: 'high',
      format: { type: 'json_schema', schema: {
        type: 'object', additionalProperties: false, required: ['lignes', 'explication', 'doutes'],
        properties: { lignes: { type: 'array', items: { type: 'string' } }, explication: { type: 'string' }, doutes: { type: 'string' } },
      } },
    },
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content }],
  }).finalMessage();
  /** message lisible de l'API (« model: … not found », « image too large »…) */
  const detail = (e: InstanceType<typeof Anthropic.APIError>) => {
    const m = (e.error as { error?: { message?: string } } | undefined)?.error?.message ?? e.message;
    return String(m).slice(0, 300);
  };
  let msg;
  try {
    try { msg = await ask(true); }
    catch (e) { if (e instanceof Anthropic.BadRequestError) { console.warn('analyse : nouvel essai sans modèle de secours :', detail(e)); msg = await ask(false); } else throw e; }
  } catch (e: unknown) {
    if (e instanceof Anthropic.AuthenticationError) throw new HttpError(502, 'Clé ANTHROPIC_API_KEY refusée');
    if (e instanceof Anthropic.PermissionDeniedError) throw new HttpError(502, `Accès refusé par l'API : ${detail(e)}`);
    if (e instanceof Anthropic.NotFoundError) throw new HttpError(502, `Modèle introuvable (${config.anthropicModel}) : ${detail(e)}`);
    if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, 'Analyse trop sollicitée : réessayez dans une minute');
    if (e instanceof Anthropic.APIError) throw new HttpError(502, `L'analyse a échoué (${e.status ?? 'réseau'}) : ${detail(e)}`);
    throw e;
  }
  if (msg.stop_reason === 'refusal') throw new HttpError(502, 'L\'analyse a été refusée pour cette vidéo');
  const text = msg.content.map((c) => (c.type === 'text' ? c.text : '')).join('');
  let r: { lignes: string[]; explication: string; doutes: string };
  try { r = JSON.parse(text); } catch { throw new HttpError(502, 'Réponse de l\'analyse illisible : réessayez'); }
  // une ligne par étape et par main, commençant par le mot ; le reste est vérifié par la page (parseSigns)
  const lignes = r.lignes.map((l) => l.trim().replace(/^"|"$/g, '')).filter((l) => l.split(';').length >= 4)
    .map((l) => [mot, ...l.split(';').slice(1)].join(';')).slice(0, 12);
  if (!lignes.length) throw new HttpError(502, 'L\'analyse n\'a pas proposé de geste : réessayez avec une remarque');
  return { lignes, explication: r.explication, doutes: r.doutes, modele: msg.model };
}
