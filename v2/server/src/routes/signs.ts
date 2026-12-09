import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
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
 * GET  /api/signs/:lg/liens     pictos reliés à la main à un signe : { idDuMot: signe } (SIGNS_DIR/<langue>-liens.json)
 * PUT  /api/signs/:lg/liens     relie un picto à un signe (ou retire le lien : signe null)
 */

const HEAD = 'mot;etape;main;forme;lieu;paume;doigts;mouvement;repetitions;duree;visage;note';
type Status = 'valide' | 'a-revoir' | 'retire';
type Override = { rows?: string[] | null; status: Status; by: string; at: string; comment?: string };

const LG = z.string().regex(/^[a-z]{2}$/);
const baseFile = (lg: string) => path.join(config.webDir, 'avatar', `signes-${lg}.csv`);
const dataFile = (lg: string) => path.join(config.signsDir, `${lg}.json`);
const srcFile = (lg: string) => path.join(config.signsDir, `${lg}-sources.json`);
const liensFile = (lg: string) => path.join(config.signsDir, `${lg}-liens.json`);
type Lien = { mot: string; by: string; at: string };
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

  /** Vidéo source (dictionnaire) de chaque mot : { mot: adresse }, pour montrer la vraie vidéo au lieu de l'avatar. */
  app.get('/api/signs/:lg/sources', async (req, reply) => {
    await requireAuth(req);
    const lg = LG.parse((req.params as { lg: string }).lg);
    const s = await readSources(lg);
    const out: Record<string, string> = {};
    for (const [mot, v] of Object.entries(s)) if (v?.video && /^https:\/\//.test(v.video)) out[mot] = v.video;
    return reply.header('cache-control', 'no-cache').send(out);
  });

  /** Pictos reliés à la main à un signe (le nom du picto ne suffisait pas à le retrouver). */
  app.get('/api/signs/:lg/liens', async (req, reply) => {
    await requireAuth(req);
    const lg = LG.parse((req.params as { lg: string }).lg);
    const o = await readJson<Lien>(liensFile(lg));
    return reply.header('cache-control', 'no-cache').send(Object.fromEntries(Object.entries(o).map(([id, l]) => [id, l.mot])));
  });
  app.put('/api/signs/:lg/liens', async (req) => {
    const auth = await requireSignEditor(req);
    const lg = LG.parse((req.params as { lg: string }).lg);
    const b = z.object({ wordId: z.number().int().positive(), mot: z.string().trim().min(1).max(200).nullable() }).parse(req.body);
    await updateFile<Lien>(liensFile(lg), (o) => {
      if (b.mot === null) delete o[b.wordId]; else o[b.wordId] = { mot: b.mot, by: auth.user!.login, at: new Date().toISOString() };
    });
    return { ok: true };
  });

  app.get('/api/signs/:lg/revue', async (req) => {
    await requireSignEditor(req);
    const lg = LG.parse((req.params as { lg: string }).lg);
    const base = group(await readBase(lg)); const o = await readOverrides(lg);
    const sources = await readSources(lg);
    // + les mots qui n'ont qu'une vidéo source choisie sur le serveur (page « Traductions des pictos »)
    const seul = Object.keys(await readJson<Source>(srcFile(lg))).filter((m) => !base.has(m) && !(m in o) && sources[m]?.video);
    const mots = [...base.keys(), ...Object.keys(o).filter((m) => !base.has(m)), ...seul];
    return {
      lg, head: HEAD,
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
  /**
   * Cherche la vidéo d'un mot sur Mira què dic (LSC). Le site lit ses vidéos en « blob: » (adresse valable seulement
   * dans l'onglet) ; les vraies sont dans data/videos/, nommées d'après le mot sans accent : <mot>proc.mp4 ou <mot>.mp4.
   */
  /**
   * Cherche un mot dans le dictionnaire source de la langue : Mira què dic (ca), Spread the Sign (es, fr).
   * Renvoie des propositions { titre, video, page } (vidéo .mp4 directe).
   */
  app.get('/api/signs/:lg/chercher', async (req) => {
    await requireSignEditor(req);
    const lg = LG.parse((req.params as { lg: string }).lg);
    const { q } = z.object({ q: z.string().trim().min(1).max(80) }).parse(req.query);
    if (lg === 'ca') {
      return { source: 'Mira què dic', resultats: await mqdicTous(q) };
    }
    const loc = ({ es: 'es.es', fr: 'fr.fr' } as Record<string, string>)[lg];
    if (!loc) throw new HttpError(400, 'Pas de dictionnaire source pour cette langue');
    // en français, Elix d'abord (dictionnaire de référence de la LSF), puis Spread the Sign
    const ex = lg === 'fr' ? await elix(q).catch(() => []) : [];
    const src = ex.length ? 'Elix et Spread the Sign' : 'Spread the Sign';
    const cle = `${loc}|${q.toLowerCase()}`, vu = stsCache.get(cle);
    if (vu && Date.now() - vu.at < 24 * 3600e3) return { source: src, resultats: [...ex, ...vu.r] };
    const base = 'https://www.spreadthesign.com';
    const get = async (u: string) => { const r = await fetch(u, { signal: AbortSignal.timeout(10000), headers: { 'user-agent': 'Mozilla/5.0 (CAA)' } }); if (!r.ok) throw new Error(String(r.status)); return r.text(); };
    let html: string;
    try { html = await get(`${base}/${loc}/search/?q=${encodeURIComponent(q)}`); } catch {
      if (ex.length) return { source: 'Elix', resultats: ex };
      throw new HttpError(502, 'Spread the Sign ne répond pas');
    }
    const found: { id: string; titre: string; sens: string }[] = [];
    const re = /id="result-(\d+)">\s*<div class="search-result-title">\s*<a [^>]*>\s*([^<]+?)\s*(?:<small>([^<]*)<\/small>)?\s*<\/a>/g;
    for (let m; (m = re.exec(html)) && found.length < 5;) if (!found.some((f) => f.id === m![1])) found.push({ id: m[1], titre: m[2].trim(), sens: (m[3] ?? '').trim() });
    const resultats = [];
    for (const f of found) {
      const page = `${base}/${loc}/word/${f.id}/x/0/`;
      try { const v = (await get(page)).match(/https:\/\/media\.spreadthesign\.com\/video\/mp4\/[\w/.-]+\.mp4/); if (v) resultats.push({ titre: f.titre + (f.sens ? ` (${f.sens})` : ''), video: v[0], page }); } catch { /* suivant */ }
    }
    stsCache.set(cle, { at: Date.now(), r: resultats }); if (stsCache.size > 2000) stsCache.delete(stsCache.keys().next().value!);
    return { source: src, resultats: [...ex, ...resultats] };
  });

  app.get('/api/signs/mqdic', async (req) => {
    await requireSignEditor(req);
    const { mot } = z.object({ mot: z.string().trim().min(1).max(80) }).parse(req.query);
    const video = await mqdic(mot);
    if (!video) throw new HttpError(404, `Pas de vidéo trouvée sur Mira què dic pour « ${mot.split('/')[0].trim()} »`);
    return { video, page: 'https://mqdic.edigital.cat/' };
  });

  app.put('/api/signs/:lg/source', async (req) => {
    const auth = await requireSignEditor(req);
    const lg = LG.parse((req.params as { lg: string }).lg);
    const b = z.object({ mot: z.string().min(1).max(120), video: z.string().max(500).nullable(), page: z.string().url().max(500).optional() }).parse(req.body);
    if (b.video?.startsWith('blob:')) throw new HttpError(400, 'Adresse « blob: » : elle ne marche que dans l\'onglet du site. Utilisez « Chercher sur Mira què dic » ou le lien direct du fichier .mp4.');
    if (b.video) safeUrl(b.video);
    const o = await updateFile<Source>(srcFile(lg), (all) => {
      all[b.mot] = b.video ? { source: hostName(b.page ?? b.video), video: b.video, page: b.page ?? b.video, by: auth.user!.login, at: new Date().toISOString() } : { by: auth.user!.login, at: new Date().toISOString() };
    });
    return { ok: true, source: o[b.mot] };
  });
}

/* ---------- vidéo de référence ---------- */
/**
 * Elix (LSF) : la page publique d'un mot (dico.elix-lsf.fr/dictionnaire/<mot>) contient ses sens et leurs signes
 * (window.__PRELOADED_STATE__). On garde la première vidéo de signe de chaque sens, avec le début de la définition.
 */
const elixCache = new Map<string, { at: number; r: { titre: string; video: string; page: string }[] }>();
async function elix(q: string): Promise<{ titre: string; video: string; page: string }[]> {
  const mot = q.split('/')[0].trim().toLowerCase(), vu = elixCache.get(mot);
  if (vu && Date.now() - vu.at < 24 * 3600e3) return vu.r;
  const page = `https://dico.elix-lsf.fr/dictionnaire/${encodeURIComponent(mot)}`;
  const r = await fetch(page, { signal: AbortSignal.timeout(10000), headers: { 'user-agent': 'Mozilla/5.0 (CAA)' } });
  if (!r.ok) return [];
  const html = await r.text(), i = html.indexOf('window.__PRELOADED_STATE__ =');
  if (i < 0) return [];
  const debut = html.indexOf('{', i), fin = html.indexOf('</script>', debut);
  let etat: { search?: { results?: { name?: string; meanings?: { definition?: string; wordSigns?: { uri?: string }[] }[] }[] } };
  try { etat = JSON.parse(html.slice(debut, fin).trim().replace(/;\s*$/, '')); } catch { return []; }
  const out: { titre: string; video: string; page: string }[] = [];
  for (const res of etat.search?.results ?? []) {
    for (const m of res.meanings ?? []) {
      const v = m.wordSigns?.find((w) => w.uri && /^https:\/\//.test(w.uri))?.uri; if (!v || out.some((o) => o.video === v)) continue;
      const def = (m.definition ?? '').replace(/\{[^}]*\}\s*/g, '').trim();
      out.push({ titre: `${res.name ?? mot}${def ? ` (${def.length > 50 ? def.slice(0, 48) + '…' : def})` : ''}`, video: v, page });
      if (out.length >= 6) break;
    }
  }
  elixCache.set(mot, { at: Date.now(), r: out }); if (elixCache.size > 2000) elixCache.delete(elixCache.keys().next().value!);
  return out;
}
/** Recherches Spread the Sign déjà faites (24 h) : la page Traductions cherche beaucoup de mots d'un coup. */
const stsCache = new Map<string, { at: number; r: { titre: string; video: string; page: string }[] }>();
/**
 * Index de Mira què dic (data/data.json : 3 600 mots, chacun avec ses vidéos), gardé 24 h en mémoire.
 * Les noms de fichier ne suivent pas toujours le mot (« vaca » -> vacaaniml.mp4) : on cherche dans l'index d'abord.
 */
type MqMot = { paraula: string; repeticio?: string; videos?: string[] };
let mqIndex: { at: number; mots: MqMot[] } | null = null;
const sansAccent = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/·/g, '').replace(/\s+/g, ' ').trim();
async function mqdicIndex(): Promise<MqMot[]> {
  if (mqIndex && Date.now() - mqIndex.at < 24 * 3600e3) return mqIndex.mots;
  try {
    const r = await fetch('https://mqdic.edigital.cat/data/data.json', { signal: AbortSignal.timeout(15000) });
    if (r.ok) { const d = (await r.json()) as { paraules?: MqMot[] }; if (d.paraules?.length) mqIndex = { at: Date.now(), mots: d.paraules }; }
  } catch { /* site injoignable : on garde l'ancien index, ou on devine le nom du fichier */ }
  return mqIndex?.mots ?? [];
}
/** Tous les résultats de Mira què dic pour un mot : le mot exact d'abord, puis ceux qui commencent par lui, puis qui le contiennent. */
async function mqdicTous(q: string): Promise<{ titre: string; video: string; page: string }[]> {
  const n = sansAccent(q.split('/')[0]); if (!n) return [];
  const mots = await mqdicIndex(), out: { titre: string; video: string; page: string }[] = [];
  const rang = (m: MqMot) => { const p = sansAccent(m.paraula); return p === n ? 0 : p.startsWith(n) ? 1 : p.includes(n) ? 2 : 9; };
  for (const m of mots.filter((x) => rang(x) < 9).sort((a, b) => rang(a) - rang(b))) {
    for (const v of m.videos ?? []) {
      out.push({ titre: m.paraula.toLowerCase() + (m.repeticio ? ` (${m.repeticio.toLowerCase()})` : ''), video: `https://mqdic.edigital.cat/data/videos/${encodeURIComponent(v)}`, page: 'https://mqdic.edigital.cat/' });
      if (out.length >= 8) return out;
    }
  }
  if (!out.length) { const v = await mqdicDevine(q); if (v) out.push({ titre: n, video: v, page: 'https://mqdic.edigital.cat/' }); }
  return out;
}
async function mqdic(mot: string): Promise<string | null> { return (await mqdicTous(mot))[0]?.video ?? null; }
/** Sans l'index : data/videos/<mot sans accent>proc.mp4 ou <mot>.mp4 (null si aucune). */
async function mqdicDevine(mot: string): Promise<string | null> {
  const base = mot.split('/')[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/·/g, '').trim();
  const slugs = [...new Set([base.replace(/[^a-z0-9]+/g, ''), base.replace(/[^a-z0-9]+/g, '_'), base.replace(/[^a-z0-9]+/g, '-')])].filter(Boolean);
  for (const sl of slugs) for (const f of [`${sl}proc.mp4`, `${sl}.mp4`, `${sl}proc2.mp4`, `${sl}2.mp4`]) {
    const url = `https://mqdic.edigital.cat/data/videos/${encodeURIComponent(f)}`;
    try {
      const r = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(6000) });
      if (r.ok && /video|octet/.test(r.headers.get('content-type') ?? 'video')) return url;
    } catch { /* site injoignable : on essaie la suivante */ }
  }
  return null;
}
const NOMS: Record<string, string> = { 'dico.elix-lsf.fr': 'Elix', 'mqdic.edigital.cat': 'Mira què dic', 'spreadthesign.com': 'Spread the Sign', 'media.spreadthesign.com': 'Spread the Sign' };
const hostName = (u: string) => { try { const h = new URL(u).hostname.replace(/^www\./, ''); return NOMS[h] ?? h; } catch { return 'vidéo'; } };
/** https seulement, pas d'adresse du réseau local. */
function safeUrl(u: string): string {
  let url: URL; try { url = new URL(u); } catch { throw new HttpError(400, 'Adresse de vidéo invalide'); }
  if (url.protocol !== 'https:') throw new HttpError(400, 'La vidéo doit être en https');
  const h = url.hostname;
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(h) || /^(\d+\.){3}\d+$/.test(h) || h.includes(':')) throw new HttpError(400, 'Adresse de vidéo refusée');
  return url.href;
}
