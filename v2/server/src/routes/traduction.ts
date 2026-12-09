import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { HttpError, requireAuth, requireRole } from '../auth.js';
import { buildBoard } from '../board.js';
import { config } from '../config.js';
import { query } from '../db.js';
import { saveTranslations } from './edit.js';

/**
 * Revoir les traductions des mots et des pages d'un profil (page « Traductions ») : un picto mal traduit ou pas
 * traduit ne retrouve ni son signe ni sa vidéo source. Les propositions viennent du dictionnaire des signes
 * (« catalan / français », côté navigateur) et d'ARASAAC (le même pictogramme dans l'autre langue).
 *
 * GET /api/profiles/:id/traduction/:lg   mots et pages du profil : français, traduction actuelle (null si absente)
 * GET /api/traduction/arasaac?q=…&lg=ca  mots ARASAAC dans la langue lg pour un mot français
 * PUT /api/profiles/:id/traduction       enregistre des traductions { lg, items: [{ k: 'w'|'p', id, name }] }
 */
const LG = z.enum(['es', 'ca', 'en']);
/* en lecture, aussi le français : la page sert alors à trouver les vidéos des signes (pas de traduction à faire) */
const LG_LIRE = z.enum(['es', 'ca', 'en', 'fr']);
const pid = (req: FastifyRequest) => z.coerce.number().int().positive().parse((req.params as { id: string }).id);

/** Mots et pages présents sur les pages du profil. */
async function elements(profileId: number): Promise<{ words: number[]; pages: number[] }> {
  const b = await buildBoard(profileId, { edit: true }) as { pages: { id: number; cells: ({ k: string; id: number } | null)[] }[] };
  const words = new Set<number>();
  for (const p of b.pages) for (const c of p.cells) if (c && c.k === 'w') words.add(c.id);
  return { words: [...words], pages: b.pages.map((p) => p.id) };
}

async function labels(table: string, ref: string, ids: number[]): Promise<Map<number, Record<string, string>>> {
  const m = new Map<number, Record<string, string>>();
  if (!ids.length) return m;
  const rows = await query<{ ref: number; lang: string; name: string }>(
    `SELECT t.${ref} AS ref, l.name AS lang, t.name FROM ${table} t JOIN lang l ON l.id = t.lang_id WHERE t.${ref} IN (?) ORDER BY t.id`, [ids]);
  for (const r of rows) { const o = m.get(r.ref) ?? {}; if (r.name?.trim()) o[r.lang] = r.name.trim(); m.set(r.ref, o); }
  return m;
}

/** Mots ARASAAC (cache mémoire) */
const cache = new Map<string, string[]>();
async function arasaac(q: string, lg: string): Promise<string[]> {
  const key = `${lg}|${q.toLowerCase()}`; const hit = cache.get(key); if (hit) return hit;
  const get = async (u: string) => { const r = await fetch(u, { signal: AbortSignal.timeout(8000) }); if (!r.ok) return null; return r.json(); };
  let found: { _id: number }[] = [];
  try { found = ((await get(`${config.arasaacApi}/pictograms/fr/bestsearch/${encodeURIComponent(q)}`)) as typeof found) ?? []; } catch { /* essai suivant */ }
  if (!found.length) {
    try { found = ((await get(`${config.arasaacApi}/pictograms/fr/search/${encodeURIComponent(q)}`)) as typeof found) ?? []; }
    catch { throw new HttpError(502, 'ARASAAC ne répond pas'); }
  }
  const out: string[] = [];
  for (const p of found.slice(0, 4)) {
    try {
      const d = (await get(`${config.arasaacApi}/pictograms/${lg}/${p._id}`)) as { keywords?: { keyword?: string }[] } | null;
      const k = d?.keywords?.[0]?.keyword?.trim(); if (k && !out.some((x) => x.toLowerCase() === k.toLowerCase())) out.push(k);
    } catch { /* pictogramme suivant */ }
  }
  cache.set(key, out);
  return out;
}

export async function traductionRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/profiles/:id/traduction/:lg', async (req) => {
    const id = pid(req);
    await requireRole(req, id, 'editor');
    const lg = LG_LIRE.parse((req.params as { lg: string }).lg);
    const { words, pages } = await elements(id);
    const w = await labels('word_translation', 'word_translation_id', words);
    const p = await labels('page_translation', 'page_id', pages);
    const base = words.length ? await query<{ id: number; name: string; filename: string | null }>('SELECT id, name, filename FROM word WHERE id IN (?)', [words]) : [];
    const pbase = pages.length ? await query<{ id: number; name: string }>('SELECT id, title AS name FROM page WHERE id IN (?)', [pages]) : [];
    const img = (f: string | null) => (f ? `/media/${f}` : null);
    return {
      lg,
      items: [
        ...pbase.map((x) => ({ k: 'p', id: x.id, fr: p.get(x.id)?.fr ?? x.name, cur: lg === 'fr' ? p.get(x.id)?.fr ?? x.name : p.get(x.id)?.[lg] ?? null, img: null })),
        ...base.map((x) => ({ k: 'w', id: x.id, fr: w.get(x.id)?.fr ?? x.name, cur: lg === 'fr' ? w.get(x.id)?.fr ?? x.name : w.get(x.id)?.[lg] ?? null, img: img(x.filename) })),
      ],
    };
  });

  app.get('/api/traduction/arasaac', async (req) => {
    const auth = await requireAuth(req);
    if (!auth.user) throw new HttpError(403, 'Réservé aux adultes');
    const q = z.object({ q: z.string().trim().min(1).max(100), lg: LG }).parse(req.query);
    return { propositions: await arasaac(q.q, q.lg) };
  });

  app.put('/api/profiles/:id/traduction', async (req) => {
    const id = pid(req);
    await requireRole(req, id, 'editor');
    const b = z.object({
      lg: LG,
      items: z.array(z.object({ k: z.enum(['w', 'p']), id: z.number().int().positive(), name: z.string().trim().max(200) })).max(2000),
    }).parse(req.body);
    // seulement les mots et pages de ce profil
    const { words, pages } = await elements(id); const W = new Set(words), P = new Set(pages);
    let n = 0;
    for (const it of b.items) {
      if (it.k === 'w' ? !W.has(it.id) : !P.has(it.id)) continue;
      await saveTranslations(it.k === 'w' ? 'word' : 'page', it.id, { [b.lg]: it.name.replace(/[;]/g, ',') });
      n++;
    }
    return { ok: true, n };
  });
}
