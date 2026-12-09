import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PoolConnection } from 'mysql2/promise';
import { z } from 'zod';
import { HttpError, requireEditor } from '../auth.js';
import { buildBoard, CMAP, mediaUrl, parseSize, spanLayout } from '../board.js';
import { config } from '../config.js';
import { execute, pool, query } from '../db.js';

/**
 * Mode édition : modifier les cases d'une page et créer / modifier des mots.
 *
 * Les données restent dans les tables de l'application Symfony (page_order, word,
 * word_translation) : ce qui est fait ici s'y voit aussi.
 *
 * Une case est désignée par sa POSITION dans la page (0, 1, 2…), la même que dans
 * le tableau renvoyé par GET /api/profiles/:id/board?edit=1. Retirer un picto laisse
 * une case vide à sa place : les autres pictos ne bougent pas (repères visuels de l'enfant).
 */

const int = z.coerce.number().int().nonnegative();
const params = (req: FastifyRequest) => z.object({ id: int, pageId: int.optional(), index: int.optional(), wordId: int.optional(), sentenceId: int.optional() }).parse(req.params);

/** Au plus 200 cases par page : protège contre une position absurde. */
const MAX_CELLS = 200;
const LANG_NAMES = /^[a-z]{2}$/;

interface Row { id: number; type: string; hidden: number | null; size_cell?: string | null }

export async function editRoutes(app: FastifyInstance): Promise<void> {
  /** Tableau en vue « édition » : cases masquées et vides comprises. */
  app.get('/api/profiles/:id/board/edit', async (req) => {
    const { id } = params(req);
    await requireEditor(req, id);
    return buildBoard(id, { edit: true });
  });

  /** Langues et types de mots (couleurs) pour le formulaire d'un mot. */
  app.get('/api/profiles/:id/editor/meta', async (req) => {
    const { id } = params(req);
    await requireEditor(req, id);
    const langs = await query<{ id: number; name: string }>('SELECT id, name FROM lang ORDER BY id');
    const types = await query<{ id: number; name: string }>('SELECT id, name FROM word_configuration ORDER BY id');
    return { langs: langs.map((l) => l.name), types: types.map((t) => ({ id: t.id, name: t.name, c: CMAP[t.id] ?? 'misc' })) };
  });

  // -------------------------------------------------------------------------
  // Cases d'une page
  // -------------------------------------------------------------------------

  /** Met un mot, une phrase, un lien vers une page ou une case vide à la position donnée. */
  app.put('/api/profiles/:id/pages/:pageId/cells/:index', async (req) => {
    const { id, pageId, index } = params(req);
    await requireEditor(req, id);
    const body = z.object({ k: z.enum(['w', 's', 'p', 'e']), ref: int.optional() }).parse(req.body);
    if (index! >= MAX_CELLS) throw new HttpError(400, 'Position trop grande');
    await ownPage(id, pageId!);
    const cols = { word_id: null as number | null, sentence_id: null as number | null, page_picto_id: null as number | null };
    let type = 'empty';
    if (body.k !== 'e') {
      if (!body.ref) throw new HttpError(400, 'Élément manquant');
      if (body.k === 'w') { await usableWord(id, body.ref); type = 'word'; cols.word_id = body.ref; }
      if (body.k === 's') { await usableSentence(id, body.ref); type = 'sentence'; cols.sentence_id = body.ref; }
      if (body.k === 'p') {
        if (body.ref === pageId) throw new HttpError(400, 'Une page ne peut pas renvoyer vers elle-même');
        await ownPage(id, body.ref); type = 'page'; cols.page_picto_id = body.ref;
      }
    }
    const grid = await pageGrid(pageId!);
    await withPage(pageId!, async (rows, db) => {
      await padTo(db, pageId!, rows, index!);
      const before = layout(rows, grid);
      if (type !== 'empty' && before.cov.has(index!)) throw new HttpError(409, 'Cette case est recouverte par une grande case : réduisez-la ou déplacez-la d\'abord');
      rows[index!].type = type;
      // une case vidée redevient 1 × 1 ; remplacer le contenu d'une grande case garde sa taille
      if (type === 'empty') rows[index!].size_cell = null;
      keepSpans(before, layout(rows, grid), index!);
      await db.execute(
        'UPDATE page_order SET type = ?, word_id = ?, sentence_id = ?, page_picto_id = ?, user_categories_id = NULL, youtube_id = NULL, action_id = NULL, hidden = 0, size_cell = ? WHERE id = ?',
        [type, cols.word_id, cols.sentence_id, cols.page_picto_id, rows[index!].size_cell ?? null, rows[index!].id],
      );
    });
    return pageOf(id, pageId!);
  });

  /**
   * Masque / affiche une case (elle garde sa place), ou change sa taille : size [colonnes, lignes],
   * [1, 1] pour une case normale. Une grande case doit tenir dans la feuille et ne recouvrir que des cases vides.
   */
  app.patch('/api/profiles/:id/pages/:pageId/cells/:index', async (req) => {
    const { id, pageId, index } = params(req);
    await requireEditor(req, id);
    const dim = z.number().int().min(1).max(6);
    const b = z.object({ hidden: z.boolean().optional(), size: z.tuple([dim, dim]).optional() })
      .refine((x) => x.hidden !== undefined || x.size, 'Rien à changer').parse(req.body);
    await ownPage(id, pageId!);
    const grid = await pageGrid(pageId!);
    await withPage(pageId!, async (rows, db) => {
      const row = rows[index!];
      if (!row) throw new HttpError(404, 'Case introuvable');
      if (b.hidden !== undefined) await db.execute('UPDATE page_order SET hidden = ? WHERE id = ?', [b.hidden ? 1 : 0, row.id]);
      if (b.size) {
        const [w, h] = b.size, big = w * h > 1;
        if (big) {
          if (row.type === 'empty') throw new HttpError(400, 'Mettez d\'abord quelque chose dans la case');
          const per = grid.cols * grid.rows, pos = index! % per, r = Math.floor(pos / grid.cols), c = pos % grid.cols;
          if (c + w > grid.cols || r + h > grid.rows) throw new HttpError(400, `Pas assez de place : une case ${w} × ${h} dépasse le bord de la page à cet endroit. Déplacez-la plus à gauche ou plus haut.`);
          await padTo(db, pageId!, rows, index! + (h - 1) * grid.cols + w - 1);
        }
        const before = layout(rows, grid);
        row.size_cell = big ? `${w}x${h}` : null;
        const after = layout(rows, grid);
        if (big && !after.eff.has(index!)) throw new HttpError(409, `Les cases que la grande case recouvrirait (${w} × ${h}) doivent être vides : déplacez ou retirez d'abord ce qui s'y trouve.`);
        keepSpans(before, after, index!);
        await db.execute('UPDATE page_order SET size_cell = ? WHERE id = ?', [row.size_cell, row.id]);
      }
    });
    return pageOf(id, pageId!);
  });

  /** Échange deux cases (glisser-déposer). Une case au-delà de la fin est créée vide. */
  app.post('/api/profiles/:id/pages/:pageId/move', async (req) => {
    const { id, pageId } = params(req);
    await requireEditor(req, id);
    const { from, to } = z.object({ from: int, to: int }).parse(req.body);
    if (Math.max(from, to) >= MAX_CELLS) throw new HttpError(400, 'Position trop grande');
    await ownPage(id, pageId!);
    if (from !== to) {
      const grid = await pageGrid(pageId!);
      await withPage(pageId!, async (rows, db) => {
        await padTo(db, pageId!, rows, Math.max(from, to));
        const before = layout(rows, grid);
        // une grande case peut glisser sur ses propres cases recouvertes (ex. d'une case vers la droite)
        const own = rows[from].size_cell, others = (rows[from].size_cell = null, layout(rows, grid));
        rows[from].size_cell = own;
        if (others.cov.has(to) || before.cov.has(from)) throw new HttpError(409, 'Cette case est recouverte par une grande case');
        [rows[from], rows[to]] = [rows[to], rows[from]];
        const after = layout(rows, grid);
        const moved = [from, to].find((i) => parseSize(rows[i].size_cell) && !after.eff.has(i));
        if (moved !== undefined) throw new HttpError(409, 'Pas assez de place ici pour cette grande case : il faut des cases vides à droite et en dessous, sans dépasser le bord.');
        keepSpans(before, after, -1, new Map([[from, to], [to, from]]));
        await renumber(db, rows);
      });
    }
    return pageOf(id, pageId!);
  });

  // -------------------------------------------------------------------------
  // Recherche : mots, phrases, ARASAAC
  // -------------------------------------------------------------------------

  /** Mots utilisables : ceux des comptes du profil et ceux de la bibliothèque commune. */
  app.get('/api/profiles/:id/editor/words', async (req) => {
    const { id } = params(req);
    await requireEditor(req, id);
    const { q } = z.object({ q: z.string().trim().max(100).default('') }).parse(req.query);
    const like = `%${q}%`;
    const rows = await query<{ id: number; name: string; filename: string | null; type_id: number | null }>(
      `SELECT DISTINCT w.id, w.name, w.filename, w.type_id FROM word w
         LEFT JOIN word_translation t ON t.word_translation_id = w.id
        WHERE (w.user_id IS NULL OR w.user_id IN (SELECT user_id FROM profile_member WHERE profile_id = ?))
          AND (w.name LIKE ? OR t.name LIKE ?)
        ORDER BY (w.name = ?) DESC, (w.name LIKE ?) DESC, w.name
        LIMIT 60`,
      [id, like, like, q, `${q}%`],
    );
    const labels = await translations('word_translation', 'word_translation_id', 'name', rows.map((r) => r.id));
    return rows.map((r) => ({ k: 'w', id: r.id, ...withBase(labels.get(r.id), r.name), img: mediaUrl(r.filename), c: (r.type_id && CMAP[r.type_id]) || 'misc' }));
  });

  /** Phrases toutes faites du profil (et de ses comptes). */
  app.get('/api/profiles/:id/editor/sentences', async (req) => {
    const { id } = params(req);
    await requireEditor(req, id);
    const { q } = z.object({ q: z.string().trim().max(100).default('') }).parse(req.query);
    const like = `%${q}%`;
    const rows = await query<{ id: number; name: string; filename: string | null }>(
      `SELECT DISTINCT s.id, s.name, s.filename FROM sentences s
         LEFT JOIN sentences_translation t ON t.sentence_translation_id = s.id
        WHERE (s.profile_id = ? OR s.user_id IN (SELECT user_id FROM profile_member WHERE profile_id = ?))
          AND (s.name LIKE ? OR t.sentence LIKE ?)
        ORDER BY s.name LIMIT 60`,
      [id, id, like, like],
    );
    const labels = await translations('sentences_translation', 'sentence_translation_id', 'sentence', rows.map((r) => r.id));
    return rows.map((r) => ({ k: 's', id: r.id, ...withBase(labels.get(r.id), r.name), img: mediaUrl(r.filename) }));
  });

  /** Recherche dans ARASAAC (passe par le serveur : l'appareil n'a besoin que des vignettes). */
  app.get('/api/profiles/:id/editor/arasaac', async (req) => {
    const { id } = params(req);
    await requireEditor(req, id);
    const { q, lang } = z.object({ q: z.string().trim().min(1).max(100), lang: z.string().regex(LANG_NAMES).default('fr') }).parse(req.query);
    let res: Response;
    try {
      res = await fetch(`${config.arasaacApi}/pictograms/${lang}/search/${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(8000) });
    } catch {
      throw new HttpError(502, 'ARASAAC ne répond pas. Vérifiez la connexion internet.');
    }
    if (res.status === 404) return [];
    if (!res.ok) throw new HttpError(502, 'ARASAAC ne répond pas pour le moment.');
    const list = (await res.json()) as { _id: number; keywords?: { keyword?: string }[] }[];
    return list.slice(0, 48).map((p) => ({
      id: p._id,
      label: p.keywords?.[0]?.keyword ?? q,
      thumb: `${config.arasaacStatic}/pictograms/${p._id}/${p._id}_300.png`,
    }));
  });

  // -------------------------------------------------------------------------
  // Mots
  // -------------------------------------------------------------------------

  /** Un mot tel qu'il est enregistré (traductions sans repli sur le français). */
  app.get('/api/profiles/:id/editor/words/:wordId', async (req) => {
    const { id, wordId } = params(req);
    await requireEditor(req, id);
    const w = await usableWord(id, wordId!);
    const labels = await translations('word_translation', 'word_translation_id', 'name', [w.id]);
    return { id: w.id, name: w.name, typeId: w.type_id, img: mediaUrl(w.filename), arasaac: w.arasaac, labels: withBase(labels.get(w.id), w.name), editable: await ownsWord(id, w.user_id) }; // nom français : celui du mot s'il n'a pas de traduction française
  });

  const WordBody = z.object({
    /** libellés par langue ; le français est obligatoire */
    labels: z.record(z.string().regex(LANG_NAMES), z.string().trim().max(200)).refine((l) => !!l.fr, 'Le mot en français est obligatoire'),
    typeId: int.nullable(),
    /** nouvelle image : data URL (PNG, JPEG ou WebP) */
    image: z.string().max(7_000_000).optional(),
    /** ou un pictogramme ARASAAC, téléchargé par le serveur */
    arasaacId: int.optional(),
    /** ou l'image d'un autre mot (copie d'un mot de la bibliothèque commune : sa photo est gardée) */
    imageFrom: int.optional(),
  });

  app.post('/api/profiles/:id/editor/words', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const { id } = params(req);
    const { auth } = await requireEditor(req, id);
    const body = WordBody.parse(req.body);
    await checkType(body.typeId);
    const owner = await ownerOf(id, auth);
    const image = await takeImage(body);
    const { insertId } = await execute(
      'INSERT INTO word (name, filename, display_order, user_id, arasaac, type_id) VALUES (?, NULL, 0, ?, ?, ?)',
      [body.labels.fr, owner, body.arasaacId ?? null, body.typeId],
    );
    if (image) await execute('UPDATE word SET filename = ? WHERE id = ?', [await saveImage(insertId, body.labels.fr, image), insertId]);
    else if (body.imageFrom) { // même fichier que le mot copié (pas de doublon sur le disque)
      const src = await usableWord(id, body.imageFrom);
      await execute('UPDATE word SET filename = ?, arasaac = ? WHERE id = ?', [src.filename, src.arasaac, insertId]);
    }
    await saveTranslations('word', insertId, body.labels);
    return { id: insertId };
  });

  app.put('/api/profiles/:id/editor/words/:wordId', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const { id, wordId } = params(req);
    await requireEditor(req, id);
    const w = await usableWord(id, wordId!);
    if (!(await ownsWord(id, w.user_id))) {
      throw new HttpError(403, 'Ce mot vient de la bibliothèque commune : créez plutôt un nouveau mot.');
    }
    const body = WordBody.parse(req.body);
    await checkType(body.typeId);
    const image = await takeImage(body);
    await execute('UPDATE word SET name = ?, type_id = ? WHERE id = ?', [body.labels.fr, body.typeId, w.id]);
    if (image) {
      await execute('UPDATE word SET filename = ?, arasaac = ? WHERE id = ?', [await saveImage(w.id, body.labels.fr, image), body.arasaacId ?? null, w.id]);
    }
    await saveTranslations('word', w.id, body.labels);
    return { id: w.id };
  });

  // -------------------------------------------------------------------------
  // Phrases toutes faites
  // -------------------------------------------------------------------------
  const TextBody = z.object({
    labels: z.record(z.string().regex(LANG_NAMES), z.string().trim().max(300)).refine((l) => !!l.fr, 'Le texte en français est obligatoire'),
    image: z.string().max(7_000_000).optional(),
    arasaacId: int.optional(),
  });

  app.get('/api/profiles/:id/editor/sentences/:sentenceId', async (req) => {
    const { id, sentenceId } = params(req);
    await requireEditor(req, id);
    await usableSentence(id, sentenceId!);
    const r = await query<{ id: number; name: string; filename: string | null }>('SELECT id, name, filename FROM sentences WHERE id = ?', [sentenceId]);
    const labels = await translations('sentences_translation', 'sentence_translation_id', 'sentence', [r[0].id]);
    return { id: r[0].id, img: mediaUrl(r[0].filename), labels: withBase(labels.get(r[0].id), r[0].name), editable: true };
  });

  app.post('/api/profiles/:id/editor/sentences', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const { id } = params(req);
    const { auth } = await requireEditor(req, id);
    const body = TextBody.parse(req.body);
    const image = await takeImage(body);
    const { insertId } = await execute(
      'INSERT INTO sentences (name, description, filename, display_order, user_id, profile_id) VALUES (?, NULL, NULL, 0, ?, ?)',
      [body.labels.fr, await ownerOf(id, auth), id],
    );
    if (image) await execute('UPDATE sentences SET filename = ? WHERE id = ?', [await saveImage(insertId, body.labels.fr, image), insertId]);
    await saveTranslations('sentence', insertId, body.labels);
    return { id: insertId };
  });

  app.put('/api/profiles/:id/editor/sentences/:sentenceId', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const { id, sentenceId } = params(req);
    await requireEditor(req, id);
    await usableSentence(id, sentenceId!);
    const body = TextBody.parse(req.body);
    const image = await takeImage(body);
    await execute('UPDATE sentences SET name = ? WHERE id = ?', [body.labels.fr, sentenceId]);
    if (image) await execute('UPDATE sentences SET filename = ? WHERE id = ?', [await saveImage(sentenceId!, body.labels.fr, image), sentenceId]);
    await saveTranslations('sentence', sentenceId!, body.labels);
    return { id: sentenceId };
  });

  // -------------------------------------------------------------------------
  // Pages : créer, régler (nom, image, colonnes × lignes, barre), ordre, supprimer
  // -------------------------------------------------------------------------
  const PageBody = z.object({
    labels: z.record(z.string().regex(LANG_NAMES), z.string().trim().max(200)).refine((l) => !!l.fr, 'Le nom de la page est obligatoire'),
    cols: z.number().int().min(1).max(12),
    rows: z.number().int().min(1).max(12),
    nav: z.boolean(),
    image: z.string().max(7_000_000).optional(),
    arasaacId: int.optional(),
  });

  app.post('/api/profiles/:id/pages', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const { id } = params(req);
    const { auth } = await requireEditor(req, id);
    const body = PageBody.parse(req.body);
    const owner = await ownerOf(id, auth);
    if (owner === null) throw new HttpError(400, 'Aucun compte propriétaire pour ce profil');
    const image = await takeImage(body);
    const max = await query<{ m: number | null }>('SELECT MAX(display_order) AS m FROM page WHERE profile_id = ?', [id]);
    const { insertId } = await execute(
      `INSERT INTO page (user_id, profile_id, title, nb_col, nb_row, auto_speak, display_order, visible, add_has_word)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, 0)`,
      [owner, id, body.labels.fr, body.cols, body.rows, Number(max[0]?.m ?? -1) + 1, body.nav ? 1 : 0],
    );
    if (image) await execute('UPDATE page SET filename = ? WHERE id = ?', [await saveImage(insertId, body.labels.fr, image), insertId]);
    await saveTranslations('page', insertId, body.labels);
    return { id: insertId };
  });

  app.put('/api/profiles/:id/pages/:pageId', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const { id, pageId } = params(req);
    await requireEditor(req, id);
    await ownPage(id, pageId!);
    const body = PageBody.parse(req.body);
    const image = await takeImage(body);
    await execute('UPDATE page SET title = ?, nb_col = ?, nb_row = ?, visible = ? WHERE id = ?', [body.labels.fr, body.cols, body.rows, body.nav ? 1 : 0, pageId]);
    if (image) await execute('UPDATE page SET filename = ? WHERE id = ?', [await saveImage(pageId!, body.labels.fr, image), pageId]);
    await saveTranslations('page', pageId!, body.labels);
    return { id: pageId };
  });

  /** Ordre des pages (barre des pages) : la liste complète des pages du profil. */
  app.put('/api/profiles/:id/page-order', async (req) => {
    const { id } = params(req);
    await requireEditor(req, id);
    const { ids } = z.object({ ids: z.array(int).max(500) }).parse(req.body);
    const pages = await query<{ id: number }>('SELECT id FROM page WHERE profile_id = ?', [id]);
    const all = new Set(pages.map((p) => p.id));
    if (ids.length !== all.size || new Set(ids).size !== ids.length || ids.some((x) => !all.has(x))) {
      throw new HttpError(400, 'La liste doit contenir chaque page du profil une fois');
    }
    for (const [i, pid] of ids.entries()) await execute('UPDATE page SET display_order = ? WHERE id = ?', [i, pid]);
    return { ok: true };
  });

  /** Supprime une page : ses cases, ses traductions ; les liens vers elle deviennent des cases vides. */
  app.delete('/api/profiles/:id/pages/:pageId', async (req) => {
    const { id, pageId } = params(req);
    await requireEditor(req, id);
    await ownPage(id, pageId!);
    const n = await query<{ n: number }>('SELECT COUNT(*) AS n FROM page WHERE profile_id = ?', [id]);
    if (Number(n[0].n) <= 1) throw new HttpError(400, 'Impossible de supprimer la dernière page du profil');
    const db = await pool.getConnection();
    try {
      await db.beginTransaction();
      await db.execute("UPDATE page_order SET type = 'empty', page_picto_id = NULL WHERE page_picto_id = ?", [pageId!]);
      await db.execute('DELETE FROM page_order WHERE page_id = ?', [pageId!]);
      await db.execute('DELETE FROM page_translation WHERE page_id = ?', [pageId!]);
      await db.execute('DELETE FROM page WHERE id = ?', [pageId!]);
      await db.commit();
    } catch (e) {
      await db.rollback();
      throw e;
    } finally {
      db.release();
    }
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------
// Aides
// ---------------------------------------------------------------------------

async function ownPage(profileId: number, pageId: number): Promise<void> {
  const r = await query<{ id: number }>('SELECT id FROM page WHERE id = ? AND profile_id = ?', [pageId, profileId]);
  if (!r[0]) throw new HttpError(404, 'Page introuvable dans ce profil');
}

async function pageOf(profileId: number, pageId: number) {
  const b = await buildBoard(profileId, { edit: true });
  return b.pages.find((p) => p.id === pageId);
}

/** Colonnes et lignes d'une feuille de la page (mêmes valeurs par défaut que le tableau). */
async function pageGrid(pageId: number): Promise<{ cols: number; rows: number }> {
  const r = await query<{ nb_col: number | null; nb_row: number | null }>('SELECT nb_col, nb_row FROM page WHERE id = ?', [pageId]);
  return { cols: r[0]?.nb_col || 5, rows: r[0]?.nb_row || 4 };
}
const layout = (rows: Row[], g: { cols: number; rows: number }) =>
  spanLayout(rows.length, g.cols, g.rows, (i) => parseSize(rows[i].size_cell), (i) => rows[i].type !== 'empty');
/**
 * Une modification ne doit pas réduire en silence une grande case existante (sauf celle qu'on
 * modifie, `self`). `moved` : nouvelle place des cases échangées.
 */
function keepSpans(before: ReturnType<typeof layout>, after: ReturnType<typeof layout>, self: number, moved = new Map<number, number>()): void {
  for (const [i, sz] of before.eff) {
    if (i === self) continue;
    const j = moved.get(i) ?? i, now = after.eff.get(j);
    if (!now || now[0] !== sz[0] || now[1] !== sz[1]) throw new HttpError(409, 'Une grande case occupe cet endroit : réduisez-la ou déplacez-la d\'abord');
  }
}

/** Exécute fn dans une transaction, sur les cases de la page dans l'ordre affiché (verrouillées). */
async function withPage(pageId: number, fn: (rows: Row[], db: PoolConnection) => Promise<void>): Promise<void> {
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    const [res] = await db.query('SELECT id, type, hidden, size_cell FROM page_order WHERE page_id = ? ORDER BY order_display, id FOR UPDATE', [pageId!]);
    await fn(res as Row[], db);
    await db.commit();
  } catch (e) {
    await db.rollback();
    throw e;
  } finally {
    db.release();
  }
}

/** Ajoute des cases vides jusqu'à la position voulue, puis renumérote. */
async function padTo(db: PoolConnection, pageId: number, rows: Row[], index: number): Promise<void> {
  while (rows.length <= index) {
    const [r] = await db.execute("INSERT INTO page_order (page_id, type, target_id, order_display, hidden) VALUES (?, 'empty', 0, ?, 0)", [pageId, rows.length]);
    rows.push({ id: (r as { insertId: number }).insertId, type: 'empty', hidden: 0, size_cell: null });
  }
  await renumber(db, rows);
}

/** order_display = position : 0, 1, 2… (les anciens numéros peuvent avoir des trous ou des doublons). */
async function renumber(db: PoolConnection, rows: Row[]): Promise<void> {
  if (!rows.length) return;
  const ids = rows.map((r) => r.id);
  await db.query(
    `UPDATE page_order SET order_display = CASE id ${ids.map(() => 'WHEN ? THEN ?').join(' ')} END WHERE id IN (?)`,
    [...ids.flatMap((rid, i) => [rid, i]), ids],
  );
}

type WordRow = { id: number; name: string; filename: string | null; type_id: number | null; user_id: number | null; arasaac: number | null };

/** Un mot est utilisable s'il est de la bibliothèque commune, d'un compte du profil, ou déjà sur une de ses pages. */
async function usableWord(profileId: number, wordId: number): Promise<WordRow> {
  const r = await query<WordRow>(
    `SELECT w.id, w.name, w.filename, w.type_id, w.user_id, w.arasaac FROM word w
      WHERE w.id = ? AND (w.user_id IS NULL
         OR w.user_id IN (SELECT user_id FROM profile_member WHERE profile_id = ?)
         OR EXISTS (SELECT 1 FROM page_order o JOIN page p ON p.id = o.page_id WHERE o.word_id = w.id AND p.profile_id = ?))`,
    [wordId, profileId, profileId],
  );
  if (!r[0]) throw new HttpError(404, 'Mot introuvable');
  return r[0];
}

/** Seuls les mots des comptes du profil se modifient (pas ceux de la bibliothèque commune). */
async function ownsWord(profileId: number, userId: number | null): Promise<boolean> {
  if (userId === null) return false;
  const r = await query<{ n: number }>('SELECT COUNT(*) AS n FROM profile_member WHERE profile_id = ? AND user_id = ?', [profileId, userId]);
  return Number(r[0]?.n) > 0;
}

async function usableSentence(profileId: number, sentenceId: number): Promise<void> {
  const r = await query<{ id: number }>(
    `SELECT id FROM sentences WHERE id = ? AND (profile_id = ? OR user_id IN (SELECT user_id FROM profile_member WHERE profile_id = ?))`,
    [sentenceId, profileId, profileId],
  );
  if (!r[0]) throw new HttpError(404, 'Phrase introuvable');
}

async function checkType(typeId: number | null): Promise<void> {
  if (typeId === null) return;
  const r = await query<{ id: number }>('SELECT id FROM word_configuration WHERE id = ?', [typeId]);
  if (!r[0]) throw new HttpError(400, 'Type de mot inconnu');
}

async function translations(table: string, ref: string, col: string, ids: number[]): Promise<Map<number, Record<string, string>>> {
  const m = new Map<number, Record<string, string>>();
  if (!ids.length) return m;
  const rows = await query<{ ref: number; lang: string; name: string }>(
    `SELECT t.${ref} AS ref, l.name AS lang, t.${col} AS name FROM ${table} t JOIN lang l ON l.id = t.lang_id WHERE t.${ref} IN (?) ORDER BY t.id`,
    [ids],
  );
  for (const r of rows) {
    const name = (r.name ?? '').trim();
    if (!name) continue;
    const o = m.get(r.ref) ?? {};
    o[r.lang] = name;
    m.set(r.ref, o);
  }
  return m;
}

const withBase = (labels: Record<string, string> | undefined, base: string) => ({ ...labels, fr: labels?.fr ?? base });

/** Tables de traductions : [table, colonne de l'élément, colonne du texte] */
const TR = {
  word: ['word_translation', 'word_translation_id', 'name'],
  sentence: ['sentences_translation', 'sentence_translation_id', 'sentence'],
  page: ['page_translation', 'page_id', 'name'],
} as const;

/** Remplace les traductions ; une langue laissée vide retombe sur le français. */
export async function saveTranslations(kind: keyof typeof TR, id: number, labels: Record<string, string>): Promise<void> {
  const [table, ref, col] = TR[kind];
  const langs = await query<{ id: number; name: string }>('SELECT id, name FROM lang');
  for (const l of langs) {
    if (!(l.name in labels)) continue;
    await execute(`DELETE FROM ${table} WHERE ${ref} = ? AND lang_id = ?`, [id, l.id]);
    const v = labels[l.name].trim();
    if (v) await execute(`INSERT INTO ${table} (${ref}, lang_id, ${col}) VALUES (?, ?, ?)`, [id, l.id, v]);
  }
}

/** Propriétaire des nouveaux éléments : le compte historique du profil (celui qui possède ses pages dans Symfony), sinon l'adulte. */
async function ownerOf(profileId: number, auth: { user: { id: number } | null }): Promise<number | null> {
  const dev = await query<{ user_id: number }>("SELECT user_id FROM profile_member WHERE profile_id = ? AND role = 'device' LIMIT 1", [profileId]);
  return dev[0]?.user_id ?? auth.user?.id ?? null;
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

type Img = { bytes: Buffer; ext: 'png' | 'jpg' | 'webp' };

/** Vérifie le format réel (octets de début), pas seulement ce que dit le client. */
function sniff(bytes: Buffer): Img['ext'] | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}

async function takeImage(body: { image?: string; arasaacId?: number }): Promise<Img | null> {
  let bytes: Buffer | null = null;
  if (body.image) {
    const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(body.image);
    if (!m) throw new HttpError(400, 'Image illisible');
    bytes = Buffer.from(m[2], 'base64');
  } else if (body.arasaacId) {
    try {
      const r = await fetch(`${config.arasaacStatic}/pictograms/${body.arasaacId}/${body.arasaacId}_500.png`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(String(r.status));
      bytes = Buffer.from(await r.arrayBuffer());
    } catch {
      throw new HttpError(502, 'Impossible de récupérer ce pictogramme ARASAAC.');
    }
  }
  if (!bytes) return null;
  if (bytes.length > 5 * 1024 * 1024) throw new HttpError(413, 'Image trop lourde (5 Mo maximum)');
  const ext = sniff(bytes);
  if (!ext) throw new HttpError(400, 'Format d\'image non pris en charge (PNG, JPEG ou WebP)');
  return { bytes, ext };
}

/**
 * Nom de fichier « id-nom-aléa.ext », comme Symfony (id-nom.png) plus un suffixe
 * aléatoire : une image remplacée change d'adresse, le cache des appareils suit.
 */
async function saveImage(itemId: number, name: string, img: Img): Promise<string> {
  const slug = name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'mot';
  const file = `${itemId}-${slug}-${randomBytes(3).toString('hex')}.${img.ext}`;
  await mkdir(config.uploadDir, { recursive: true });
  await writeFile(path.join(config.uploadDir, file), img.bytes);
  return file;
}
