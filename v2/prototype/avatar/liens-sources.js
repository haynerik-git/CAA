/**
 * « Chercher aussi sur… » : d'autres dictionnaires de signes, ouverts dans un nouvel onglet sur le mot cherché.
 * On y regarde la vidéo, puis on colle son adresse dans « Changer la vidéo… » (page de validation).
 * Les sites sans adresse de recherche directe passent par une recherche Google limitée à ce site.
 */
const e = encodeURIComponent;
const google = (site, q, plus = '') => `https://www.google.com/search?q=${e(`site:${site} ${plus}"${q}"`)}`;
export const AUSSI = {
  fr: [
    ['Elix', (q) => `https://dico.elix-lsf.fr/dictionnaire/${e(q.toLowerCase())}`],
    ['Spread the Sign', (q) => `https://www.spreadthesign.com/fr.fr/search/?q=${e(q)}`],
    ['Sématos', (q) => google('sematos.eu', q, 'LSF ')],
    ['Signes de sens', (q) => google('signesdesens.org', q)],
  ],
  es: [
    ['DILSE (Fundación CNSE)', (q) => google('fundacioncnse-dilse.org', q)],
    ['Spread the Sign', (q) => `https://www.spreadthesign.com/es.es/search/?q=${e(q)}`],
    ['Sématos', (q) => google('sematos.eu', q, 'LSE ')],
  ],
  ca: [
    ['Mira què dic', () => 'https://mqdic.edigital.cat/'],
    ['Sématos', (q) => google('sematos.eu', q, 'LSC ')],
    ['Spread the Sign', (q) => `https://www.spreadthesign.com/es.es/search/?q=${e(q)}`],
  ],
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** Liens vers les autres dictionnaires de la langue lg pour le mot q. */
export function liensHTML(lg, q) {
  const l = AUSSI[lg]; if (!l || !q) return '';
  return `<span class="aussi">Chercher aussi sur : ${l.map(([n, u]) => `<a href="${esc(u(q))}" target="_blank" rel="noopener">${esc(n)}</a>`).join(' · ')}</span>`;
}
