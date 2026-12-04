/**
 * Liste des mots utilisés dans les pages des profils, pour préparer leurs signes (avatar 3D).
 *
 *   npm run -s words > mots.csv        (depuis v2/server, sur le serveur)
 *
 * Une ligne par mot : id ; type ; puis le mot dans chaque langue de la base (fr ; es ; ca…).
 * Seulement les mots placés dans une page : pas les mots de la bibliothèque jamais utilisés.
 */
import { pool, query } from '../db.js';

const langs = await query<{ id: number; name: string }>('SELECT id, name FROM lang ORDER BY id');
const words = await query<{ id: number; name: string; type: string | null }>(`
  SELECT DISTINCT w.id, w.name, wc.name AS type
  FROM page_order po JOIN word w ON w.id = po.word_id
  LEFT JOIN word_configuration wc ON wc.id = w.type_id
  ORDER BY w.id`);
const tr = await query<{ ref: number; lang_id: number; name: string }>(
  'SELECT word_translation_id AS ref, lang_id, name FROM word_translation ORDER BY id');
const labels = new Map<number, Map<number, string>>();
for (const t of tr) { if (!labels.has(t.ref)) labels.set(t.ref, new Map()); labels.get(t.ref)!.set(t.lang_id, t.name); }

const cell = (s: string | null | undefined) => `"${String(s ?? '').replace(/"/g, '""').trim()}"`;
console.log(['id', 'type', ...langs.map((l) => l.name)].join(';'));
for (const w of words) {
  const l = labels.get(w.id);
  console.log([w.id, cell(w.type), ...langs.map((g) => cell(l?.get(g.id) ?? (g.name === 'fr' ? w.name : '')))].join(';'));
}
await pool.end();
