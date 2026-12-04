/**
 * Vérifie les images des mots, phrases et pages : lesquelles le serveur ne trouve pas.
 *
 *   npm run images            (depuis v2/server, sur le serveur)
 *
 * Le serveur sert les images par /media/<nom du fichier>, en les cherchant dans IMAGES_DIRS
 * (.env). Pour chaque image introuvable, l'outil cherche un fichier qui pourrait convenir
 * ailleurs dans le projet (autre dossier, autre majuscule, autre extension) et le signale.
 * Il ne modifie rien.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { pool, query } from '../db.js';
import { findImage } from '../media.js';

type Row = { kind: string; id: number; name: string | null; filename: string };

const rows = await query<Row>(`
  SELECT 'mot' AS kind, id, name, filename FROM word WHERE filename IS NOT NULL AND filename <> ''
  UNION ALL SELECT 'phrase', id, name, filename FROM sentences WHERE filename IS NOT NULL AND filename <> ''
  UNION ALL SELECT 'page', id, title, filename FROM page WHERE filename IS NOT NULL AND filename <> ''`);

const found = (f: string) => config.imagesDirs.some((d) => existsSync(path.join(d, f)));

// Index de tous les fichiers du projet Symfony (hors code et dépendances), pour proposer une piste.
const projectRoot = fileURLToPath(new URL('../../../../', import.meta.url)); // racine du projet Symfony
const skip = new Set(['node_modules', 'vendor', '.git', 'var', 'v2', 'cache']);
const index = new Map<string, string[]>();
function walk(dir: string, depth = 0): void {
  if (depth > 6) return;
  let items: string[] = [];
  try { items = readdirSync(dir); } catch { return; }
  for (const it of items) {
    if (skip.has(it)) continue;
    const p = path.join(dir, it);
    let st; try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) walk(p, depth + 1);
    else if (/\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(it)) {
      const k = it.toLowerCase().replace(/\.[a-z0-9]+$/, '');
      index.set(k, [...(index.get(k) ?? []), p]);
    }
  }
}
walk(projectRoot);

const missing: (Row & { hint: string })[] = [];
let ok = 0, fixed = 0;
for (const r of rows) {
  if (found(r.filename)) { ok++; continue; }
  // trouvée quand même par le serveur (majuscules, accents, autre extension) : rien à faire
  if (findImage(r.filename)) { fixed++; continue; }
  let hint = '';
  if (/^https?:/i.test(r.filename)) hint = 'le nom est une adresse web, pas un fichier';
  else if (r.filename.includes('/') || r.filename.includes('\\')) hint = 'le nom contient un dossier';
  const base = path.basename(r.filename).toLowerCase().replace(/\.[a-z0-9]+$/, '');
  const near = index.get(base);
  if (near?.length) hint += (hint ? ' ; ' : '') + 'fichier proche trouvé : ' + near.slice(0, 2).map((p) => path.relative(projectRoot, p)).join(', ');
  missing.push({ ...r, hint });
}

console.log(`Dossiers d'images (IMAGES_DIRS) : ${config.imagesDirs.map((d) => `${d}${existsSync(d) ? '' : ' (INTROUVABLE)'}`).join(' ; ')}`);
console.log(`Images trouvées : ${ok} / ${rows.length}, plus ${fixed} trouvées malgré une différence de majuscules, d'accents ou d'extension. Manquantes : ${missing.length}.`);
const byHint = new Map<string, number>();
for (const m of missing) { const k = m.hint.startsWith('fichier proche') ? 'fichier proche ailleurs' : m.hint || 'aucun fichier ressemblant'; byHint.set(k, (byHint.get(k) ?? 0) + 1); }
for (const [k, n] of byHint) console.log(`  - ${k} : ${n}`);
console.log('');
for (const m of missing.slice(0, 80)) console.log(`${m.kind} ${m.id} « ${m.name ?? ''} » : ${m.filename}${m.hint ? `  → ${m.hint}` : ''}`);
if (missing.length > 80) console.log(`… et ${missing.length - 80} autres.`);
await pool.end();
