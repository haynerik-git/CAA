/**
 * Lecture du fichier des signes (signes.csv) : une ligne par étape d'un geste.
 *
 *   mot;etape;main;forme;lieu;paume;doigts;mouvement;repetitions;duree;visage;note
 *
 * Toutes les valeurs sont des mots simples en français (accents et majuscules facultatifs).
 * Les listes de mots reconnus sont dans VOCAB ; un mot inconnu est signalé dans `problems`
 * (visible dans l'atelier : /avatar/atelier.html).
 */

export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[’']/g, ' ').replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Noms sous lesquels chercher le signe d'un picto w ({ fr, es, ca… } : son nom dans chaque langue), pour la langue lg :
 * son nom dans cette langue (et chaque écriture « a / b »), puis sans article, au singulier ou au masculin
 * (blanca -> blanc, cotxes -> cotxe), et en dernier son nom dans les autres langues (le fichier des signes porte
 * aussi la traduction : « blanc / blanc », « vermell / rouge »).
 */
export function motCles(w, lg) {
  const out = [], add = (t) => { if (t) for (const p of String(t).split('/')) { const n = norm(p); if (n && !out.includes(n)) out.push(n); } };
  add(w[lg] || w.fr);
  for (const n of out.slice()) {
    const b = n.replace(/^(el|la|els|les|l|un|una|uns|unes|le|une|des|los|las|lo)\s+/, '');
    for (const v of [b, b.replace(/es$/, ''), b.replace(/s$/, ''), b.replace(/a$/, ''), b.replace(/e$/, '')]) if (v.length > 1 && !out.includes(v)) out.push(v);
  }
  for (const l of ['fr', 'es', 'ca']) if (l !== lg) add(w[l]);
  return out;
}

/** Formes de la main. Doigts : [base, milieu, bout] en degrés, pour index, majeur, annulaire, auriculaire.
 *  ecart : 0 doigts serrés, 1 écartés. pouce : [écart, opposition, rotation, plié 1, plié 2]. */
const C = [85, 100, 65]; // doigt replié dans le poing
export const FORMES = {
  plate: { d: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], ecart: 0, pouce: [8, 5, -70, 5, 5] },
  cinq: { d: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], ecart: 1, pouce: [-40, 5, -70, 0, 0] },
  poing: { d: [C, C, C, C], ecart: 0, pouce: [10, 40, -90, 45, 35] },
  a: { d: [C, C, C, C], ecart: 0, pouce: [12, 5, -70, 0, 0] },
  pouce: { d: [C, C, C, C], ecart: 0, pouce: [12, -5, -70, 0, 0] },
  // main à plat, doigts serrés, pouce tendu à l'écart (à angle droit des doigts)
  platep: { d: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], ecart: 0, pouce: [-52, 0, -70, 0, 0] },
  // pouce levé comme l'émoticône 👍 : poing bien fermé, pouce tendu à angle droit des doigts
  bravo: { d: [[90, 105, 70], [90, 105, 70], [90, 105, 70], [90, 105, 70]], ecart: 0, pouce: [-52, 0, -70, 0, 0] },
  index: { d: [[0, 0, 0], C, C, C], ecart: 0, pouce: [10, 40, -90, 45, 35] },
  v: { d: [[0, 0, 0], [0, 0, 0], C, C], ecart: 0.7, pouce: [10, 40, -90, 45, 35] },
  l: { d: [[0, 0, 0], C, C, C], ecart: 0, pouce: [-65, 0, -70, 0, 0] },
  y: { d: [C, C, C, [0, 0, 0]], ecart: 0.6, pouce: [-50, 0, -70, 0, 0] },
  c: { d: [[30, 45, 30], [30, 45, 30], [30, 45, 30], [30, 45, 30]], ecart: 0.1, pouce: [-15, 55, -90, 10, 10] },
  o: { d: [[50, 65, 45], [55, 65, 45], [55, 65, 45], [55, 65, 45]], ecart: 0, pouce: [12, 38, -90, 25, 15] },
  pince: { d: [[50, 60, 45], C, C, C], ecart: 0, pouce: [5, 30, -90, 15, 15] },
  griffe: { d: [[10, 75, 65], [10, 75, 65], [10, 75, 65], [10, 75, 65]], ecart: 1, pouce: [-35, 35, -90, 25, 30] },
  crochet: { d: [[0, 80, 70], C, C, C], ecart: 0, pouce: [10, 40, -90, 45, 35] },
  bec: { d: [[80, 0, 0], [80, 0, 0], [80, 0, 0], [80, 0, 0]], ecart: 0, pouce: [5, 45, -90, 10, 10] },
  corne: { d: [[0, 0, 0], C, C, [0, 0, 0]], ecart: 0.6, pouce: [10, 40, -90, 45, 35] },
  // pour l'alphabet
  b: { d: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], ecart: 0, pouce: [15, 60, -90, 50, 30] },
  d: { d: [[0, 0, 0], [50, 65, 45], [55, 65, 45], [55, 65, 45]], ecart: 0, pouce: [12, 38, -90, 25, 15] },
  e: { d: [[20, 95, 75], [20, 95, 75], [20, 95, 75], [20, 95, 75]], ecart: 0, pouce: [15, 55, -90, 60, 30] },
  f: { d: [[50, 60, 45], [0, 0, 0], [0, 0, 0], [0, 0, 0]], ecart: 0.7, pouce: [5, 30, -90, 15, 15] },
  g: { d: [[0, 0, 0], C, C, C], ecart: 0, pouce: [8, 10, -70, 0, 0] },
  i: { d: [C, C, C, [0, 0, 0]], ecart: 0, pouce: [10, 40, -90, 45, 35] },
  k: { d: [[0, 0, 0], [55, 0, 0], C, C], ecart: 0.3, pouce: [15, 25, -80, 0, 0] },
  u: { d: [[0, 0, 0], [0, 0, 0], C, C], ecart: 0, pouce: [10, 40, -90, 45, 35] },
  r: { d: [[0, 0, 0], [16, 0, 0], C, C], ecart: 0, sp: [17, -14, 2, 5], pouce: [10, 40, -90, 45, 35] },
  w: { d: [[0, 0, 0], [0, 0, 0], [0, 0, 0], C], ecart: 0.8, pouce: [10, 45, -90, 50, 35] },
  trois: { d: [[0, 0, 0], [0, 0, 0], [0, 0, 0], C], ecart: 0, pouce: [10, 45, -90, 50, 35] },
  t: { d: [[60, 70, 45], [0, 0, 0], [0, 0, 0], [0, 0, 0]], ecart: 0.7, pouce: [15, 45, -90, 25, 20] },
  // pour compter
  quatre: { d: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], ecart: 0.8, pouce: [10, 45, -90, 50, 35] },
  troisp: { d: [[0, 0, 0], [0, 0, 0], C, C], ecart: 0.6, pouce: [-50, 0, -70, 0, 0] },
  lcrochet: { d: [[0, 80, 70], C, C, C], ecart: 0, pouce: [-65, 0, -70, 0, 0] },
  // main à plat, le majeur plié vers l'avant (sentir, malade, toucher…) ; et la même doigts écartés
  majeur: { d: [[0, 0, 0], [75, 10, 5], [0, 0, 0], [0, 0, 0]], ecart: 0, pouce: [8, 5, -70, 5, 5] },
  cinqmaj: { d: [[0, 0, 0], [75, 10, 5], [0, 0, 0], [0, 0, 0]], ecart: 1, pouce: [-40, 5, -70, 0, 0] },
  // index courbé en C (comme le crochet, mais en arc régulier), les autres doigts et le pouce repliés
  indexc: { d: [[35, 45, 35], C, C, C], ecart: 0, pouce: [10, 40, -90, 45, 35] },
  // petit C entre le pouce et l'index, les autres doigts repliés
  petitc: { d: [[35, 45, 30], C, C, C], ecart: 0, pouce: [-15, 55, -90, 10, 10] },
  // pouce, index et petit doigt tendus (« je t'aime »)
  ily: { d: [[0, 0, 0], C, C, [0, 0, 0]], ecart: 0.6, pouce: [-50, 0, -70, 0, 0] },
  // V aux deux doigts crochus (noir en LSC)
  vcrochet: { d: [[0, 80, 70], [0, 80, 70], C, C], ecart: 0.7, pouce: [10, 40, -90, 45, 35] },
  repos: { d: [[12, 18, 10], [14, 20, 10], [16, 22, 12], [18, 24, 12]], ecart: 0.2, pouce: [0, 15, -70, 10, 10] },
};
/**
 * Forme réglée doigt par doigt : « doigts » puis 5 lettres (pouce, index, majeur, annulaire, petit doigt),
 * et « e » pour des doigts écartés. Ex. « doigts ttptt » = main à plat, majeur plié.
 * Doigts : t tendu, p plié à la base, m arrondi, c crochu, f replié. Pouce : t écarté, p le long, m arrondi, f replié.
 */
export const DOIGT_POS = { t: [0, 0, 0], p: [80, 5, 5], m: [35, 45, 30], c: [0, 80, 70], f: [85, 100, 65] };
export const POUCE_POS = { t: [-55, 0, -70, 0, 0], p: [8, 5, -70, 5, 5], m: [-10, 50, -90, 15, 10], c: [-10, 50, -90, 15, 10], f: [10, 40, -90, 45, 35] };
const DOIGTS_RE = /^doigts ([tpmcf])([tpmcf])([tpmcf])([tpmcf])([tpmcf])(?: ?(e))?$/;
const doigtsCache = {};
export function doigtsForme(k) {
  const m = DOIGTS_RE.exec(String(k || '')); if (!m) return null;
  return (doigtsCache[k] ||= { d: [2, 3, 4, 5].map((i) => [...DOIGT_POS[m[i]]]), ecart: m[6] ? 1 : 0, pouce: [...POUCE_POS[m[1]]] });
}
function formeKey(f) {
  if (FORMES[f]) return f; if (FORME_ALIAS[f]) return FORME_ALIAS[f];
  const m = DOIGTS_RE.exec(f); return m ? `doigts ${m.slice(1, 6).join('')}${m[6] ? ' e' : ''}` : null;
}

const FORME_ALIAS = { 'je t aime': 'ily', 'majeur plie': 'majeur', 'plate majeur plie': 'majeur', 'cinq majeur plie': 'cinqmaj', 'petit c': 'petitc', 'index c': 'indexc', 'index en c': 'indexc', 'index courbe': 'indexc', ouverte: 'cinq', '5': 'cinq', ecartee: 'cinq', ferme: 'poing', fermee: 'poing', b: 'plate', main: 'plate', droite: 'plate',
  '1': 'index', doigt: 'index', deux: 'v', '2': 'v', paix: 'v', 'deux serres': 'u', '3': 'trois', courbe: 'c', rond: 'o', bouche: 'o', cercle: 'o',
  pincee: 'pince', pointe: 'pince', bec: 'bec', pliee: 'bec', 'plate pliee': 'bec', crochue: 'crochet',
  telephone: 'y', 'pouce leve': 'pouce', super: 'bravo', 'plate pouce': 'platep', 'plate pouce leve': 'platep', 'main plate pouce leve': 'platep', 'plate pouce ecarte': 'platep', 'pouce ecarte': 'platep', like: 'bravo', pouce_en_l_air: 'bravo', 'pouce en l air': 'bravo', 'poing pouce leve': 'bravo', s: 'poing', x: 'crochet', h: 'corne', cornes: 'corne', '4': 'quatre', 'trois avec pouce': 'troisp', 'pouce index majeur': 'troisp', 'l crochu': 'lcrochet', 'l crochet': 'lcrochet', m: 'trois', n: 'u', p: 'k', q: 'g', j: 'i', z: 'index' };

/** Lieux : position du milieu de la paume, pour la main droite (la gauche est symétrique).
 *  x vers la gauche du personnage, y vers le haut, z vers l'avant (vers l'enfant qui regarde). */
export const LIEUX = {
  repos: [-0.2, 0.03, 0.07], neutre: [-0.08, 0.26, 0.25], poitrine: [-0.05, 0.32, 0.15], ventre: [-0.05, 0.14, 0.15],
  epaule: [-0.13, 0.4, 0.1], cou: [0, 0.48, 0.12], menton: [0, 0.535, 0.16], bouche: [0, 0.58, 0.17], nez: [0, 0.625, 0.18],
  joue: [-0.085, 0.6, 0.15], yeux: [-0.045, 0.66, 0.17], tempe: [-0.13, 0.67, 0.07], front: [0, 0.72, 0.16],
  tete: [0, 0.79, 0.05], oreille: [-0.16, 0.64, 0.01], cote: [-0.3, 0.28, 0.14], 'devant visage': [0, 0.62, 0.3],
};
const LIEU_ALIAS = { 'espace neutre': 'neutre', devant: 'neutre', torse: 'poitrine', coeur: 'poitrine', estomac: 'ventre',
  levres: 'bouche', oeil: 'yeux', oeils: 'yeux', joues: 'joue', 'dessus tete': 'tete', 'au dessus tete': 'tete', crane: 'tete',
  epaules: 'epaule', gorge: 'cou', cote: 'cote', 'sur le cote': 'cote' };
/** Lieux relatifs à l'autre main. */
const AUTRE = { 'autre main': 'paume', 'paume autre main': 'paume', 'dos autre main': 'dos', 'bout autre main': 'bout',
  'doigt autre main': 'bout', 'index autre main': 'bout', 'poignet autre main': 'poignet', 'coude autre main': 'coude', 'coude autre bras': 'coude' };
/** Petits décalages ajoutés au lieu (en mètres). gauche / droite : celles du personnage. */
const DECAL = { haut: [0, 0.07, 0], bas: [0, -0.07, 0], avant: [0, 0, 0.07], loin: [0, 0, 0.14], proche: [0, 0, -0.06], pres: [0, 0, -0.06],
  gauche: [0.07, 0, 0], droite: [-0.07, 0, 0], dedans: 'in', dehors: 'out', centre: 'centre', contact: 'contact', 'au dessus': [0, 0.06, 0], dessus: [0, 0.06, 0], dessous: [0, -0.06, 0],
  // coude levé (vers la hauteur de l'épaule) : ne déplace pas la main, change la façon de tenir le bras
  coude: 'coude' };

/** Directions (paume vers…, doigts vers…). dedans : vers le milieu du corps. */
export const DIRS = { haut: [0, 1, 0], bas: [0, -1, 0], avant: [0, 0, 1], soi: [0, 0, -1], arriere: [0, 0, -1], corps: [0, 0, -1],
  gauche: [1, 0, 0], droite: [-1, 0, 0], dedans: 'in', dehors: 'out' };

/** Mouvements. */
export const MOUVEMENTS = ['tourner', 'balancer', 'secouer', 'tapoter', 'cercle', 'agiter doigts', 'agiter doigts ensemble', 'ouvrir fermer', 'secouer haut bas', 'gauche droite', 'droite gauche', 'demi cercle haut', 'demi cercle milieu', 'demi cercle bas', 'zigzag', 'vibrer',
  'hocher', 'basculer', 'tracer j', 'tracer z',
  'haut', 'bas', 'avant', 'arriere', 'soi', 'gauche', 'droite', 'dedans', 'dehors', 'vers <lieu>', 'devient <forme>', 'ouvrir', 'fermer'];
const MOUV_ALIAS = { 'bouger doigts en vague': 'agiter doigts ensemble', 'bouger les doigts en vague': 'agiter doigts ensemble', 'doigts en vague': 'agiter doigts ensemble', 'agiter doigts synchrone': 'agiter doigts ensemble', 'agiter les doigts ensemble': 'agiter doigts ensemble', 'doigts ensemble': 'agiter doigts ensemble', 'demi cercle': 'demi cercle milieu', arc: 'demi cercle milieu', 'arc de cercle': 'demi cercle milieu', 'demi cercle depuis le haut': 'demi cercle haut', 'demi cercle depuis le milieu': 'demi cercle milieu', 'demi cercle depuis le bas': 'demi cercle bas', 'de gauche a droite': 'gauche droite', 'de droite a gauche': 'droite gauche', 'traverser vers la droite': 'gauche droite', 'traverser vers la gauche': 'droite gauche', 'secouer de haut en bas': 'secouer haut bas', 'secouer verticalement': 'secouer haut bas', 'haut bas': 'secouer haut bas', 'fermer ouvrir': 'ouvrir fermer', 'ouvrir refermer': 'ouvrir fermer', 'ouvre ferme': 'ouvrir fermer', pulser: 'ouvrir fermer', rotation: 'tourner', tourne: 'tourner', helice: 'tourner', tournoyer: 'tourner', pivoter: 'balancer', osciller: 'balancer',
  essuie: 'balancer', 'poignet': 'secouer', tourner_poignet: 'secouer', taper: 'tapoter', toucher: 'tapoter', frapper: 'tapoter',
  rond: 'cercle', cercles: 'cercle', pencher: 'basculer', boire: 'basculer', verser: 'basculer', j: 'tracer j', z: 'tracer z', 'dessiner j': 'tracer j', 'dessiner z': 'tracer z', 'hochement': 'hocher', 'plier poignet': 'hocher', pianoter: 'agiter doigts', 'agiter les doigts': 'agiter doigts', trembler: 'vibrer', vague: 'zigzag',
  monter: 'haut', descendre: 'bas', avancer: 'avant', reculer: 'arriere', 'vers soi': 'soi' };

export const VISAGES = ['neutre', 'sourire', 'sourcils leves', 'sourcils fronces', 'joues gonflees', 'bouche o', 'bouche ouverte',
  'oui de la tete', 'non de la tete', 'tete penchee', 'yeux fermes', 'langue'];
const VIS_ALIAS = { 'langue tiree': 'langue', 'tirer la langue': 'langue', 'tire la langue': 'langue', content: 'sourire', joyeux: 'sourire', question: 'sourcils leves', surpris: 'sourcils leves', etonne: 'sourcils leves',
  fache: 'sourcils fronces', colere: 'sourcils fronces', triste: 'sourcils fronces', gonflees: 'joues gonflees', vrr: 'joues gonflees', souffle: 'joues gonflees',
  o: 'bouche o', ouverte: 'bouche ouverte', oui: 'oui de la tete', hocher: 'oui de la tete', non: 'non de la tete' };

export const VOCAB = { formes: Object.keys(FORMES), lieux: [...Object.keys(LIEUX), ...Object.keys(AUTRE)], decalages: Object.keys(DECAL),
  directions: Object.keys(DIRS), mouvements: MOUVEMENTS, visages: VISAGES };

/* ---------- lecture du CSV ---------- */
function splitCSV(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0];
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : first.includes('\t') ? '\t' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const COLS = { mot: ['mot', 'mots', 'signe'], etape: ['etape', 'etapes', 'n', 'ordre'], main: ['main', 'mains'], forme: ['forme', 'configuration', 'config'],
  lieu: ['lieu', 'emplacement', 'position', 'endroit'], paume: ['paume', 'orientation paume', 'orientation'], doigts: ['doigts', 'direction doigts', 'direction'],
  mouvement: ['mouvement', 'mouvements', 'geste'], repetitions: ['repetitions', 'repetition', 'fois', 'nb'], duree: ['duree', 'temps', 'secondes'],
  visage: ['visage', 'expression', 'mimique'], note: ['note', 'notes', 'description', 'commentaire', 'remarque'] };

function words(v) { return norm(v).split(/\s*[+,]\s*|\s+et\s+/).filter(Boolean); }

/** Cherche le plus long nom connu en tête de `s` ; renvoie [clé, reste]. */
function eat(s, table, alias = {}) {
  const keys = [...Object.keys(table), ...Object.keys(alias)].sort((a, b) => b.length - a.length);
  for (const k of keys) if (s === k || s.startsWith(k + ' ')) return [alias[k] ?? k, s.slice(k.length).trim()];
  return [null, s];
}

/**
 * Lit le CSV. Renvoie { signs: Map(mot normalisé → signe), problems: [{ mot, ligne, message }] }.
 * Un signe = { mot, steps: [{ hands: { d?, g? }, visage: [...], note }] }.
 */
export function parseSigns(text) {
  // « 2 / dos » et « esquena / dos » : le nom dans la langue (1er) l'emporte toujours sur une traduction (« dos » = 2, pas le dos)
  const primaires = new Set();
  const rows = splitCSV(text); const problems = []; const signs = new Map();
  if (!rows.length) return { signs, problems };
  const head = rows[0].map(norm); const idx = {};
  for (const [k, names] of Object.entries(COLS)) idx[k] = head.findIndex((h) => names.includes(h));
  if (idx.mot < 0) { problems.push({ mot: '', ligne: 1, message: 'Colonne « mot » introuvable dans la première ligne' }); return { signs, problems }; }
  const get = (r, k) => (idx[k] >= 0 ? (r[idx[k]] ?? '').trim() : '');
  let curName = null;
  rows.slice(1).forEach((r, i) => {
    const ligne = i + 2; const bad = (message) => problems.push({ mot: get(r, 'mot') || curName || '', ligne, message });
    const motRaw = get(r, 'mot') || curName; if (!motRaw) return bad('mot manquant');
    curName = motRaw;
    const names = motRaw.split('/').map((s) => s.trim()).filter(Boolean);
    const key = norm(names[0]);
    let sign = primaires.has(key) ? signs.get(key) : null; // jamais les lignes d'un autre signe dont ce mot n'est que la traduction
    if (!sign) { sign = { mot: names[0], steps: [], _etapes: new Map() }; const nombre = /^\d+$/.test(names[0]); // « 2 / dos » : « dos » est le mot de la langue, pas une traduction
      names.forEach((n, j) => { const k = norm(n); if (j === 0 || nombre) { signs.set(k, sign); primaires.add(k); } else if (!signs.has(k) && !primaires.has(k)) signs.set(k, sign); }); }
    const et = get(r, 'etape'); let step = et && sign._etapes.get(et);
    if (!step) { step = { hands: {}, visage: [], note: '' }; sign.steps.push(step); if (et) sign._etapes.set(et, step); }

    let main = norm(get(r, 'main') || 'droite');
    main = { d: 'd', droite: 'd', dominante: 'd', g: 'g', gauche: 'g', dominee: 'g', deux: '2', '2': '2', 'les deux': '2', 'deux mains': '2' }[main];
    if (!main) { bad(`main inconnue « ${get(r, 'main')} » (droite, gauche ou deux)`); main = 'd'; }

    const h = {};
    const f = norm(get(r, 'forme'));
    if (f) { const k = formeKey(f); if (k) h.forme = k; else bad(`forme inconnue « ${get(r, 'forme')} »`); }

    const lieu = norm(get(r, 'lieu'));
    if (lieu) {
      let [base, rest] = eat(lieu.replace(/^(sur|a|au|devant|contre) (la |le |l )?(?=(autre|paume|dos|bout|doigt|index|poignet|coude autre))/, ''), AUTRE);
      if (base) h.autre = AUTRE[base] || base; else { [base, rest] = eat(lieu, LIEUX, LIEU_ALIAS); if (base) h.lieu = base; }
      const dec = [];
      for (const w of rest.split(' ').filter((x) => x && !['de', 'du', 'la', 'le', 'l', 'a', 'au', 'un', 'peu', 'plus', 'sur'].includes(x))) {
        const k = w === 'en' ? null : DECAL[w] !== undefined ? w : w === 'centrale' ? 'centre' : null;
        if (k) dec.push(k); else if (w !== 'en') bad(`lieu : « ${w} » non compris`);
      }
      if (!base && !dec.length) bad(`lieu inconnu « ${get(r, 'lieu')} »`);
      if (!base) h.lieu = 'neutre';
      h.decal = dec;
    }
    const dir = (col) => {
      const v = norm(get(r, col)).replace(/\b(vers|le|la|les|l|en|face|a|au)\b/g, ' ').trim(); if (!v) return undefined;
      const ws = v.split(/\s+/); const out = ws.filter((w) => DIRS[w] !== undefined);
      if (out.length !== ws.length) bad(`${col} : « ${get(r, col)} » non compris (haut, bas, avant, soi, gauche, droite, dedans, dehors)`);
      return out.length ? out : undefined;
    };
    h.paume = dir('paume'); h.doigts = dir('doigts');

    const mv = [];
    for (let w of words(get(r, 'mouvement'))) {
      if (w === 'aucun' || w === 'rien' || w === 'immobile') continue;
      // nombre de fois propre à ce mouvement : « ouvrir fermer x3 » (sinon la colonne repetitions)
      let n = null; const nm = w.match(/^(.+?)\s+x\s*(\d+)$/); if (nm) { w = nm[1]; n = Math.min(20, Math.max(1, +nm[2])); }
      // sens du premier mouvement inversé : « hocher inverse »
      let inv = false; const im = w.match(/^(.+?)\s+(inverse|inverser|a l envers)$/); if (im) { w = im[1]; inv = true; }
      const before = mv.length;
      let m;
      if ((m = w.match(/^(?:vers|jusqu a|jusqu au) (.+)$/))) {
        const [b, rest] = eat(m[1].replace(/^(la |le |l )/, ''), LIEUX, LIEU_ALIAS);
        if (b) mv.push({ type: 'vers', lieu: b, decal: rest.split(' ').filter((x) => DECAL[x] !== undefined) }); else bad(`mouvement : lieu « ${m[1]} » inconnu`);
        continue;
      }
      if ((m = w.match(/^(?:devient|devenir|change en|puis) (.+)$/))) {
        const k = formeKey(m[1]); if (k) mv.push({ type: 'devient', forme: k }); else bad(`mouvement : forme « ${m[1]} » inconnue`);
        continue;
      }
      if (['alterne', 'en alternance', 'alternance', 'desynchronise', 'decale'].includes(w)) { h.alterne = true; continue; }
      if (w === 'ouvrir' || w === 's ouvrir') { mv.push({ type: 'devient', forme: 'cinq' }); continue; }
      if (w === 'fermer' || w === 'se fermer') { mv.push({ type: 'devient', forme: 'poing' }); continue; }
      const k = MOUVEMENTS.includes(w) ? w : MOUV_ALIAS[w];
      if (k) mv.push({ type: k }); else bad(`mouvement inconnu « ${w} »`);
      if (n && mv.length > before) mv[mv.length - 1].n = n;
      if (inv && mv.length > before) mv[mv.length - 1].inv = true;
    }
    h.mouvement = mv;
    const rep = get(r, 'repetitions').replace(',', '.'); if (rep) { const n = parseFloat(rep); if (n > 0 && n <= 20) h.reps = n; else bad(`répétitions « ${rep} » : un nombre de 1 à 20`); }
    const du = get(r, 'duree').replace(',', '.').replace(/\s*s$/, ''); if (du) { const n = parseFloat(du); if (n > 0 && n <= 10) step.duree = Math.max(step.duree || 0, n); else bad(`durée « ${du} » : en secondes, de 0,2 à 10`); }

    for (const w of words(get(r, 'visage'))) { const k = VISAGES.includes(w) ? w : VIS_ALIAS[w]; if (k) step.visage.push(k); else bad(`visage inconnu « ${w} »`); }
    const note = get(r, 'note'); if (note) step.note += (step.note ? ' ' : '') + note;

    if (main === '2') { step.hands.d = h; step.hands.g = { ...h, miroir: true }; }
    else { if (step.hands[main]) bad(`deux lignes pour la main ${main === 'd' ? 'droite' : 'gauche'} à la même étape`); step.hands[main] = h; }
  });
  for (const s of new Set(signs.values())) delete s._etapes;
  return { signs, problems };
}
