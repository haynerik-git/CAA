/**
 * Anticollision : volumes simples du corps (tête, cou, buste) pour que la main, le coude et l'avant-bras
 * ne passent pas à travers. Tout est dans l'espace de l'avatar (mètres ; x vers sa gauche, y en haut,
 * z vers l'enfant ; épaules à y = 0.405).
 *
 * - tête : ellipsoïde (centre c, rayons r) ;
 * - cou et buste : « cylindres » à section elliptique (vus de dessus), entre deux hauteurs.
 *
 * Les endroits des gestes (menton, poitrine…) mettent le milieu de la paume 2 à 3 cm devant la surface :
 * la marge de la main est plus petite, pour que toucher reste possible mais pas traverser.
 */
import { Vector3 } from 'three';

const V = (a = 0, b = 0, c = 0) => new Vector3(a, b, c);

/** Volumes du personnage dessiné et du personnage réaliste (tête mesurée sur le modèle). */
export function volumes(rig) {
  if (rig) {
    return {
      head: { c: rig.headC.clone(), r: rig.headR.clone() },
      cyl: [
        { y0: 0.39, y1: 0.53, cx: 0, cz: 0.0, rx: 0.05, rz: 0.05 }, // cou
        { y0: -0.06, y1: 0.39, cx: 0, cz: 0.012, rx: 0.125, rz: 0.095 }, // buste
      ],
    };
  }
  return {
    head: { c: V(0, 0.64, 0), r: V(0.13, 0.14, 0.125) },
    cyl: [
      { y0: 0.4, y1: 0.53, cx: 0, cz: 0, rx: 0.047, rz: 0.047 },
      { y0: -0.02, y1: 0.4, cx: 0, cz: 0, rx: 0.16, rz: 0.098 },
    ],
  };
}

/**
 * Pénétration d'un point dans le corps, avec une marge m (mètres) : 0 dehors, > 0 dedans
 * (environ la profondeur relative). Sert à choisir la place du coude la plus dégagée.
 */
export function penetration(vol, p, m) {
  let worst = 0;
  const h = vol.head;
  const dh = Math.hypot((p.x - h.c.x) / (h.r.x + m), (p.y - h.c.y) / (h.r.y + m), (p.z - h.c.z) / (h.r.z + m));
  if (dh < 1) worst = Math.max(worst, 1 - dh);
  for (const c of vol.cyl) {
    if (p.y < c.y0 - m || p.y > c.y1 + m) continue;
    const d = Math.hypot((p.x - c.cx) / (c.rx + m), (p.z - c.cz) / (c.rz + m));
    if (d < 1) worst = Math.max(worst, 1 - d);
  }
  return worst;
}

/**
 * Point ramené hors du corps (marge m) : poussé tout droit vers l'extérieur depuis le centre du volume
 * (dans le plan horizontal pour le cou et le buste). Un point dehors ne bouge pas.
 */
export function pushOut(vol, p, m) {
  let q = p.clone();
  for (let it = 0; it < 3; it++) {
    let moved = false;
    const h = vol.head, rx = h.r.x + m, ry = h.r.y + m, rz = h.r.z + m;
    const n = V((q.x - h.c.x) / rx, (q.y - h.c.y) / ry, (q.z - h.c.z) / rz), dh = n.length();
    if (dh < 1) { if (dh < 1e-6) n.set(0, 0, 1); else n.divideScalar(dh); q = V(h.c.x + n.x * rx, h.c.y + n.y * ry, h.c.z + n.z * rz); moved = true; }
    for (const c of vol.cyl) {
      if (q.y < c.y0 || q.y > c.y1) continue;
      const ax = c.rx + m, az = c.rz + m, ux = (q.x - c.cx) / ax, uz = (q.z - c.cz) / az, d = Math.hypot(ux, uz);
      if (d < 1) { const k = d < 1e-6 ? 0 : 1 / d; q.x = c.cx + (d < 1e-6 ? 0 : ux * k) * ax; q.z = c.cz + (d < 1e-6 ? 1 : uz * k) * az; moved = true; }
    }
    if (!moved) break;
  }
  return q;
}

/**
 * Le bras touche-t-il le corps ? Somme des pénétrations de quelques points du bras supérieur, du coude et
 * de l'avant-bras (marges : épaisseur du bras). 0 = bras dégagé.
 */
export function armHits(vol, S, E, W) {
  let s = 0;
  const at = (a, b, t) => a.clone().lerp(b, t);
  s += penetration(vol, E, 0.035);
  s += penetration(vol, at(S, E, 0.6), 0.03);
  // avant-bras : pas près de la main (toucher la tempe ou la joue met l'avant-bras le long de la tête)
  for (const t of [0.3, 0.6]) s += penetration(vol, at(E, W, t), 0.018);
  return s;
}
