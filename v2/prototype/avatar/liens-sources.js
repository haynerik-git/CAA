/**
 * « Chercher aussi sur… » : d'autres dictionnaires de signes, ouverts dans un nouvel onglet.
 * - avec le mot quand le site a une adresse de recherche (Elix, Spread the Sign, Mira què dic : ?paraula=) ;
 * - sinon sa page d'accueil, où l'on tape le mot (DILSE, Sématos).
 * On y regarde la vidéo, puis on colle l'adresse du fichier vidéo dans « Changer la vidéo… » (page de validation).
 */
const e = encodeURIComponent;
export const AUSSI = {
  fr: [
    ['Elix', (q) => `https://dico.elix-lsf.fr/dictionnaire/${e(q.toLowerCase())}`],
    ['Spread the Sign', (q) => `https://www.spreadthesign.com/fr.fr/search/?q=${e(q)}`],
    ['Sématos', null, 'https://www.sematos.eu/'],
  ],
  es: [
    ['Spread the Sign', (q) => `https://www.spreadthesign.com/es.es/search/?q=${e(q)}`],
    ['DILSE (Fundación CNSE)', null, 'https://fundacioncnse-dilse.org/'],
    ['Sématos', null, 'https://www.sematos.eu/'],
  ],
  ca: [
    ['Mira què dic', (q) => `https://mqdic.edigital.cat/?paraula=${e(q.toUpperCase())}`],
    ['Sématos', null, 'https://www.sematos.eu/'],
  ],
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** Liens vers les autres dictionnaires de la langue lg pour le mot q. */
export function liensHTML(lg, q) {
  const l = AUSSI[lg]; if (!l || !q) return '';
  const avec = l.filter(([, u]) => u), sans = l.filter(([, u]) => !u);
  return `<span class="aussi">Ouvrir « ${esc(q)} » sur : ${avec.map(([n, u]) => `<a href="${esc(u(q))}" target="_blank" rel="noopener">${esc(n)}</a>`).join(' · ')}`
    + (sans.length ? ` — à chercher soi-même sur : ${sans.map(([n, , h]) => `<a href="${esc(h)}" target="_blank" rel="noopener">${esc(n)}</a>`).join(' · ')}` : '') + '</span>';
}
