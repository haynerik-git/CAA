/**
 * Limites du corps humain pour l'avatar : un bras réel ne peut pas mettre la main dans n'importe
 * quelle orientation.
 *
 * - L'avant-bras tourne d'environ 180° en tout (paume vers le bas -> paume vers le haut) : de la
 *   position « poignée de main » (paume vers le milieu du corps, pouce en haut), environ 90° de
 *   chaque côté. Le reste vient de l'épaule, c'est-à-dire de la place du coude.
 * - Le poignet se plie d'environ 80° vers la paume, 70° vers le dos de la main, et peu sur les côtés
 *   (vers le pouce 22°, vers le petit doigt 32°).
 * - Le coude reste sous ou à côté de l'épaule, pas dans le torse ; le bras ne se plie pas à fond.
 *
 * Pour chaque pose, on cherche la place du coude (rotation du bras autour de la ligne épaule-poignet)
 * qui demande le moins au poignet, en restant naturelle. Si le geste demande encore l'impossible, on
 * ramène la main dans les limites (la paume garde sa place).
 *
 * Repère : x vers la gauche du personnage, y vers le haut, z vers l'avant. Main : y = doigts,
 * z = côté paume, x = y × z (pouce de la main droite du côté +x, de la gauche du côté -x).
 */
import { Quaternion, Vector3 } from 'three';

const D = Math.PI / 180;
// Limites « dures » : au-delà, la pose est impossible et la main est ramenée. La rotation de l'avant-bras
// est celle d'un vrai bras (environ 90° de chaque côté) ; la pliure du poignet est plus large que les mesures
// habituelles (80 / 70 / 20 / 30) parce que l'épaule de l'avatar est fixe : un vrai signeur hausse ou avance
// l'épaule, monte le coude, et répartit la pliure entre le poignet et la main.
export const LIMITES = { flexion: 90, extension: 80, versPouce: 60, versAuriculaire: 60, pronation: 100, supination: 100 };
/** Confort : ce que le coude essaie de respecter en se plaçant (mesures habituelles). */
export const CONFORT = { flexion: 70, extension: 60, versPouce: 20, versAuriculaire: 30, pronation: 80, supination: 80 };
const sideSign = (s) => (s === 'd' ? 1 : -1);
const V = (a = 0, b = 0, c = 0) => new Vector3(a, b, c);
const axesOf = (q) => ({ x: V(1, 0, 0).applyQuaternion(q), y: V(0, 1, 0).applyQuaternion(q), z: V(0, 0, 1).applyQuaternion(q) });

/**
 * Angles du poignet pour une main d'orientation q au bout d'un avant-bras f (coude -> poignet, unitaire),
 * avec r : direction « milieu du corps » perpendiculaire à l'avant-bras (paume dans la position neutre).
 * Renvoie la pliure (theta, en radians) et sa direction, la rotation de l'avant-bras, et le dépassement des limites (degrés).
 */
export function wristAngles(f, r, q, side, L = LIMITES) {
  const ax = axesOf(q); const cos = Math.max(-1, Math.min(1, ax.y.dot(f))); const theta = Math.acos(cos);
  let a = V().crossVectors(f, ax.y); const sa = a.length();
  // repère de la main « dépliée » : la même main sans la pliure du poignet
  let zf = ax.z.clone(), xf = ax.x.clone(), dir = null;
  if (sa > 1e-5) { a.divideScalar(sa); const back = new Quaternion().setFromAxisAngle(a, -theta); zf.applyQuaternion(back); xf.applyQuaternion(back); dir = ax.y.clone().sub(f.clone().multiplyScalar(cos)).normalize(); }
  else a = null;
  // rotation de l'avant-bras : angle de r vers la paume, autour de f ; pronation = paume qui part vers le bas
  const psi = Math.atan2(V().crossVectors(r, zf).dot(f), r.dot(zf));
  const pron = -psi * sideSign(side) / D;
  let tw = 0; if (pron > L.pronation) tw = pron - L.pronation; else if (pron < -L.supination) tw = pron + L.supination;
  // pliure : vers la paume / le dos, vers le pouce / le petit doigt (limite en ellipse)
  let sw = 0, lim = 180;
  if (dir) {
    const cf = dir.dot(zf), cd = dir.dot(xf) * sideSign(side);
    const lf = cf >= 0 ? L.flexion : L.extension, ld = cd >= 0 ? L.versPouce : L.versAuriculaire;
    lim = 1 / Math.sqrt((cf / lf) ** 2 + (cd / ld) ** 2 + 1e-9); sw = Math.max(0, theta / D - lim);
  }
  return { theta, axis: a, psi, pron, twistOver: tw, swingOver: sw, swingLimit: lim };
}

/** Ramène l'orientation q dans les limites du poignet (rotation de l'avant-bras, puis pliure). */
export function clampWrist(f, r, q, side) {
  let w = wristAngles(f, r, q, side); let out = q;
  if (w.twistOver) { // tourner autour de l'avant-bras, dans le sens qui revient vers la limite
    const delta = w.twistOver * D * sideSign(side); // pron = -psi * côté : tourner de +delta autour de f enlève delta à pron
    out = new Quaternion().setFromAxisAngle(f, delta).multiply(out); w = wristAngles(f, r, out, side);
  }
  if (w.swingOver && w.axis) out = new Quaternion().setFromAxisAngle(w.axis, -w.swingOver * D).multiply(out);
  return out;
}

/**
 * Bras à deux segments : place du coude pour atteindre le poignet W depuis l'épaule S.
 * pole : direction naturelle du coude (bas, dehors, arrière). Renvoie les choix possibles autour
 * de la ligne épaule-poignet : phi (radians, 0 = naturel) -> coude E, et le repère pour le poignet.
 */
export function elbowCircle(S, W, upper, fore, pole) {
  const d = W.clone().sub(S); const len = d.length(); const n = d.clone().divideScalar(len || 1);
  const cosA = Math.max(-1, Math.min(1, (upper * upper + len * len - fore * fore) / (2 * upper * (len || 1))));
  const along = upper * cosA, h = upper * Math.sqrt(1 - cosA * cosA);
  const u = pole.clone().sub(n.clone().multiplyScalar(pole.dot(n))).normalize(); const v = V().crossVectors(n, u);
  const C = S.clone().add(n.clone().multiplyScalar(along));
  return {
    n, len,
    at(phi) {
      const e = u.clone().multiplyScalar(Math.cos(phi)).add(v.clone().multiplyScalar(Math.sin(phi)));
      return { E: C.clone().add(e.clone().multiplyScalar(h)), e };
    },
  };
}

/** Le coude est-il dans le buste ? (ellipse vue de dessus : demi-largeur 0.13, de z = -0.08 à 0.11) */
export const inTorso = (E) => E.y > -0.02 && E.y < 0.42 && (E.x / 0.13) ** 2 + ((E.z - 0.015) / 0.095) ** 2 < 1;
/** Si le coude passe dans le buste (transition), la place la plus proche à côté. */
export function outOfTorso(circ, phi) {
  if (!inTorso(circ.at(phi).E)) return phi;
  for (let k = 1; k <= 120; k++) for (const sgn of [1, -1]) { const p = phi + sgn * k * 1.5 * D; if (!inTorso(circ.at(p).E)) return p; }
  return phi;
}

/** Direction « milieu du corps » perpendiculaire à l'avant-bras, pour un coude dans la direction e. */
export function medial(e, n, side) {
  // normale au plan du bras (épaule, coude, poignet) ; côté extérieur pour le bras droit
  const ne = V().crossVectors(e, n).normalize();
  return ne.multiplyScalar(-sideSign(side));
}

/**
 * Meilleure place du coude : le moins de contrainte au poignet, le plus près de la place naturelle,
 * sans coude dans le torse ni au-dessus de l'épaule. coude (0 à 1) : coude levé demandé par le geste
 * (« coude » dans la colonne lieu), le coude monte alors vers la hauteur de l'épaule. Renvoie phi (radians).
 */
export function bestElbow(S, W, q, side, upper, fore, pole, coude = 0, hint = null) {
  const circ = elbowCircle(S, W, upper, fore, pole);
  // point le plus bas que le coude peut atteindre pour cette main (main haute : le coude ne peut pas descendre)
  let minY = Infinity; for (let k = 0; k < 24; k++) minY = Math.min(minY, circ.at(k * 15 * D).E.y);
  const cost = (phi) => {
    const { E, e } = circ.at(phi);
    const f = W.clone().sub(E).normalize(); const r = medial(e, circ.n, side);
    const w = wristAngles(f, r, q, side, CONFORT), hard = wristAngles(f, r, q, side);
    // capture de mouvement : le coude de la personne filmée sert de guide (le bras de l'avatar est plus court)
    const near = hint ? ((E.distanceTo(hint)) * 100) ** 2 * 3 : 0;
    // poignet au-delà de ses butées : très coûteux (on ne « casse » pas le poignet) ; un coude qui se lève l'est moins
    let c = near + 0.3 * (w.twistOver ** 2 + w.swingOver ** 2) + 6 * (hard.twistOver ** 2 + hard.swingOver ** 2) + (hint ? 0.005 : 0.03) * (phi / D) ** 2;
    if (coude > 0) c += coude * ((E.y - (S.y - 0.05)) * 600) ** 2; // coude levé demandé : vers la hauteur de l'épaule
    // coude qui monte vers l'épaule : rare. Seulement au-dessus de ce que la main impose (le plus bas possible + 4 cm)
    const top = hint ? S.y + 0.03 : Math.max(S.y - 0.1 + coude * 0.1, minY + 0.04);
    if (E.y > top) c += ((E.y - top) * 400) ** 2; // coude levé : possible quand la main l'exige (ex. doigts vers le bas devant la poitrine)
    // jamais au-dessus de l'épaule (sauf coude levé demandé ou capture) : là, un poignet un peu forcé vaut mieux
    const roof = hint ? S.y + 0.03 : S.y - 0.03 + coude * 0.06; if (E.y > roof) c += ((E.y - roof) * 3000) ** 2;
    // un coude bas fatigue moins : à confort égal du poignet, le corps garde le coude en bas (pas pour un coude levé demandé)
    if (!hint) c += (1 - coude) * 2600 * Math.max(0, E.y - Math.max(S.y - 0.3, minY));
    // le coude ne passe pas devant le milieu du corps (devant le cou, le visage)
    const mid = E.x * sideSign(side); if (mid > -0.07) c += ((mid + 0.07) * 900) ** 2;
    const out = -E.x * sideSign(side) - 0.36 - coude * 0.12; if (out > 0) c += (out * 1500) ** 2; // coude très écarté du corps
    const inward = E.x * sideSign(side); // > 0 : le coude passe vers le milieu du corps
    if (inward > -0.12 && E.z < 0.1 && E.y > S.y - 0.45) c += ((inward + 0.12) * 300) ** 2;
    return c;
  };
  let best = 0, bc = cost(0);
  for (let k = -9; k <= 9; k++) { const p = k * 10 * D, c = cost(p); if (c < bc) { bc = c; best = p; } }
  for (let k = -9; k <= 9; k++) { const p = best + k * D, c = cost(p); if (c < bc) { bc = c; best = p; } }
  return best;
}
