import { query } from './db.js';

/**
 * Construit le « tableau » d'un profil : ses pages, leurs cases (pictos, liens
 * vers d'autres pages, phrases toutes faites) et les libellés dans toutes les
 * langues disponibles. Même forme que le prototype (v2/prototype/data.json),
 * sauf `img` qui est une URL servie par /media/.
 */

/** Couleur Fitzgerald (catégorie) d'après word_configuration */
export const CMAP: Record<number, string> = {
  1: 'verb', 10: 'verb', 11: 'verb', 22: 'verb',
  2: 'noun', 16: 'noun', 21: 'noun',
  3: 'soc',
  4: 'adj', 8: 'adj', 9: 'adj',
  5: 'pron',
  6: 'misc', 12: 'misc', 13: 'misc',
  7: 'red',
};
const PRON = new Set(['je', 'tu', 'il', 'elle', 'on', 'nous', 'vous', 'ils', 'elles', 'moi', 'toi']);

/** Rôle grammatical, utilisé par le moteur de phrase (conjugaison…) */
function grammarRole(fr: string, typeId: number | null): 'pron' | 'verb' | 'adj' | 'noun' {
  const l = fr.toLowerCase().trim();
  if (PRON.has(l)) return 'pron';
  const c = typeId ? CMAP[typeId] : undefined;
  if (c === 'verb' && /(er|ir|re|oir)$/.test(l) && l.split(/\s+/).length <= 3) return 'verb';
  if (c === 'adj') return 'adj';
  return 'noun';
}

/** page_order.size_cell : « 2x2 » → [2, 2] ; vide ou 1 × 1 → null. */
export function parseSize(v: string | null | undefined): [number, number] | null {
  const m = /^\s*(\d)\s*[x×*]\s*(\d)\s*$/i.exec(v ?? '');
  if (!m) return null;
  const w = Number(m[1]), h = Number(m[2]);
  return w >= 1 && h >= 1 && w * h > 1 ? [w, h] : null;
}

/**
 * Grandes cases d'une page. Une case de taille w × h, à la position i, occupe à partir de sa
 * place (coin en haut à gauche) w colonnes et h lignes de la même feuille (nb_col × nb_row).
 * Les cases qu'elle recouvre doivent être vides ; sinon, ou si elle dépasse le bord de la
 * feuille, elle reste en 1 × 1. Même règle dans l'application (index.html, spanLayout).
 *   size(i) : taille demandée ; filled(i) : la case i a un contenu.
 */
export function spanLayout(n: number, cols: number, rows: number, size: (i: number) => [number, number] | null, filled: (i: number) => boolean) {
  const per = cols * rows, cov = new Set<number>(), eff = new Map<number, [number, number]>();
  for (let i = 0; i < n; i++) {
    if (cov.has(i)) continue;
    const sz = size(i);
    if (!sz) continue;
    const [w, h] = sz, pos = i % per, r = Math.floor(pos / cols), c = pos % cols;
    if (c + w > cols || r + h > rows) continue;
    const list: number[] = [];
    for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) if (dx || dy) list.push(i + dy * cols + dx);
    if (list.some((j) => cov.has(j) || (j < n && filled(j)))) continue;
    eff.set(i, sz);
    for (const j of list) cov.add(j);
  }
  return { eff, cov };
}

export const mediaUrl = (filename: string | null) => (filename ? `/media/${encodeURIComponent(filename)}` : null);

type Labels = Record<string, string>;

export interface BoardCell {
  /** w : mot, p : lien vers une page, s : phrase ; en mode édition aussi e : case vide, x : case d'un type non géré */
  k: 'w' | 'p' | 's' | 'e' | 'x';
  id?: number; to?: number; img?: string | null; c?: string; r?: string;
  /** type de mot (word_configuration) */
  t?: number | null;
  /** case masquée (mode édition seulement) */
  h?: 1;
  /** grande case : [colonnes, lignes] qu'elle occupe (absent = 1 × 1) */
  sz?: [number, number];
  [lang: string]: unknown;
}
export interface BoardPage {
  id: number; img: string | null; cols: number; rows: number; nav: boolean;
  cells: (BoardCell | null)[];
  [lang: string]: unknown;
}

/**
 * `edit` : vue du mode édition. Chaque ligne de page_order donne une case, à la même
 * position (cases masquées et vides comprises) : l'index d'une case est sa place réelle.
 * Hors édition, les cases masquées ou vides valent null (même alignement).
 */
export async function buildBoard(profileId: number, opts: { edit?: boolean } = {}): Promise<{ langs: string[]; pages: BoardPage[] }> {
  const edit = !!opts.edit;
  const langs = await query<{ id: number; name: string }>('SELECT id, name FROM lang ORDER BY id');
  const langName = new Map(langs.map((l) => [l.id, l.name]));

  const pages = await query<{ id: number; title: string; nb_col: number | null; nb_row: number | null; visible: number | null; display_order: number | null; filename: string | null }>(
    'SELECT id, title, nb_col, nb_row, visible, display_order, filename FROM page WHERE profile_id = ? ORDER BY display_order, id',
    [profileId],
  );
  if (!pages.length) return { langs: langs.map((l) => l.name), pages: [] };
  const pageIds = pages.map((p) => p.id);

  const cells = await query<{
    page_id: number; type: string; hidden: number | null; page_picto_id: number | null; size_cell: string | null;
    word_id: number | null; w_name: string | null; w_file: string | null; w_type: number | null;
    sentence_id: number | null; s_name: string | null; s_file: string | null;
  }>(
    `SELECT o.page_id, o.type, o.hidden, o.page_picto_id, o.size_cell,
            w.id AS word_id, w.name AS w_name, w.filename AS w_file, w.type_id AS w_type,
            s.id AS sentence_id, s.name AS s_name, s.filename AS s_file
       FROM page_order o
       LEFT JOIN word w ON w.id = o.word_id
       LEFT JOIN sentences s ON s.id = o.sentence_id
      WHERE o.page_id IN (?)
      ORDER BY o.page_id, o.order_display, o.id`,
    [pageIds],
  );

  // Traductions (la plus récente par langue gagne, comme dans l'export du prototype)
  const tr = async (sql: string, ids: number[]) => {
    const m = new Map<number, Labels>();
    if (!ids.length) return m;
    const rows = await query<{ ref: number; lang_id: number; name: string }>(sql, [ids]);
    for (const r of rows) {
      const name = (r.name ?? '').trim();
      if (!name) continue;
      const l = langName.get(r.lang_id);
      if (!l) continue;
      const o = m.get(r.ref) ?? {};
      o[l] = name;
      m.set(r.ref, o);
    }
    return m;
  };
  const wordIds = [...new Set(cells.map((c) => c.word_id).filter((x): x is number => !!x))];
  const sentIds = [...new Set(cells.map((c) => c.sentence_id).filter((x): x is number => !!x))];
  const wordTr = await tr('SELECT word_translation_id AS ref, lang_id, name FROM word_translation WHERE word_translation_id IN (?) ORDER BY id', wordIds);
  const sentTr = await tr('SELECT sentence_translation_id AS ref, lang_id, sentence AS name FROM sentences_translation WHERE sentence_translation_id IN (?) ORDER BY id', sentIds);
  const pageTr = await tr('SELECT page_id AS ref, lang_id, name FROM page_translation WHERE page_id IN (?) ORDER BY id', pageIds);

  /** Complète chaque langue manquante avec le français, puis le nom de base. */
  const withFallback = (labels: Labels | undefined, base: string): Labels => {
    const fr = labels?.fr ?? base;
    const out: Labels = { fr };
    for (const l of langs) out[l.name] = labels?.[l.name] ?? fr;
    return out;
  };

  const byPage = new Map<number, (BoardCell | null)[]>();
  for (const c of cells) {
    const list = byPage.get(c.page_id) ?? [];
    byPage.set(c.page_id, list);
    let cell: BoardCell | null = null;
    if (c.type === 'word' && c.word_id) {
      const lab = withFallback(wordTr.get(c.word_id), c.w_name ?? '');
      cell = { k: 'w', id: c.word_id, ...lab, img: mediaUrl(c.w_file), c: (c.w_type && CMAP[c.w_type]) || 'misc', r: grammarRole(lab.fr, c.w_type), t: c.w_type };
    } else if (c.type === 'page' && c.page_picto_id && pageIds.includes(c.page_picto_id)) {
      cell = { k: 'p', to: c.page_picto_id };
    } else if (c.type === 'sentence' && c.sentence_id) {
      cell = { k: 's', id: c.sentence_id, ...withFallback(sentTr.get(c.sentence_id), c.s_name ?? ''), img: mediaUrl(c.s_file) };
    }
    const sz = parseSize(c.size_cell);
    if (cell && sz) cell.sz = sz;
    if (!edit) { list.push(c.hidden === 1 ? null : cell); continue; }
    if (!cell) cell = { k: c.type === 'empty' || c.type === 'word' || c.type === 'sentence' || c.type === 'page' ? 'e' : 'x' };
    if (c.hidden === 1 && cell.k !== 'e') cell.h = 1;
    list.push(cell);
  }

  return {
    langs: langs.map((l) => l.name),
    pages: pages.map((p) => {
      const list = byPage.get(p.id) ?? [];
      if (!edit) while (list.length && list[list.length - 1] === null) list.pop();
      return {
        id: p.id,
        ...withFallback(pageTr.get(p.id), p.title),
        img: mediaUrl(p.filename),
        cols: p.nb_col || 5,
        rows: p.nb_row || 4,
        nav: p.visible === 1,
        cells: list,
      };
    }),
  };
}
