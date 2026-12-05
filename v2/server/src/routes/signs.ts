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
 */

const HEAD = 'mot;etape;main;forme;lieu;paume;doigts;mouvement;repetitions;duree;visage;note';
type Status = 'valide' | 'a-revoir' | 'retire';
type Override = { rows?: string[] | null; status: Status; by: string; at: string; comment?: string };

const LG = z.string().regex(/^[a-z]{2}$/);
const baseFile = (lg: string) => path.join(config.webDir, 'avatar', `signes-${lg}.csv`);
const dataFile = (lg: string) => path.join(config.signsDir, `${lg}.json`);

async function readBase(lg: string): Promise<string[]> {
  let text: string;
  try { text = await readFile(baseFile(lg), 'utf8'); } catch { throw new HttpError(404, 'Pas de signes pour cette langue'); }
  return text.replace(/^﻿/, '').split(/\r?\n/).slice(1).filter((l) => l.trim());
}
async function readOverrides(lg: string): Promise<Record<string, Override>> {
  try { return JSON.parse(await readFile(dataFile(lg), 'utf8')); } catch { return {}; }
}
/** Une écriture à la fois par langue, fichier remplacé d'un coup (jamais à moitié écrit). */
const queue = new Map<string, Promise<unknown>>();
function update(lg: string, fn: (o: Record<string, Override>) => void): Promise<Record<string, Override>> {
  const run = (queue.get(lg) ?? Promise.resolve()).then(async () => {
    const o = await readOverrides(lg); fn(o);
    await mkdir(config.signsDir, { recursive: true });
    const f = dataFile(lg); await writeFile(`${f}.tmp`, JSON.stringify(o, null, 1)); await rename(`${f}.tmp`, f);
    return o;
  });
  queue.set(lg, run.catch(() => {}));
  return run;
}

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
    let sources: Record<string, unknown> = {};
    try { sources = JSON.parse(await readFile(path.join(config.webDir, 'avatar', `sources-${lg}.json`), 'utf8')); } catch { /* pas d'index */ }
    const mots = [...base.keys(), ...Object.keys(o).filter((m) => !base.has(m))];
    return {
      lg, head: HEAD,
      signs: mots.map((mot) => ({ mot, base: base.get(mot) ?? [], decision: o[mot] ?? null, source: sources[mot] ?? null })),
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
}
