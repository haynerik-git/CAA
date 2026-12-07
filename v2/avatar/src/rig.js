/**
 * Personnage réaliste (modèle 3D articulé, format glTF) piloté par les mêmes poses que l'avatar dessiné :
 * position et orientation de chaque main, forme des doigts, visage. Le modèle vient de la bibliothèque
 * Microsoft Rocketbox (licence MIT, voir modele/LICENSE-Rocketbox.txt) ; os « Bip01_… » de 3ds Max Biped,
 * expressions du visage au standard ARKit.
 *
 * Le modèle est placé dans l'espace de l'avatar dessiné (épaules à y = 0.405, en mètres, face à l'enfant) :
 * les endroits du corps restent les mêmes, ceux du visage sont recalés sur la tête du modèle (faceMap).
 */
import { Group, Matrix4, Quaternion, Vector3 } from 'three';
import { LIEUX } from './signs.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const V = (a = 0, b = 0, c = 0) => new Vector3(a, b, c);
const D2R = Math.PI / 180;
const basis = (x, y, z) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
const rot = (axis, a) => new Quaternion().setFromAxisAngle(axis, a);
const AX = { x: V(1, 0, 0), y: V(0, 1, 0), z: V(0, 0, 1) };
const SIDE = { d: 'R', g: 'L' };

/* tête du dessin (avatar.js) : centre et rayons, pour recaler les endroits du visage */
const HEAD_C = V(0, 0.64, 0), HEAD_R = V(0.13, 0.135, 0.125);

export async function loadRig(url) {
  const gltf = await new GLTFLoader().loadAsync(url);
  return new Rig(gltf.scene);
}

export class Rig {
  constructor(scene) {
    this.root = new Group(); this.model = scene; this.root.add(scene);
    scene.scale.setScalar(0.01); // centimètres -> mètres
    this.bones = {}; this.meshes = [];
    scene.traverse((n) => {
      if (n.isBone) this.bones[n.name] = n;
      if (n.isMesh) { n.frustumCulled = false; this.meshes.push(n); if (n.morphTargetDictionary) this.face = n; }
    });
    this.rest = {}; for (const [k, b] of Object.entries(this.bones)) this.rest[k] = b.quaternion.clone();
    scene.updateMatrixWorld(true);
    const P = (n) => this.bones[n].getWorldPosition(V());
    // épaules à la hauteur de celles du dessin
    const shY = P('Bip01_R_UpperArm').y; this.root.position.y = 0.405 - shY; this.root.updateMatrixWorld(true);
    this.upper = P('Bip01_R_UpperArm').distanceTo(P('Bip01_R_Forearm'));
    this.fore = P('Bip01_R_Forearm').distanceTo(P('Bip01_R_Hand'));
    this.palmC = P('Bip01_R_Hand').distanceTo(P('Bip01_R_Finger2')) * 0.5;
    // tête du modèle : boîte des sommets au-dessus du cou (mesurée une fois)
    this.headC = V(0, 0.607, 0.021); this.headR = V(0.076, 0.105, 0.098);
    const eyes = P('Bip01_REye').add(P('Bip01_LEye')).multiplyScalar(0.5); this.headC.y = eyes.y - 0.002; this.headC.z = eyes.z - 0.054;
    this.morph = this.face ? this.face.morphTargetDictionary : {};
    this.measureFace(P);
    this.cur = { smile: 0.3 };
  }

  /**
   * Repères du visage mesurés sur le modèle (sommets de la tête au repos) : pour chaque endroit du visage
   * des gestes (menton, bouche, joue…), où poser le milieu de la paume sur ce personnage.
   */
  measureFace(P) {
    const m = this.face; if (!m) { this.anchors = []; return; }
    const pos = m.geometry.attributes.position, v = V(), pts = [];
    m.updateMatrixWorld(true);
    for (let i = 0; i < pos.count; i++) { m.getVertexPosition(i, v); pts.push(v.clone().applyMatrix4(m.matrixWorld)); }
    // (les points sont déjà dans l'espace de l'avatar : root est dans la scène à l'origine)
    const near = (x, y, r = 0.008) => pts.filter((p) => Math.abs(p.x - x) < r && Math.abs(p.y - y) < r);
    const surfZ = (x, y) => { const l = near(x, y); return l.length ? Math.max(...l.map((p) => p.z)) : 0; };
    const eye = P('Bip01_REye').add(P('Bip01_LEye')).multiplyScalar(0.5);
    const nose = pts.filter((p) => Math.abs(p.x) < 0.008 && p.y < eye.y && p.y > eye.y - 0.07).reduce((a, p) => (p.z > a.z ? p : a));
    const halfW = Math.max(...pts.filter((p) => Math.abs(p.y - eye.y) < 0.01 && p.z < eye.z).map((p) => Math.abs(p.x)));
    const topY = Math.max(...pts.map((p) => p.y)), neck = P('Bip01_Neck');
    const mouthY = nose.y - 0.03, chinY = nose.y - 0.062, browY = eye.y + 0.045, cheekY = nose.y - 0.004;
    const R = { // milieu de la paume, main droite (x < 0)
      nez: V(0, nose.y, nose.z + 0.026), bouche: V(0, mouthY, surfZ(0, mouthY) + 0.028), menton: V(0, chinY, surfZ(0, chinY) + 0.03),
      cou: V(0, neck.y + 0.02, surfZ(0, chinY) - 0.02), joue: V(-0.046, cheekY, surfZ(-0.046, cheekY) + 0.024),
      yeux: V(-0.03, eye.y, eye.z + 0.045), tempe: V(-halfW - 0.02, eye.y + 0.012, eye.z - 0.05), front: V(0, browY, surfZ(0, browY) + 0.028),
      tete: V(0, topY + 0.024, eye.z - 0.06), oreille: V(-halfW - 0.024, eye.y - 0.018, eye.z - 0.075), 'devant visage': V(0, nose.y, nose.z + 0.14),
    };
    this.anchors = [];
    for (const [k, r] of Object.entries(R)) {
      const c = V(...LIEUX[k]); this.anchors.push({ c, r });
      if (c.x) this.anchors.push({ c: V(-c.x, c.y, c.z), r: V(-r.x, r.y, r.z) });
    }
  }

  /**
   * Un point de l'espace du dessin -> le même endroit sur le modèle. Déformation continue (fonctions radiales
   * gaussiennes, ~6 cm) : exacte sur chaque repère du visage, douce entre eux, nulle loin du visage. Pas de palier :
   * une main qui traverse la zone du visage garde une trajectoire lisse.
   */
  faceMap(p) {
    if (!this.anchors.length) return p.clone();
    if (!this.rbf) { // correction exacte aux repères, après la mise à l'échelle de la tête
      const res = this.anchors.map((a) => ({ c: a.c, r: a.r.clone().sub(this.headScale(a.c)).add(a.c) }));
      this.rbf = solveRBF(res, 0.07);
    }
    const q = this.headScale(p), { c, w, s2 } = this.rbf;
    for (let i = 0; i < c.length; i++) q.addScaledVector(w[i], Math.exp(-p.distanceToSquared(c[i]) / s2));
    return q;
  }
  /** Zone de la tête du dessin mise à l'échelle de la tête du modèle (plus petite, plus basse), en fondu sous le cou. */
  headScale(p) {
    const u = Math.max(0, Math.min(1, (p.y - 0.33) / 0.27)), w = u * u * u * (u * (6 * u - 15) + 10); // fondu large et très doux
    if (!w) return p.clone();
    const r = this.headR, R = HEAD_R;
    const f = V((p.x - HEAD_C.x) * r.x / R.x, (p.y - HEAD_C.y) * r.y / R.y, (p.z - HEAD_C.z) * r.z / R.z).add(this.headC);
    return p.clone().lerp(f, w);
  }
  shoulder(side) { return this.bones[`Bip01_${SIDE[side]}_UpperArm`].getWorldPosition(V()); }

  setWorld(bone, q) { // orientation voulue dans le monde -> rotation locale de l'os
    bone.parent.updateWorldMatrix(true, false);
    const pq = bone.parent.getWorldQuaternion(new Quaternion());
    bone.quaternion.copy(pq.invert().multiply(q)); bone.updateMatrixWorld(true);
  }

  /** Bras : épaule S, coude E, poignet W, main q (repère avatar : y doigts, z paume), forme des doigts. */
  arm(side, S, E, W, q, shape) {
    const s = SIDE[side], B = (n) => this.bones[`Bip01_${s}_${n}`];
    const up = E.clone().sub(S).normalize(), fo = W.clone().sub(E).normalize();
    let hinge = V().crossVectors(E.clone().sub(S), W.clone().sub(E));
    if (hinge.lengthSq() < 1e-8) hinge = this.lastHinge?.[side] || V(0, 0, 1); hinge.normalize().negate();
    (this.lastHinge ||= {})[side] = hinge.clone().negate();
    const zU = hinge.clone().sub(up.clone().multiplyScalar(hinge.dot(up))).normalize();
    this.setWorld(B('UpperArm'), basis(up, V().crossVectors(zU, up), zU));
    const zF = hinge.clone().sub(fo.clone().multiplyScalar(hinge.dot(fo))).normalize();
    const qF0 = basis(fo, V().crossVectors(zF, fo), zF);
    // main : os x = doigts, y = paume, z = côté du pouce (droite) / opposé (gauche) = x de l'avatar
    const hx = V(0, 1, 0).applyQuaternion(q), hy = V(0, 0, 1).applyQuaternion(q), hz = V(1, 0, 0).applyQuaternion(q);
    const qH = basis(hx, hy, hz);
    // la moitié de la rotation de l'avant-bras est portée par l'avant-bras (sinon le poignet se tord)
    const rel = qF0.clone().invert().multiply(qH);
    const tw = new Quaternion(rel.x, 0, 0, rel.w).normalize();
    this.setWorld(B('Forearm'), qF0.clone().multiply(new Quaternion().slerp(tw, 0.5)));
    this.setWorld(B('Hand'), qH);
    this.fingers(side, shape, hx, hy, side === 'd' ? hz : hz.clone().negate());
  }

  /** Doigts : [base, milieu, bout] en degrés (0 = tendu), écart, pouce [écart, opposition, rotation, plié 1, plié 2]. */
  fingers(side, sh, hx, hy, T) {
    const s = SIDE[side], k = side === 'd' ? 1 : -1;
    const SPLAY = [[-3, -14], [0, -3], [2, 8], [5, 18]];
    for (let i = 0; i < 4; i++) {
      const n = i + 1, [a, b, c] = sh.d[i];
      const sp = sh.sp ? sh.sp[i] : SPLAY[i][0] + (SPLAY[i][1] - SPLAY[i][0]) * (sh.ecart || 0);
      const set = (name, ang, spl = 0) => { const bo = this.bones[name]; if (!bo) return;
        bo.quaternion.copy(this.restStraight(name)).multiply(rot(AX.z, ang * D2R)).multiply(rot(AX.y, -sp * D2R * spl)); };
      set(`Bip01_${s}_Finger${n}`, a, 1); set(`Bip01_${s}_Finger${n}1`, b); set(`Bip01_${s}_Finger${n}2`, c);
    }
    // pouce : placé dans le repère de la main (le modèle a le pouce tourné vers le poignet au repos).
    // écart (ab) : de long de l'index (12) à bien écarté (-40) ; opposition (op) : vers la paume.
    const [ab, op, tw, f1, f2] = sh.pouce;
    const t0 = this.bones[`Bip01_${s}_Finger0`], t1 = this.bones[`Bip01_${s}_Finger01`], t2 = this.bones[`Bip01_${s}_Finger02`];
    if (t0 && hx) {
      const al = Math.max(8, Math.min(80, 28 - ab)) * D2R, be = Math.max(-5, Math.min(60, op)) * 0.9 * D2R;
      let dir = hx.clone().multiplyScalar(Math.cos(al)).add(T.clone().multiplyScalar(Math.sin(al))).normalize();
      dir = dir.multiplyScalar(Math.cos(be)).add(hy.clone().multiplyScalar(Math.sin(be))).normalize();
      // pliure du pouce : vers la paume et le petit doigt ; rotation de la pulpe (tw) autour du pouce
      let y = hy.clone().multiplyScalar(0.8).sub(T.clone().multiplyScalar(0.6)); y.sub(dir.clone().multiplyScalar(y.dot(dir))).normalize();
      y.applyQuaternion(rot(dir, (tw + 80) * 0.5 * D2R));
      this.setWorld(t0, basis(dir, y, V().crossVectors(dir, y)));
    }
    if (t1) t1.quaternion.copy(this.rest[t1.name]).multiply(rot(AX.z, f1 * D2R));
    if (t2) t2.quaternion.copy(this.rest[t2.name]).multiply(rot(AX.z, f2 * D2R));
  }
  /** Os d'un doigt au repos, « déplié » : le modèle est livré doigts un peu pliés. */
  restStraight(name) { return this.rest[name]; }

  /** Visage : f = { brow, frown, mouth, puff, nod, shake, tilt, closed }, blink 0..1, regard (yaw, pitch), buste. */
  pose(f, blink, gaze, yaw) {
    const m = this.face, M = this.morph; const set = (n, v) => { if (m && M[n] !== undefined) m.morphTargetInfluences[M[n]] = v; };
    const sm = f.mouth === 'smile' ? 1 : 0; // sourire doux (au repos aussi : l'avatar est accueillant)
    set('MouthSmileLeft', sm * 0.55); set('MouthSmileRight', sm * 0.55); set('LipCornerPuller', sm * 0.35); set('CheekSquintLeft', sm * 0.25); set('CheekSquintRight', sm * 0.25);
    set('BrowInnerUp', f.brow); set('BrowOuterUpLeft', f.brow * 0.8); set('BrowOuterUpRight', f.brow * 0.8);
    set('BrowDownLeft', f.frown); set('BrowDownRight', f.frown);
    set('CheekPuff', f.puff); set('CheekPuffer', f.puff * 0.8);
    set('MouthFunnel', f.mouth === 'o' ? 0.7 : 0); set('MouthPucker', f.mouth === 'o' ? 0.3 : 0);
    const tg = f.tongue || 0; // langue tirée : la bouche s'ouvre un peu, la langue sort
    set('JawOpen', Math.max(f.mouth === 'open' ? 0.45 * (1 - tg) : f.mouth === 'o' ? 0.12 : 0, 0.3 * tg));
    set('TongueOut', tg); // bout de langue visible seulement (le modèle n'en a pas plus)
    const shut = Math.max(1 - blink, f.closed * 0.95); set('EyeBlinkLeft', shut); set('EyeBlinkRight', shut);
    // buste (rotation autour de l'axe vertical), tête qui compense et regarde un peu la main
    const sp = this.bones.Bip01_Spine1 || this.bones.Bip01_Spine;
    if (sp) sp.quaternion.copy(this.rest[sp.name]).multiply(rot(AX.x, yaw));
    const h = this.bones.Bip01_Head;
    if (h) h.quaternion.copy(this.rest.Bip01_Head).multiply(rot(AX.x, f.shake - yaw + gaze[0])).multiply(rot(AX.z, -(f.nod + gaze[1]))).multiply(rot(AX.y, -f.tilt));
    // les yeux suivent un peu la main (pas quand ils se ferment : le globe passerait à travers la paupière)
    const open = 1 - Math.min(1, shut * 1.5);
    for (const e of ['Bip01_REye', 'Bip01_LEye']) { const b = this.bones[e]; if (b) b.quaternion.copy(this.rest[e]).multiply(rot(AX.y, -gaze[0] * 1.2 * open)); }
    this.root.updateMatrixWorld(true);
  }
}

/** Poids des fonctions radiales pour que chaque repère c_i soit envoyé exactement sur r_i. */
function solveRBF(anchors, sigma) {
  const c = anchors.map((a) => a.c), n = c.length, s2 = sigma * sigma;
  const M = c.map((ci) => c.map((cj) => Math.exp(-ci.distanceToSquared(cj) / s2)));
  for (let i = 0; i < n; i++) M[i][i] += 1e-6;
  const rhs = anchors.map((a) => [a.r.x - a.c.x, a.r.y - a.c.y, a.r.z - a.c.z]);
  // élimination de Gauss (petit système : une vingtaine de repères)
  for (let k = 0; k < n; k++) {
    let piv = k; for (let i = k + 1; i < n; i++) if (Math.abs(M[i][k]) > Math.abs(M[piv][k])) piv = i;
    [M[k], M[piv]] = [M[piv], M[k]]; [rhs[k], rhs[piv]] = [rhs[piv], rhs[k]];
    for (let i = k + 1; i < n; i++) { const f = M[i][k] / M[k][k]; for (let j = k; j < n; j++) M[i][j] -= f * M[k][j]; for (let j = 0; j < 3; j++) rhs[i][j] -= f * rhs[k][j]; }
  }
  const x = Array.from({ length: n }, () => [0, 0, 0]);
  for (let i = n - 1; i >= 0; i--) for (let j = 0; j < 3; j++) { let t = rhs[i][j]; for (let k = i + 1; k < n; k++) t -= M[i][k] * x[k][j]; x[i][j] = t / M[i][i]; }
  return { c, s2, w: x.map((v) => V(...v)) };
}
