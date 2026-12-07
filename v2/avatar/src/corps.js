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

/** Points les plus proches entre deux segments [p1,q1] et [p2,q2] : { d, a, b } (distance, point sur chacun). */
export function segSeg(p1, q1, p2, q2) {
  const d1 = q1.clone().sub(p1), d2 = q2.clone().sub(p2), r = p1.clone().sub(p2);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r);
  let s = 0, t = 0;
  if (a <= 1e-9 && e <= 1e-9) { s = t = 0; } else if (a <= 1e-9) { t = Math.min(1, Math.max(0, f / e)); } else {
    const c = d1.dot(r);
    if (e <= 1e-9) { s = Math.min(1, Math.max(0, -c / a)); } else {
      const b = d1.dot(d2), den = a * e - b * b;
      s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  const A = p1.clone().addScaledVector(d1, s), B = p2.clone().addScaledVector(d2, t);
  return { d: A.distanceTo(B), a: A, b: B };
}

/**
 * Les deux bras se traversent-ils ? Avant-bras (coude -> poignet) et mains (poignet -> bout des doigts, ~15 cm),
 * chacun épais d'environ 3,5 cm. Renvoie le plus fort recouvrement (mètres) et la direction pour écarter le bras « devant ».
 */
export function armsOverlap(fd, fg, front) {
  const tip = (f) => f.W.clone().add(new Vector3(0, 1, 0).applyQuaternion(f.q).multiplyScalar(0.15));
  // distances minimales entre axes : deux avant-bras ne se traversent pas ; une main peut toucher un avant-bras
  // ou l'autre main (paume contre paume, doigts croisés : beaucoup de signes), sans passer au travers
  const A = (f) => ({ avb: [f.E, f.W], main: [f.W, tip(f)] });
  const MIN = { 'avb-avb': 0.052, 'avb-main': 0.036, 'main-avb': 0.036, 'main-main': 0.024 };
  const a = A(fd), b = A(fg);
  let worst = 0, dir = new Vector3(0, 0, 1);
  for (const k1 of ['avb', 'main']) for (const k2 of ['avb', 'main']) {
    const r = segSeg(a[k1][0], a[k1][1], b[k2][0], b[k2][1]), need = MIN[k1 + '-' + k2] - r.d;
    if (need > worst) {
      worst = need;
      // écarter dans la direction qui sépare les deux, sans jamais reculer vers le corps (on avance le bras de devant)
      const v = front === 'd' ? r.a.clone().sub(r.b) : r.b.clone().sub(r.a);
      if (v.lengthSq() < 1e-8) v.set(0, 0, 1);
      v.normalize(); if (v.z < 0.3) { v.z = 0.3; v.normalize(); }
      dir = v;
    }
  }
  return { need: worst, dir };
}
