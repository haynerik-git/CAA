/**
 * Images des pictos et des pages : GET /media/<nom du fichier>, cherché dans IMAGES_DIRS.
 *
 * Tolérant, parce que la base de Symfony et les fichiers ne s'accordent pas toujours :
 * - majuscules différentes (« Pelle.png » / « pelle.png ») ;
 * - accents écrits de deux façons (« élève » en une ou deux lettres Unicode) ;
 * - autre extension (« ouvrir.jpg » enregistré, « ouvrir.png » sur le disque).
 * Le contenu d'une adresse ne change pas : gardé 30 jours par le navigateur.
 */
import { createReadStream, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { config } from './config.js';

const IMG_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.svg', '.bmp'];
const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.bmp': 'image/bmp',
};

/** Clé de comparaison : accents en forme unique, minuscules. */
const key = (s: string) => s.normalize('NFC').toLowerCase();
const stem = (s: string) => s.replace(/\.[a-z0-9]+$/i, '');

/** Index des fichiers de chaque dossier (relu au plus toutes les 2 minutes : de nouvelles images arrivent). */
let index: { at: number; exact: Map<string, string>; byStem: Map<string, string> } | null = null;
function getIndex() {
  if (index && Date.now() - index.at < 120_000) return index;
  const exact = new Map<string, string>(), byStem = new Map<string, string>();
  for (const dir of config.imagesDirs) {
    let names: string[] = [];
    try { names = readdirSync(dir); } catch { continue; }
    for (const n of names) {
      const ext = path.extname(n).toLowerCase();
      if (!IMG_EXT.includes(ext)) continue;
      const full = path.join(dir, n);
      if (!exact.has(key(n))) exact.set(key(n), full);
      if (!byStem.has(key(stem(n)))) byStem.set(key(stem(n)), full);
    }
  }
  index = { at: Date.now(), exact, byStem };
  return index;
}

/** Chemin du fichier pour un nom d'image, ou null. */
export function findImage(name: string): { file: string; exact: boolean } | null {
  const base = path.basename(name); // jamais de dossier : pas de ../
  if (!base || base.startsWith('.')) return null;
  for (const dir of config.imagesDirs) {
    const p = path.join(dir, base);
    try { if (statSync(p).isFile()) return { file: p, exact: true }; } catch { /* suivant */ }
  }
  const idx = getIndex();
  const f = idx.exact.get(key(base)) ?? (IMG_EXT.includes(path.extname(base).toLowerCase()) || !path.extname(base) ? idx.byStem.get(key(stem(base))) : undefined);
  return f ? { file: f, exact: false } : null;
}

export async function mediaRoutes(app: FastifyInstance): Promise<void> {
  app.get('/media/*', async (req, reply) => {
    const name = (req.params as { '*': string })['*'];
    const found = findImage(name);
    if (!found) return reply.status(404).type('text/plain').send('Image introuvable');
    const ext = path.extname(found.file).toLowerCase();
    return reply
      .type(MIME[ext] ?? 'application/octet-stream')
      .header('cache-control', 'public, max-age=2592000, immutable')
      .send(createReadStream(found.file));
  });
}
