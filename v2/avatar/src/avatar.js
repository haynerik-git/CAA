/**
 * Avatar 3D qui signe : un enfant dessiné en volumes simples (pas de modèle à télécharger),
 * avec des mains à cinq doigts articulés, des bras qui suivent les mains, et un visage
 * (sourcils, bouche, joues, mouvements de tête).
 *
 *   import { Avatar, parseSigns } from '/avatar/avatar.js';
 *   const { signs } = parseSigns(await (await fetch('/avatar/signes.csv')).text());
 *   const av = new Avatar(element);  await av.play(signs.get('helicoptere'), 1);
 *
 * Repère : x vers la gauche du personnage, y vers le haut, z vers celui qui regarde.
 * Le personnage fait face à l'enfant : sa main droite apparaît à gauche de l'écran, comme
 * quand quelqu'un signe en face de lui.
 */
import {
  CapsuleGeometry, Color, CylinderGeometry, DirectionalLight, Group, HemisphereLight, Matrix4, Mesh, MeshStandardMaterial,
  PerspectiveCamera, Quaternion, Scene, SphereGeometry, TorusGeometry, Vector3, WebGLRenderer, CircleGeometry, MeshBasicMaterial,
} from 'three';
import { DIRS, FORMES, LIEUX, norm, parseSigns, VOCAB, doigtsForme, DOIGT_POS, POUCE_POS, motCles } from './signs.js';
import { bestElbow, clampWrist, elbowCircle, medial } from './anatomie.js';
import { armHits, armsOverlap, pushOut, volumes } from './corps.js';
import { loadRig } from './rig.js';

export { parseSigns, VOCAB, norm, FORMES, DOIGT_POS, POUCE_POS, motCles };

const V = (a = 0, b = 0, c = 0) => new Vector3(a, b, c);
/** départ et arrivée en douceur (« minimum jerk », comme un geste humain) */
const ease = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (10 - 15 * u + 6 * u * u));
const lerp = (a, b, t) => a + (b - a) * t;
const D2R = Math.PI / 180;

/* ---------- matériaux ---------- */
const mat = (color, extra = {}) => new MeshStandardMaterial({ color: new Color(color), roughness: 0.75, metalness: 0, ...extra });
const M = {
  peau: mat('#f3c9a4'), peau2: mat('#e9b48d'), pull: mat('#2b4f9c'), pull2: mat('#24447f'), cheveux: mat('#5a341b', { roughness: 0.9 }),
  oeil: mat('#1d1b1f', { roughness: 0.3 }), blanc: new MeshBasicMaterial({ color: '#ffffff' }), bouche: mat('#7a2e26'), bouche2: mat('#4a1612'),
  joue: new MeshBasicMaterial({ color: '#f29a9a', transparent: true, opacity: 0.45, depthWrite: false }), col: mat('#f6f2ea'), ongle: mat('#f7d9c4'),
};

function seg(r, len, material) {
  // capsule de longueur totale `len`, de y=0 à y=len
  const m = new Mesh(new CapsuleGeometry(r, Math.max(0.001, len - 2 * r), 6, 14), material);
  m.position.y = len / 2; return m;
}

/* ---------- main ---------- */
const FINGERS = [ // x, y de la base ; longueurs des phalanges ; rayon
  { x: 0.026, y: 0.083, L: [0.034, 0.023, 0.019], r: 0.0088 },
  { x: 0.009, y: 0.088, L: [0.037, 0.025, 0.02], r: 0.0092 },
  { x: -0.009, y: 0.085, L: [0.034, 0.023, 0.019], r: 0.0088 },
  { x: -0.025, y: 0.078, L: [0.027, 0.019, 0.017], r: 0.0078 },
];
const SPLAY = [[-3, -14], [0, -3], [2, 8], [5, 18]]; // écart des doigts [serrés, écartés] en degrés
/** écart de chaque doigt : donné par la forme (sp, ex. doigts croisés du R) ou d'après « ecart » */
const splay = (s, i) => (s.sp ? s.sp[i] : lerp(SPLAY[i][0], SPLAY[i][1], s.ecart));

class Hand {
  constructor(left) {
    this.root = new Group(); // position = poignet, rotation = orientation de la main
    const mir = new Group(); if (left) mir.scale.x = -1; this.root.add(mir);
    const palm = new Mesh(new CapsuleGeometry(0.036, 0.034, 6, 16), M.peau); palm.scale.set(1, 1, 0.42); palm.position.y = 0.046; mir.add(palm);
    const heel = new Mesh(new SphereGeometry(0.03, 14, 10), M.peau); heel.scale.set(1.05, 0.8, 0.5); heel.position.set(0.006, 0.02, 0.002); mir.add(heel);
    this.fingers = FINGERS.map((f) => {
      const base = new Group(); base.position.set(f.x, f.y, 0); mir.add(base);
      const j = [base]; let parent = base;
      f.L.forEach((len, k) => {
        if (k > 0) { const g = new Group(); g.position.y = f.L[k - 1]; parent.add(g); j.push(g); parent = g; }
        parent.add(seg(f.r * (1 - k * 0.06), len + f.r * 0.6, M.peau));
      });
      const tip = new Group(); tip.position.y = f.L[2] + f.r * 0.4; parent.add(tip);
      const nail = new Mesh(new SphereGeometry(f.r * 0.7, 8, 6), M.ongle); nail.scale.set(1, 1.2, 0.35); nail.position.set(0, f.L[2] - f.r * 0.9, -f.r * 0.75); parent.add(nail);
      return { j, tip };
    });
    // pouce : base près du poignet, côté index
    const tb = new Group(); tb.position.set(0.028, 0.022, 0.01); mir.add(tb);
    const t0 = new Group(); tb.add(t0); t0.add(seg(0.0125, 0.042, M.peau));
    const t1 = new Group(); t1.position.y = 0.036; t0.add(t1); t1.add(seg(0.0105, 0.03, M.peau));
    const t2 = new Group(); t2.position.y = 0.026; t1.add(t2); t2.add(seg(0.0095, 0.025, M.peau));
    const tnail = new Mesh(new SphereGeometry(0.0068, 8, 6), M.ongle); tnail.scale.set(1, 1.2, 0.35); tnail.position.set(0, 0.016, -0.007); t2.add(tnail);
    this.thumb = { tb, t0, t1, t2 };
    this.shape = null;
  }
  /** shape : { d: [[base, milieu, bout] x4], ecart, pouce: [écart, opposition, rotation, plié1, plié2] } */
  setShape(s) {
    this.shape = s;
    this.fingers.forEach((f, i) => {
      const [a, b, c] = s.d[i];
      f.j[0].rotation.set(a * D2R, 0, splay(s, i) * D2R);
      f.j[1].rotation.set(b * D2R, 0, 0); f.j[2].rotation.set(c * D2R, 0, 0);
    });
    const [ab, op, tw, f1, f2] = s.pouce;
    // repos du pouce : vers le haut et un peu en dehors, tourné de façon à se plier vers la paume
    this.thumb.tb.rotation.set((8 + op) * D2R, tw * D2R, (-15 + ab) * D2R, 'ZXY');
    this.thumb.t1.rotation.set(f1 * D2R, 0, 0); this.thumb.t2.rotation.set(f2 * D2R, 0, 0);
  }
}

/* ---------- formes : interpolation ---------- */
const shapeOf = (k) => FORMES[k] || doigtsForme(k) || FORMES.plate;
function mixShape(a, b, t) {
  return { d: a.d.map((f, i) => f.map((v, j) => lerp(v, b.d[i][j], t))), ecart: lerp(a.ecart, b.ecart, t),
    sp: a.sp || b.sp ? [0, 1, 2, 3].map((i) => lerp(splay(a, i), splay(b, i), t)) : undefined, pouce: a.pouce.map((v, i) => lerp(v, b.pouce[i], t)) };
}

/* ---------- le personnage ---------- */
const SHOULDER = { d: V(-0.165, 0.405, -0.005), g: V(0.165, 0.405, -0.005) };
const UPPER = 0.215, FORE = 0.205;
const POLE = { d: V(-0.75, -1, -0.35).normalize(), g: V(0.75, -1, -0.35).normalize() };

function buildBody(scene) {
  const body = new Group(); scene.add(body);
  const torso = new Mesh(new CylinderGeometry(0.165, 0.15, 0.4, 28), M.pull); torso.scale.z = 0.58; torso.position.y = 0.2; body.add(torso);
  const top = new Mesh(new SphereGeometry(0.165, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), M.pull); top.scale.set(1, 0.32, 0.58); top.position.y = 0.4; body.add(top);
  const col = new Mesh(new CylinderGeometry(0.055, 0.06, 0.03, 20), M.col); col.position.y = 0.445; body.add(col);
  const neck = new Mesh(new CylinderGeometry(0.042, 0.046, 0.09, 16), M.peau); neck.position.y = 0.48; body.add(neck);
  const shoulders = {};
  for (const s of ['d', 'g']) { const sh = new Mesh(new SphereGeometry(0.05, 18, 12), M.pull); sh.position.copy(SHOULDER[s]); body.add(sh); shoulders[s] = sh; }

  // tête
  const head = new Group(); head.position.set(0, 0.64, 0); body.add(head);
  const skull = new Mesh(new SphereGeometry(0.13, 40, 28), M.peau); skull.scale.set(1, 1.04, 0.96); head.add(skull);
  // cheveux : une calotte qui couvre le dessus et l'arrière de la tête, front dégagé
  const hair = new Mesh(new SphereGeometry(0.138, 40, 24, 0, Math.PI * 2, 0, 1.75), M.cheveux); hair.scale.set(1, 1.04, 0.97); hair.rotation.x = -0.95; hair.position.set(0, 0.008, -0.006); head.add(hair);
  const fringe = new Mesh(new SphereGeometry(0.06, 20, 10), M.cheveux); fringe.scale.set(1.5, 0.45, 0.6); fringe.position.set(-0.025, 0.088, 0.09); fringe.rotation.z = 0.25; head.add(fringe);
  for (const x of [-1, 1]) { const ear = new Mesh(new SphereGeometry(0.03, 14, 10), M.peau2); ear.scale.set(0.45, 1, 0.75); ear.position.set(x * 0.128, -0.005, -0.005); head.add(ear); }
  const nose = new Mesh(new SphereGeometry(0.014, 14, 10), M.peau2); nose.scale.set(1.1, 0.9, 0.9); nose.position.set(0, -0.012, 0.128); head.add(nose);

  const face = { head, eyes: [], brows: [], cheeks: [], puffs: [], mouth: {}, shoulders };
  for (const x of [-1, 1]) {
    const eye = new Group(); eye.position.set(x * 0.046, 0.014, 0.112); head.add(eye);
    const ball = new Mesh(new SphereGeometry(0.0165, 16, 12), M.oeil); ball.scale.z = 0.6; eye.add(ball);
    const hl = new Mesh(new SphereGeometry(0.0048, 8, 6), M.blanc); hl.position.set(0.005, 0.006, 0.009); eye.add(hl);
    face.eyes.push(eye);
    const brow = new Group(); brow.position.set(x * 0.047, 0.05, 0.116); head.add(brow);
    const bm = new Mesh(new CapsuleGeometry(0.0055, 0.024, 4, 8), M.cheveux); bm.rotation.z = Math.PI / 2; brow.add(bm); brow.userData.x = x;
    face.brows.push(brow);
    const ck = new Mesh(new CircleGeometry(0.02, 20), M.joue); ck.position.set(x * 0.074, -0.034, 0.108); ck.rotation.y = x * 0.55; head.add(ck); face.cheeks.push(ck);
    const pf = new Mesh(new SphereGeometry(0.032, 18, 12), M.peau); pf.position.set(x * 0.07, -0.05, 0.075); pf.scale.setScalar(0.01); head.add(pf); face.puffs.push(pf);
  }
  const mouth = new Group(); mouth.position.set(0, -0.056, 0.119); head.add(mouth);
  const smile = new Mesh(new TorusGeometry(0.022, 0.0045, 8, 24, Math.PI), M.bouche); smile.rotation.z = Math.PI; smile.position.y = 0.012; mouth.add(smile);
  const flat = new Mesh(new CapsuleGeometry(0.0045, 0.022, 4, 8), M.bouche); flat.rotation.z = Math.PI / 2; mouth.add(flat);
  const o = new Group(); o.add(new Mesh(new TorusGeometry(0.011, 0.0045, 8, 20), M.bouche)); const oin = new Mesh(new CircleGeometry(0.011, 16), M.bouche2); oin.position.z = -0.002; o.add(oin); mouth.add(o);
  const open = new Mesh(new SphereGeometry(0.02, 16, 10), M.bouche2); open.scale.set(1.1, 0.75, 0.3); open.position.y = -0.002; mouth.add(open);
  // langue (tirée) : petite capsule rose qui sort de la bouche ouverte
  const tongue = new Mesh(new CapsuleGeometry(0.0115, 0.016, 6, 12), new MeshStandardMaterial({ color: '#e86f86', roughness: 0.6 }));
  tongue.rotation.x = Math.PI / 2; tongue.scale.set(1.25, 1, 0.55); tongue.position.set(0, -0.006, 0.004); tongue.visible = false; mouth.add(tongue);
  face.mouth = { group: mouth, smile, flat, o, open, tongue };
  return { body, face };
}

/* ---------- petite fille : pull rose pastel, cheveux plus clairs, mèches longues, deux couettes et un nœud ---------- */
function dressFille(scene, head) {
  const pull = mat('#f49ac1'), pull2 = mat('#e57fab'), cheveux = mat('#8a4b2a', { roughness: 0.9 }), col = mat('#fff4f8'), noeud = mat('#7fd3c3', { roughness: 0.5 });
  const swap = new Map([[M.pull, pull], [M.pull2, pull2], [M.cheveux, cheveux], [M.col, col]]);
  scene.traverse((o) => { if (o.isMesh && swap.has(o.material)) o.material = swap.get(o.material); });
  // cheveux longs derrière la tête, jusqu'aux épaules
  const back = new Mesh(new SphereGeometry(0.14, 32, 20), cheveux); back.scale.set(1.02, 1.05, 0.68); back.position.set(0, -0.02, -0.075); head.add(back);
  // mèches de côté qui encadrent le visage
  for (const x of [-1, 1]) {
    const m = new Mesh(new CapsuleGeometry(0.026, 0.06, 6, 12), cheveux); m.position.set(x * 0.122, 0.0, 0.01); m.rotation.z = x * 0.12; head.add(m);
    // couettes : une boule de cheveux de chaque côté, attachée par un élastique
    const c = new Group(); c.position.set(x * 0.13, 0.0, -0.05); c.rotation.z = x * 0.45; head.add(c);
    const q = new Mesh(new CapsuleGeometry(0.042, 0.08, 6, 14), cheveux); q.position.set(0, -0.075, 0); c.add(q);
    const el = new Mesh(new TorusGeometry(0.024, 0.009, 8, 18), noeud); el.rotation.x = Math.PI / 2; el.position.set(0, -0.012, 0); c.add(el);
  }
  // frange plus large
  const fr = new Mesh(new SphereGeometry(0.07, 22, 12), cheveux); fr.scale.set(1.6, 0.42, 0.55); fr.position.set(0, 0.09, 0.085); head.add(fr);
  // nœud sur le dessus de la tête
  const n = new Group(); n.position.set(0.06, 0.12, 0.04); n.rotation.z = -0.35; head.add(n);
  for (const x of [-1, 1]) { const a = new Mesh(new SphereGeometry(0.022, 14, 10), noeud); a.scale.set(1.4, 0.8, 0.5); a.position.x = x * 0.024; n.add(a); }
  const k = new Mesh(new SphereGeometry(0.011, 10, 8), noeud); n.add(k);
}

/* ---------- résolution d'une étape en pose de main ---------- */
const sideSign = (s) => (s === 'd' ? 1 : -1); // dedans = vers +x pour la main droite
function dirVec(list, side, mirror) {
  const v = V();
  for (let w of list) {
    if (mirror && (w === 'gauche' || w === 'droite')) w = w === 'gauche' ? 'droite' : 'gauche';
    const d = DIRS[w];
    if (d === 'in') v.x += sideSign(side); else if (d === 'out') v.x -= sideSign(side); else v.add(V(...d));
  }
  return v.lengthSq() ? v.normalize() : null;
}
function basisQuat(fingers, palm) {
  const y = fingers.clone().normalize();
  let z = palm.clone().sub(y.clone().multiplyScalar(palm.dot(y)));
  if (z.lengthSq() < 1e-4) z = Math.abs(y.z) < 0.9 ? V(0, 0, 1).sub(y.clone().multiplyScalar(y.z)) : V(0, 1, 0).sub(y.clone().multiplyScalar(y.y));
  z.normalize(); const x = new Vector3().crossVectors(y, z);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
}
/** Repère de la main : doigts (y), paume (z). */
const axes = (q) => ({ y: V(0, 1, 0).applyQuaternion(q), z: V(0, 0, 1).applyQuaternion(q), x: V(1, 0, 0).applyQuaternion(q) });
const PALM_C = 0.046, PALM_T = 0.016; // milieu de la paume depuis le poignet, demi-épaisseur

function lieuPos(name, side) { const p = LIEUX[name] || LIEUX.neutre; return V(side === 'd' ? p[0] : -p[0], p[1], p[2]); }
function applyDecal(pos, decal, side, mirror) {
  for (let w of decal || []) {
    if (mirror && (w === 'gauche' || w === 'droite')) w = w === 'gauche' ? 'droite' : 'gauche';
    if (w === 'centre') pos.x = 0;
    else if (w === 'in') pos.x += 0.07 * sideSign(side);
    else if (w === 'dedans') pos.x += 0.07 * sideSign(side);
    else if (w === 'dehors') pos.x -= 0.07 * sideSign(side);
    else if (w === 'contact') { /* déjà au contact */ }
    else {
      const t = { haut: [0, 0.07, 0], bas: [0, -0.07, 0], avant: [0, 0, 0.07], loin: [0, 0, 0.14], proche: [0, 0, -0.06], pres: [0, 0, -0.06],
        gauche: [0.07, 0, 0], droite: [-0.07, 0, 0], 'au dessus': [0, 0.06, 0], dessus: [0, 0.06, 0], dessous: [0, -0.06, 0] }[w];
      if (t) pos.add(V(...t));
    }
  }
  return pos;
}
/** Directions par défaut selon le lieu (si la ligne ne les donne pas). */
function defaultDirs(h, side) {
  const face = ['menton', 'bouche', 'nez', 'joue', 'yeux', 'tempe', 'front', 'oreille', 'cou'].includes(h.lieu);
  if (h.lieu === 'repos') return { doigts: ['bas'], paume: ['dedans'] };
  if (h.lieu === 'tete') return { doigts: ['dedans'], paume: ['bas'] };
  if (face || h.lieu === 'poitrine' || h.lieu === 'ventre' || h.lieu === 'epaule') return { doigts: ['haut'], paume: ['soi'] };
  return { doigts: ['haut', 'avant'], paume: ['dedans'] };
}

/* ---------- l'avatar ---------- */
export class Avatar {
  constructor(el, { background = null, modele = null, style = 'garcon' } = {}) {
    this.el = el;
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;touch-action:none';
    el.appendChild(this.renderer.domElement);
    this.scene = new Scene(); if (background) this.scene.background = new Color(background);
    this.scene.add(new HemisphereLight('#ffffff', '#b9c4d8', 1.9));
    const key = new DirectionalLight('#ffffff', 1.6); key.position.set(0.6, 1.4, 2); this.scene.add(key);
    const rim = new DirectionalLight('#dbe7ff', 0.7); rim.position.set(-1.2, 1, -1); this.scene.add(rim);
    this.camera = new PerspectiveCamera(36, 4 / 3, 0.05, 10);
    this.view = 0; this.zoom = 1;
    const { body, face } = buildBody(this.scene); this.body = body; this.face = face;
    this.hands = {}; this.arms = {}; this.phi = { d: 0, g: 0 }; this.shOff = { d: V(), g: V() }; this.last = {};
    for (const s of ['d', 'g']) {
      const h = new Hand(s === 'g'); this.scene.add(h.root); this.hands[s] = h;
      const up = new Mesh(new CapsuleGeometry(0.043, UPPER - 0.03, 6, 14), M.pull); const fo = new Mesh(new CapsuleGeometry(0.036, FORE - 0.02, 6, 14), M.pull);
      const cuff = new Mesh(new CylinderGeometry(0.036, 0.034, 0.02, 16), M.pull2);
      const elbow = new Mesh(new SphereGeometry(0.04, 14, 10), M.pull);
      const wrist = new Mesh(new SphereGeometry(0.022, 12, 8), M.peau);
      for (const m of [up, fo, cuff, elbow, wrist]) this.scene.add(m);
      this.arms[s] = { up, fo, cuff, elbow, wrist };
    }
    if (style === 'fille') dressFille(this.scene, this.face.head);
    // main « fantôme » pour calculer où se trouve l'autre main (bout des doigts…) sans toucher l'affichage
    this.scratch = { d: new Hand(false), g: new Hand(true) };
    this.rest = { d: this.restPose('d'), g: this.restPose('g') };
    this.pose = { d: this.rest.d, g: this.rest.g, face: { brow: 0, frown: 0, mouth: 'smile', puff: 0, nod: 0, shake: 0, tilt: 0, closed: 0 } };
    this.anim = null; this.t0 = performance.now(); this.raf = 0; this.alive = true;
    this.resize(); this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(el);
    this.idleUntil = 0; this.frame();
    // personnage réaliste (glTF) : le dessin reste affiché pendant le chargement, et si le modèle ne se charge pas
    if (modele) this.ready = loadRig(modele).then((r) => {
      if (this.disposed) return; this.rig = r; this.scene.add(r.root); this.body.visible = false;
      for (const s of ['d', 'g']) { this.hands[s].root.visible = false; for (const m of Object.values(this.arms[s])) m.visible = false; }
      this.wake(); return true;
    }).catch((e) => { console.warn('avatar : modèle 3D non chargé, personnage dessiné', e); return false; });
    // vue de côté : glisser le doigt horizontalement
    let drag = null; const c = this.renderer.domElement;
    c.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, v: this.view }; c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointermove', (e) => { if (drag) { this.setView(drag.v + (e.clientX - drag.x) * 0.4); } });
    const end = () => { drag = null; }; c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  }

  setView(deg) { this.view = Math.max(-75, Math.min(75, deg)); this.wake(); }
  /** Zoom (1 = tout le haut du corps) ; au-delà, la caméra se rapproche des mains. */
  setZoom(z) { this.zoom = Math.max(1, Math.min(4, z)); this.wake(); }
  resize() {
    const w = this.el.clientWidth || 4, h = this.el.clientHeight || 3;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h;
    // garder tout le haut du corps visible, même sur un écran haut et étroit
    this.camera.fov = this.camera.aspect < 1 ? 2 * Math.atan(Math.tan(18 * D2R) * 1.33 / this.camera.aspect) / D2R : 36;
    this.camera.updateProjectionMatrix(); this.wake();
  }

  restPose(side) { const h = { lieu: 'repos', forme: 'repos' }; return this.handPose(h, side, null, 0); }

  /** Pose (milieu de paume, orientation, forme) d'une main pour une ligne du CSV, sans mouvement. */
  handPose(h, side, other, u, prevShape) {
    const def = defaultDirs(h, side);
    const F = dirVec(h.doigts || def.doigts, side, h.miroir) || V(0, 1, 0);
    const P = dirVec(h.paume || def.paume, side, h.miroir) || V(0, 0, -1);
    const q = basisQuat(F, P); const ax = axes(q);
    let pc;
    if (h.autre && other) {
      const sh = this.scratch[side === 'd' ? 'g' : 'd']; const o = other; sh.setShape(o.shape);
      sh.root.position.copy(o.wrist); sh.root.quaternion.copy(o.q); sh.root.updateMatrixWorld(true);
      const oa = axes(o.q); const opc = o.wrist.clone().add(oa.y.clone().multiplyScalar(PALM_C));
      const gap = PALM_T * 2 + 0.006;
      if (h.autre === 'paume') pc = opc.add(oa.z.clone().multiplyScalar(gap));
      else if (h.autre === 'dos') pc = opc.add(oa.z.clone().multiplyScalar(-gap));
      else if (h.autre === 'poignet') pc = o.wrist.clone().add(oa.z.clone().multiplyScalar(-gap));
      else if (h.autre === 'coude') { // coude de l'autre bras (estimé : l'avant-bras prolonge la main) ; la paume se pose contre
        const E = o.wrist.clone().sub(oa.y.clone().multiplyScalar(FORE));
        pc = E.sub(ax.z.clone().multiplyScalar(0.035 + PALM_T));
      }
      else { // bout : le doigt le plus long tendu
        let best = null, bd = -1;
        for (const f of sh.fingers) { const p = f.tip.getWorldPosition(V()); const d = p.distanceTo(o.wrist); if (d > bd) { bd = d; best = p; } }
        pc = best;
        // la paume se pose sur le bout du doigt : on recule de l'épaisseur de la main
        pc.add(ax.z.clone().multiplyScalar(-PALM_T - 0.008));
      }
    } else {
      pc = lieuPos(h.lieu || 'neutre', side);
      // au contact d'une partie du corps : la paume (ou le dos) touche, pas le milieu de la main
    }
    applyDecal(pc, h.decal, side, h.miroir);
    const shape = h.forme ? shapeOf(h.forme) : (prevShape || shapeOf('plate'));
    const r = this.fromPalm(pc, q, shape, (h.decal || []).includes('coude') ? 1 : 0); r.coudeW = h.autre === 'coude' ? 1 : 0; r.contact = h.autre ? 1 : 0;
    return r;
  }
  fromPalm(pc, q, shape, coude = 0) {
    const ax = axes(q);
    const wrist = pc.clone().sub(ax.y.clone().multiplyScalar(PALM_C));
    return { wrist, q, shape, pc, coude };
  }

  /** Ajoute les mouvements d'une étape (u de 0 à 1). */
  move(pose, h, side, u, other) {
    let { pc, q, shape } = pose; pc = pc.clone(); q = q.clone();
    // « en alternance » : la seconde main (copie en miroir) fait le même mouvement décalé d'un demi-cycle
    const P = h.alterne && h.miroir ? Math.PI : 0;
    for (const m of h.mouvement || []) {
      const ax = axes(q);
      // nombre de fois propre au mouvement (m.n), sinon celui de l'étape
      const hh = m.n ? { ...h, reps: m.n } : h, reps = hh.reps || 1, S = m.inv ? -1 : 1; // S : sens inversé
      switch (m.type) {
        case 'tourner': { // les pales : un poignet ne fait pas de tours complets ; la main pivote à plat
          // d'un côté à l'autre pendant que la paume décrit un petit cercle (ce que font les signeurs)
          const n = hh.reps || 3; const a = 2 * Math.PI * n * u + P, k = Math.min(1, u * 6, (1 - u) * 6);
          q = new Quaternion().setFromAxisAngle(ax.z, S * 0.95 * Math.sin(a) * k).multiply(q);
          pc.add(ax.x.clone().multiplyScalar(0.03 * Math.cos(a) * k)).add(ax.y.clone().multiplyScalar(S * 0.03 * Math.sin(a) * k)); break;
        }
        case 'balancer': { const n = hh.reps || 2; q = new Quaternion().setFromAxisAngle(ax.z, S * 0.6 * Math.sin(2 * Math.PI * n * u + P)).multiply(q); break; }
        case 'secouer': { const n = hh.reps || 3; q = new Quaternion().setFromAxisAngle(ax.y, S * 0.7 * Math.sin(2 * Math.PI * n * u + P)).multiply(q); break; }
        case 'vibrer': { const n = (hh.reps || 1) * 8; pc.add(ax.x.clone().multiplyScalar(0.008 * Math.sin(2 * Math.PI * n * u + P))); break; }
        case 'tapoter': { const n = hh.reps || 2; pc.add(ax.z.clone().multiplyScalar(-0.045 * Math.abs(Math.sin(Math.PI * n * u + P / 2)))); break; }
        case 'cercle': { const n = hh.reps || 1; const a = 2 * Math.PI * n * u + P; pc.add(V(0.05 * Math.sin(a) * (side === 'd' ? -1 : 1), 0.05 * (Math.cos(a) - 1), 0)); break; }
        case 'basculer': { // comme un verre qu'on penche vers la bouche : le haut de la main part vers le visage
          q = new Quaternion().setFromAxisAngle(V(1, 0, 0), -S * 1.0 * ease(Math.max(0, (u - 0.25) / 0.75))).multiply(q); break;
        }
        case 'hocher': { const n = hh.reps || 2; q = new Quaternion().setFromAxisAngle(ax.x, S * 0.45 * Math.sin(Math.PI * n * u + P / 2) ** 2).multiply(q); break; }
        case 'tracer j': { // le petit doigt dessine un J : descente puis crochet vers le milieu du corps, la main tourne
          const a = ease(Math.min(1, u * 1.8)), b = ease(Math.max(0, (u - 0.45) / 0.55));
          pc.add(V(0.045 * b * sideSign(side), -0.07 * a + 0.03 * b, 0));
          q = new Quaternion().setFromAxisAngle(V(0, 1, 0), -1.2 * b * sideSign(side)).multiply(q); break;
        }
        case 'tracer z': { // un Z, tel que l'écrit le personnage : haut de gauche à droite, diagonale, bas de gauche à droite
          const P = [[0.045, 0.045], [-0.045, 0.045], [0.045, -0.045], [-0.045, -0.045]];
          const k = Math.min(2.999, ease(u) * 3), i = Math.floor(k), f = k - i;
          pc.add(V(lerp(P[i][0], P[i + 1][0], f), lerp(P[i][1], P[i + 1][1], f), 0)); break;
        }
        case 'zigzag': { const n = hh.reps || 3; pc.add(V(0.04 * Math.sin(2 * Math.PI * n * u), -0.14 * ease(u), 0)); break; }
        case 'agiter doigts': case 'agiter doigts ensemble': { // en vague (un doigt après l'autre) ou tous ensemble
          const n = (hh.reps || 1) * 3; const s = shape, d = m.type === 'agiter doigts' ? 1.2 : 0;
          shape = { ...s, d: s.d.map((f, i) => { const k = 35 * (0.5 + 0.5 * Math.sin(2 * Math.PI * n * u + i * d + P)); return [f[0] + k, f[1] + k * 0.6, f[2] + k * 0.3]; }) };
          break;
        }
        case 'secouer haut bas': { // allers-retours verticaux rapides (4,5 cm), qui démarrent et s'arrêtent en douceur
          const n = hh.reps || 3, k = Math.min(1, u * 6, (1 - u) * 6);
          pc.y += 0.045 * Math.sin(2 * Math.PI * n * u + P) * k; break;
        }
        case 'ouvrir fermer': { // seuls les doigts tendus de la forme se plient et se redressent, N fois (V : index et majeur)
          const n = hh.reps || 2, k = 0.5 - 0.5 * Math.cos(2 * Math.PI * n * u + P), C = shapeOf('poing'), O = shapeOf('cinq');
          const up = shape.d.map((f) => f[0] + f[1] < 60);
          if (!up.some(Boolean)) { shape = mixShape(shape, O, k); break; } // poing, pouce levé… : toute la main s'ouvre
          const all = up.every(Boolean);
          shape = { ...shape, d: shape.d.map((f, i) => (up[i] ? f.map((v, j) => lerp(v, C.d[i][j], k)) : f)),
            pouce: all ? shape.pouce.map((v, j) => lerp(v, C.pouce[j], k)) : shape.pouce }; // main à plat : le pouce se replie aussi
          break;
        }
        case 'devient': shape = mixShape(shape, shapeOf(m.forme), ease(Math.min(1, u * 1.6))); break;
        case 'vers': {
          const to = applyDecal(lieuPos(m.lieu, side), m.decal, side, h.miroir); pc.lerp(to, ease(u)); break;
        }
        default: { // une direction : la main se déplace (aller-retour si plusieurs fois)
          const d = dirVec([m.type], side, h.miroir); if (!d) break;
          const k = reps > 1 ? Math.sin(Math.PI * reps * u + P / 2) ** 2 : ease(u);
          pc.add(d.multiplyScalar(0.15 * k));
        }
      }
    }
    const r = this.fromPalm(pc, q, shape, pose.coude); r.phiBase = pose; r.coudeW = pose.coudeW || 0; r.contact = pose.contact || 0; // pendant un mouvement, le coude reste celui de la pose
    return r;
  }

  /**
   * Place du coude (angle autour de la ligne épaule-poignet) : calculée une fois pour chaque pose clé, puis
   * mélangée comme la main entre deux poses ; pas de recalcul image par image, donc pas de coude qui rebondit.
   * solve(p) calcule la meilleure place pour une pose fixe (voir anatomie.js).
   */
  phiOf(side, p, solve, depth = 0) {
    if (p.phiMix && depth < 6) { const [a, b, u] = p.phiMix; return lerp(this.phiOf(side, a, solve, depth + 1), this.phiOf(side, b, solve, depth + 1), u); }
    if (p.phiBase && depth < 6) return this.phiOf(side, p.phiBase, solve, depth + 1);
    const c = (p._phi ||= {}), k = side + (this.rig ? 'r' : 'd');
    if (c[k] === undefined) c[k] = solve(p);
    return c[k];
  }

  /* --- calendrier d'un signe --- */
  compile(sign, speed) {
    const sp = Math.max(0.3, speed || 1); const segs = []; let t = 0.15 / sp;
    // où est chaque main (approximation : lieu + décalages), pour régler la durée des trajets sur leur longueur
    const where = { d: V(...LIEUX.repos).setX(LIEUX.repos[0]), g: V(-LIEUX.repos[0], LIEUX.repos[1], LIEUX.repos[2]) };
    sign.steps.forEach((st, k) => {
      const moving = Object.values(st.hands).some((h) => h.mouvement && h.mouvement.length);
      const reps = Math.max(1, ...Object.values(st.hands).map((h) => Math.max(h.reps || 1, ...(h.mouvement || []).map((m) => m.n || 1))));
      let dist = 0;
      for (const [s, h] of Object.entries(st.hands)) {
        if (!h.lieu) continue; const p = applyDecal(lieuPos(h.lieu, s), h.decal, s, h.miroir);
        dist = Math.max(dist, p.distanceTo(where[s])); where[s] = p;
      }
      // trajet : 0,3 s pour un petit déplacement, jusqu'à 0,75 s pour traverser tout l'espace des signes
      const tr = Math.min(0.75, Math.max(k === 0 ? 0.42 : 0.3, 0.22 + dist * 0.7)) / sp;
      const du = (st.duree || (moving ? 0.55 + 0.35 * reps : 0.45)) / sp;
      segs.push({ st, k, t0: t, t1: t + tr, t2: t + tr + du }); t += tr + du;
    });
    const back = 0.45 / sp;
    // enchaînements : des étapes sans mouvement propre qui se suivent sont des points de passage d'une
    // même trajectoire, la main ne s'arrête qu'au début et à la fin (comme un signeur qui enchaîne)
    // seules les étapes courtes (durée < 0,3 s) sont des points de passage : une étape plus longue est une pose
    // où la main arrive et reste (précision : main posée sur la bouche, sur la poitrine…)
    const runs = []; const still = (g) => !Object.values(g.st.hands).some((h) => h.mouvement && h.mouvement.length) && g.st.duree && g.st.duree < 0.3;
    for (let a = 0; a < segs.length;) {
      let b = a; while (b + 1 < segs.length && still(segs[b]) && still(segs[b + 1])) b++;
      if (b > a) {
        const times = [segs[a].t0]; for (let i = a; i < b; i++) times.push((segs[i].t1 + segs[i].t2) / 2); times.push(segs[b].t1);
        runs.push({ a, b, T0: segs[a].t0, T1: segs[b].t1, times });
      }
      a = b + 1;
    }
    return { segs, runs, end: t + back + 0.1, back, t };
  }

  /** Pose d'une main dans un enchaînement : courbe continue (Hermite) qui passe par la pose de chaque étape. */
  flowPose(run, side, tt, keyAt) {
    const T = run.times, P = T.map((_, j) => keyAt(side, run.a + j - 1));
    let k = 0; while (k < T.length - 2 && tt >= T[k + 1]) k++;
    const dt = T[k + 1] - T[k], s = Math.max(0, Math.min(1, (tt - T[k]) / dt));
    const tan = (j) => (j <= 0 || j >= T.length - 1 ? V() : P[j + 1].pc.clone().sub(P[j - 1].pc).divideScalar(T[j + 1] - T[j - 1]));
    const s2 = s * s, s3 = s2 * s;
    const pc = P[k].pc.clone().multiplyScalar(2 * s3 - 3 * s2 + 1).add(tan(k).multiplyScalar(dt * (s3 - 2 * s2 + s)))
      .add(P[k + 1].pc.clone().multiplyScalar(-2 * s3 + 3 * s2)).add(tan(k + 1).multiplyScalar(dt * (s3 - s2)));
    if (k === 0 && run.a === 0) pc.z += Math.sin(Math.PI * s) * 0.04; // en partant du repos : passer devant le corps
    const q = P[k].q.clone().slerp(P[k + 1].q, s); const ax = axes(q);
    // coude : même courbe que la main entre les poses clés (Hermite sur l'angle, vitesse continue)
    return { pc, q, shape: mixShape(P[k].shape, P[k + 1].shape, s), wrist: pc.clone().sub(ax.y.clone().multiplyScalar(PALM_C)), coude: lerp(P[k].coude || 0, P[k + 1].coude || 0, s),
      phiMix: [P[k], P[k + 1], s * s * (3 - 2 * s)], coudeW: lerp(P[k].coudeW || 0, P[k + 1].coudeW || 0, s), contact: s > 0.5 ? P[k + 1].contact || 0 : P[k].contact || 0 };
  }

  /** Pose des deux mains et du visage au temps t (secondes depuis le début du signe). */
  evaluate(A, t) {
    const memo = A.memo;
    const handAt = (side, k, u, other) => { // pose de la main `side` à l'étape k, progression u
      const st = A.segs[k].st; const h = st.hands[side];
      if (!h) return k > 0 ? endOf(side, k - 1) : this.rest[side];
      const prevShape = k > 0 ? endOf(side, k - 1).shape : null;
      const base = this.handPose(h, side, other, u, h.forme ? null : prevShape);
      return this.move(base, h, side, u, other);
    };
    const order = (st) => (st.hands.d && st.hands.d.autre ? ['g', 'd'] : ['d', 'g']);
    const both = (k, u) => { const st = A.segs[k].st; const out = {}; for (const s of order(st)) out[s] = handAt(s, k, u, out[s === 'd' ? 'g' : 'd'] || (st.hands[s === 'd' ? 'g' : 'd'] ? null : endOrRest(s === 'd' ? 'g' : 'd', k - 1))); return out; };
    const endOrRest = (s, k) => (k >= 0 ? endOf(s, k) : this.rest[s]);
    function endOf(side, k) { const key = side + k; if (!memo[key]) { const b = both(k, 1); memo['d' + k] = b.d; memo['g' + k] = b.g; } return memo[key]; }

    const res = { face: { brow: 0, frown: 0, mouth: 'smile', puff: 0, nod: 0, shake: 0, tilt: 0, closed: 0 } };
    const segs = A.segs; const last = segs.length - 1;
    let i = segs.findIndex((s) => t < s.t2); if (i < 0) i = last + 1;
    if (i > last) { // retour au repos
      const u = ease((t - segs[last].t2) / A.back);
      for (const s of ['d', 'g']) res[s] = mix(endOf(s, last), this.rest[s], u);
      return res;
    }
    const sg = segs[i];
    const run = A.runs && A.runs.find((r) => t >= r.T0 && t < r.T1);
    if (run) { // enchaînement : vitesse qui monte puis redescend une seule fois sur tout le trajet
      const w = (t - run.T0) / (run.T1 - run.T0), tt = run.T0 + (run.T1 - run.T0) * (1 - Math.cos(Math.PI * w)) / 2;
      const keyAt = (s, k) => (k >= 0 ? endOf(s, k) : this.rest[s]);
      for (const s of ['d', 'g']) res[s] = this.flowPose(run, s, tt, keyAt);
    } else if (t < sg.t1) { // transition vers l'étape i
      const u = ease((t - sg.t0) / (sg.t1 - sg.t0)); const target = both(i, 0);
      for (const s of ['d', 'g']) res[s] = sg.st.hands[s] ? mix(i > 0 ? endOf(s, i - 1) : this.rest[s], target[s], u) : target[s];
    } else {
      const u = (t - sg.t1) / (sg.t2 - sg.t1); const b = both(i, Math.max(0, Math.min(1, u)));
      res.d = b.d; res.g = b.g;
    }
    const f = res.face; const fu = Math.max(0, Math.min(1, (t - sg.t0) / (sg.t2 - sg.t0)));
    for (const v of sg.st.visage) {
      if (v === 'sourcils leves') f.brow = 1; if (v === 'sourcils fronces') f.frown = 1;
      if (v === 'joues gonflees') { f.puff = 1; f.mouth = 'flat'; } if (v === 'bouche o') f.mouth = 'o'; if (v === 'bouche ouverte') f.mouth = 'open';
      if (v === 'neutre') f.mouth = 'flat'; if (v === 'sourire') f.mouth = 'smile';
      if (v === 'oui de la tete') f.nod = Math.sin(fu * Math.PI * 4) * 0.18; if (v === 'non de la tete') f.shake = Math.sin(fu * Math.PI * 4) * 0.3;
      if (v === 'tete penchee') f.tilt = 0.18; if (v === 'yeux fermes') f.closed = 1;
      if (v === 'langue') { f.tongue = 1; f.mouth = 'open'; }
    }
    return res;
  }

  /* --- capture de mouvement : animation enregistrée image par image (voir capture/LISEZMOI.md) --- */
  /** Pose d'une main pour une image : h = { w: poignet, y: doigts, z: paume, e: coude, d, ec, p } */
  capturePose(side, h) {
    const q = basisQuat(V(...h.y), V(...h.z)); const wrist = V(...h.w);
    const pc = wrist.clone().add(V(0, 1, 0).applyQuaternion(q).multiplyScalar(PALM_C));
    return { pc, q, wrist, shape: { d: h.d, ecart: h.ec, pouce: h.p }, coude: 0, elbowHint: h.e ? V(...h.e) : null };
  }
  /** Pose des deux mains au temps t d'une capture C = { fps, frames: [{ d, g }] } (entre deux images : mélange). */
  evaluateCapture(C, t) {
    const f = Math.max(0, Math.min(C.frames.length - 1, t * C.fps)), i = Math.floor(f), u = f - i;
    const a = C.frames[i], b = C.frames[Math.min(i + 1, C.frames.length - 1)];
    const res = { face: { brow: 0, frown: 0, mouth: 'smile', puff: 0, nod: 0, shake: 0, tilt: 0, closed: 0 } };
    for (const s of ['d', 'g']) {
      const pa = this.capturePose(s, a[s]), pb = this.capturePose(s, b[s]);
      const q = pa.q.clone().slerp(pb.q, u), pc = pa.pc.clone().lerp(pb.pc, u);
      res[s] = { pc, q, wrist: pc.clone().sub(V(0, 1, 0).applyQuaternion(q).multiplyScalar(PALM_C)), shape: mixShape(pa.shape, pb.shape, u), coude: 0,
        elbowHint: pa.elbowHint && pb.elbowHint ? pa.elbowHint.clone().lerp(pb.elbowHint, u) : null };
    }
    return res;
  }
  /** Joue une capture ; la promesse se résout à la fin. */
  playCapture(C) {
    this.stop();
    const end = C.frames.length / C.fps;
    const A = { capture: C, start: performance.now() / 1000, end };
    return new Promise((res) => { A.done = res; this.anim = A; this.wake(); });
  }

  /** Joue un signe ; la promesse se résout à la fin (ou à l'arrêt). */
  play(sign, speed = 1) {
    this.stop();
    if (!sign || !sign.steps || !sign.steps.length) return Promise.resolve();
    const A = this.compile(sign, speed); A.memo = {}; A.start = performance.now() / 1000;
    // filet de sécurité : si les images ne sont plus dessinées (onglet en arrière-plan, appareil lent…), la promesse
    // se résout quand même à la fin prévue du signe
    return new Promise((res) => { A.done = res; this.anim = A; this.wake();
      setTimeout(() => { if (this.anim === A) { this.anim = null; res(); this.wake(); } }, (A.end + 0.6) * 1000); });
  }
  stop() { if (this.anim) { const d = this.anim.done; this.anim = null; d && d(); } }
  wake() { this.idleUntil = performance.now() + 800; clearTimeout(this.idleTimer); this.idleTimer = 0; if (!this.raf && this.alive) this.raf = requestAnimationFrame(() => this.frame()); }

  frame() {
    this.raf = 0; if (!this.alive) return;
    const now = performance.now(); const T = now / 1000;
    // une erreur de dessin ne doit jamais figer l'animation : la fin du signe est toujours signalée, la boucle continue
    try {
      let target;
      if (this.anim) {
        const t = T - this.anim.start; target = this.sample(this.anim, t);
        if (t >= this.anim.end) { const d = this.anim.done; this.anim = null; d && d(); this.wake(); }
      } else target = { d: this.rest.d, g: this.rest.g, face: { brow: 0, frown: 0, mouth: 'smile', puff: 0, nod: 0, shake: 0, tilt: 0, closed: 0 } };
      this.apply(target, T);
      this.renderer.render(this.scene, this.camera);
    } catch (e) {
      console.warn('avatar : image non dessinée', e);
      if (this.anim && T - this.anim.start >= this.anim.end) { const d = this.anim.done; this.anim = null; d && d(); }
    }
    if (this.anim || now < this.idleUntil) this.raf = requestAnimationFrame(() => this.frame());
    // au repos : quelques images par seconde (respiration, clignement des yeux), rien si l'avatar est caché
    else if (this.el.offsetParent) this.idleTimer = setTimeout(() => { this.idleTimer = 0; if (!this.raf) this.raf = requestAnimationFrame(() => this.frame()); }, 120);
  }

  apply(P, T) {
    // caméra (vue de face ou de côté)
    // personnage réaliste : tête plus petite que celle du dessin, la caméra se rapproche un peu
    const a = this.view * D2R, R = this.rig ? 1.16 : 1.38;
    const zk = (this.zoom - 1) / 3, ly = lerp(this.rig ? 0.45 : 0.43, 0.34, Math.min(1, zk * 2)), lz = lerp(0, 0.22, Math.min(1, zk * 2));
    this.camera.position.set(Math.sin(a) * R, 0.46, lz + Math.cos(a) * R); this.camera.lookAt(0, ly, lz);
    if (this.camera.zoom !== this.zoom) { this.camera.zoom = this.zoom; this.camera.updateProjectionMatrix(); }
    // temps écoulé depuis l'image d'avant : lissage du coude, du buste et de la tête (0 = pose immédiate)
    const dt = this.lastT === undefined ? 0 : T - this.lastT; this.lastT = T;
    const sm = (cur, tg, tau) => (dt > 0 && dt < 0.25 ? cur + (tg - cur) * (1 - Math.exp(-dt / tau)) : tg);
    // respiration
    this.body.position.y = Math.sin(T * 1.6) * 0.0025;
    // buste et épaules immobiles : les endroits des gestes restent exacts (précision avant tout)
    const away = (p) => p.pc.distanceTo(V(0, 0.64, 0.05)) > 0.22; // main loin du visage
    this.yaw = 0; this.body.rotation.y = 0;
    // visage (lissé)
    const f = this.face, cur = this.pose.face, tg = P.face, k = 0.25;
    cur.tongue = lerp(cur.tongue || 0, tg.tongue || 0, 0.3);
    cur.brow = lerp(cur.brow, tg.brow, k); cur.frown = lerp(cur.frown, tg.frown, k); cur.puff = lerp(cur.puff, tg.puff, k);
    cur.nod = lerp(cur.nod, tg.nod, 0.5); cur.shake = lerp(cur.shake, tg.shake, 0.5); cur.tilt = lerp(cur.tilt, tg.tilt, k); cur.closed = lerp(cur.closed, tg.closed, k);
    // la tête compense la rotation du buste et regarde un peu la main qui signe (sauf main près du visage)
    const hd0 = P.d.pc, look = away(P.d) && away(P.g) ? 1 : 0;
    this.gaze = sm(this.gaze || 0, look * Math.max(-0.1, Math.min(0.1, hd0.x * 0.35)), 0.3);
    this.gazeX = sm(this.gazeX || 0, look * Math.max(-0.06, Math.min(0.08, (0.5 - hd0.y) * 0.25)), 0.3);
    const blink = (T % 4.2) > 4.05 ? 0.1 : 1;
    // bras : pose préparée (geste joué) ou calculée ici en suivant l'image d'avant (repos, essais)
    const arm = (s) => { if (P.baked) return P[s]; const f = this.solveArm(s, P[s], this.phi[s]); this.phi[s] = f.phi; return f; };
    if (this.rig) { // personnage réaliste
      this.rig.pose({ ...cur, mouth: tg.mouth }, blink, [this.gaze, this.gazeX], 0);
      for (const s of ['d', 'g']) { const f = arm(s); this.rig.arm(s, f.S, f.E, f.W, f.q, f.shape); this.last[s] = f; }
      return;
    }
    this.body.updateMatrixWorld(true);
    for (const s of ['d', 'g']) { const f = arm(s); this.drawArm(s, f); this.last[s] = f; }
    f.head.rotation.set(cur.nod + this.gazeX, cur.shake - this.yaw + this.gaze, cur.tilt);
    f.brows.forEach((b) => { b.position.y = 0.05 + cur.brow * 0.014 - cur.frown * 0.006; b.rotation.z = b.userData.x * (cur.frown * 0.35 - cur.brow * 0.12); });
    f.eyes.forEach((e) => { e.scale.y = Math.min(blink, 1 - cur.closed * 0.9); });
    f.puffs.forEach((p) => p.scale.setScalar(0.01 + cur.puff));
    f.cheeks.forEach((c) => { c.scale.setScalar(1 + cur.puff * 0.4); });
    const m = f.mouth; m.smile.visible = tg.mouth === 'smile'; m.flat.visible = tg.mouth === 'flat'; m.o.visible = tg.mouth === 'o'; m.open.visible = tg.mouth === 'open';
    m.tongue.visible = cur.tongue > 0.05; m.tongue.position.z = 0.004 + 0.02 * cur.tongue; m.tongue.position.y = -0.006 - 0.008 * cur.tongue;
    // les yeux suivent un peu la main droite
    const hd = P.d.pc; f.eyes.forEach((e) => { e.rotation.y = Math.max(-0.3, Math.min(0.3, hd.x * 1.2)); });
  }

  /* ---------- bras : précision, anticollision, continuité ---------- */
  /** Longueurs et repères du personnage affiché (dessiné ou réaliste). */
  body3() {
    const R = this.rig;
    if (!this._b3 || this._b3.rig !== R) this._b3 = { rig: R, vol: volumes(R), upper: R ? R.upper : UPPER, fore: R ? R.fore : FORE, palm: R ? R.palmC : PALM_C };
    return this._b3;
  }
  shoulderOf(side) { return this.rig ? this.rig.shoulder(side) : this.body.localToWorld(SHOULDER[side].clone()); }

  /**
   * Bras pour une pose de main p : milieu de la paume hors du corps, poignet à portée, coude à la place prévue
   * (calculée aux poses clés, voir phiOf) sans toucher le corps, en restant près de celle de l'image d'avant
   * (prevPhi) : jamais de saut. Puis poignet ramené dans ses limites.
   */
  /** Milieu de la paume sur ce personnage (visage recalé) et hors du corps. */
  placeOf(k) { return pushOut(this.body3().vol, this.rig ? this.rig.faceMap(k.pc) : k.pc.clone(), 0.018); }
  solveArm(side, p, prevPhi, pcIn) {
    const B = this.body3(), S = this.shoulderOf(side);
    const place = (k) => this.placeOf(k);
    const wristOf = (pc, q) => reach(S, pc.clone().sub(V(0, 1, 0).applyQuaternion(q).multiplyScalar(B.palm)), B.upper + B.fore);
    const solve = (k) => bestElbow(S, wristOf(place(k), k.q), k.q, side, B.upper, B.fore, POLE[side], k.coude || 0, k.elbowHint);
    const pc = pcIn || place(p); let q = p.q, W = wristOf(pc, q);
    const target = p.elbowHint ? solve(p) : this.phiOf(side, p, solve);
    const circ = elbowCircle(S, W, B.upper, B.fore, POLE[side]);
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    // pendant un mouvement (tapoter, monter et descendre…), le coude reste au plus près de sa place au début du
    // mouvement : c'est l'avant-bras qui pivote, comme chez un signeur (pas le coude qui part avec la main)
    let anchorE = null;
    if (p.phiBase) {
      let b = p; while (b.phiBase) b = b.phiBase;
      const cache = (b._E ||= {}), key = side + (this.rig ? 'r' : 'd');
      if (!cache[key]) { const bW = wristOf(place(b), b.q); cache[key] = elbowCircle(S, bW, B.upper, B.fore, POLE[side]).at(this.phiOf(side, b, solve)).E; }
      anchorE = cache[key];
    }
    const cost = (ph) => armHits(B.vol, S, circ.at(ph).E, W) * 400 + (anchorE ? circ.at(ph).E.distanceTo(anchorE) * 100 * 2 : Math.abs(wrap(ph - target)) * 57.3 * 0.05);
    // place du coude : près de la cible, sans toucher le corps ; au plus 8° d'écart avec l'image d'avant
    let phi = target, best = Infinity;
    const center = prevPhi === undefined || prevPhi === null ? target : prevPhi, span = prevPhi === undefined || prevPhi === null ? 180 : 8;
    // inertie : changer de place coûte un peu (le coude ne frétille pas entre deux places presque équivalentes)
    for (let d = -span; d <= span; d += span > 10 ? 3 : 0.25) { const ph = center + d * D2R, c = cost(ph) + (span > 10 ? 0 : Math.abs(d) * 0.03); if (c < best) { best = c; phi = ph; } }
    let at = circ.at(phi);
    for (let it = 0; it < 2; it++) { // poignet dans ses limites (la paume garde sa place)
      const q2 = clampWrist(W.clone().sub(at.E).normalize(), medial(at.e, circ.n, side), q, side);
      if (q2 === q) break; q = q2; W = wristOf(pc, q);
      const c2 = elbowCircle(S, W, B.upper, B.fore, POLE[side]); at = c2.at(phi);
    }
    return { S, E: at.E, W, q, shape: p.shape, pc, phi, target, clamp: q === p.q ? 0 : 2 * Math.acos(Math.min(1, Math.abs(q.dot(p.q)))) / D2R };
  }

  /**
   * Geste préparé à l'avance (60 images par seconde) : bras calculés dans l'ordre avec la continuité du coude,
   * puis lissés (environ 30 ms) pour qu'aucun mouvement ne soit brusque. Refait si le personnage change.
   */
  bake(A) {
    if (A.baked && A.baked.rig === this.rig) return A.baked;
    const fps = 60, n = Math.ceil(A.end * fps) + 1, frames = [], prev = { d: this.phi.d, g: this.phi.g };
    const Ps = []; for (let i = 0; i < n; i++) Ps.push(A.capture ? this.evaluateCapture(A.capture, i / fps) : this.evaluate(A, i / fps));
    // contournement du corps : le détour (main repoussée hors de la tête ou du buste) est lissé à part (~80 ms),
    // pour que la main glisse autour au lieu de faire un angle ; le geste lui-même n'est pas adouci
    const pcs = {};
    for (const s of ['d', 'g']) {
      const raw = Ps.map((P) => (this.rig ? this.rig.faceMap(P[s].pc) : P[s].pc.clone()));
      const del = raw.map((r) => pushOut(this.body3().vol, r, 0.018).sub(r)), R2 = 15, sg = 5;
      pcs[s] = raw.map((r, i) => { const d = V(); let sw = 0;
        for (let k = -R2; k <= R2; k++) { const w = Math.exp(-0.5 * (k / sg) ** 2); d.addScaledVector(del[Math.max(0, Math.min(n - 1, i + k))], w); sw += w; }
        return pushOut(this.body3().vol, r.clone().add(d.divideScalar(sw)), 0.004); });
    }
    const prev0 = { ...prev };
    const solveAll = () => {
      frames.length = 0; Object.assign(prev, prev0);
      for (let i = 0; i < n; i++) {
        const P = Ps[i], fr = { face: P.face };
        // main posée sur le coude de l'autre bras : l'autre bras d'abord, puis la paume contre son coude réel
        const order = (P.d.coudeW || 0) >= (P.g.coudeW || 0) ? ['g', 'd'] : ['d', 'g'];
        for (const s of order) {
          let pcIn = pcs[s][i]; const w = P[s].coudeW || 0, o = s === 'd' ? 'g' : 'd';
          if (w > 0 && fr[o]) { const z = V(0, 0, 1).applyQuaternion(P[s].q); pcIn = pcIn.clone().lerp(fr[o].E.clone().sub(z.multiplyScalar(0.035 + 0.016)), w); }
          const f = this.solveArm(s, P[s], prev[s], pcIn); prev[s] = f.phi; fr[s] = f;
        }
        frames.push(fr);
      }
    };
    solveAll();
    // les deux bras ne se traversent pas : quand avant-bras ou mains se croisent, celui qui doit passer devant
    // (la main la plus en avant, sinon la droite) est avancé juste assez ; décalage lissé (~80 ms), puis bras recalculés
    for (let pass = 0; pass < 3; pass++) {
      const off = frames.map((fr, i) => {
        if (Ps[i].d.contact || Ps[i].g.contact) return null; // une main posée sur l'autre : contact voulu
        const front = fr.d.pc.z >= fr.g.pc.z - 0.005 ? 'd' : 'g';
        const o = armsOverlap(fr.d, fr.g, front);
        return o.need > 0 ? { front, v: o.dir.multiplyScalar(o.need + 0.004) } : null;
      });
      if (!off.some(Boolean)) break;
      for (const s of ['d', 'g']) {
        // bras de devant : avance des deux tiers ; bras de derrière : recule d'un tiers (sans entrer dans le corps)
        const raw0 = off.map((o) => (!o ? V() : o.front === s ? o.v.clone().multiplyScalar(0.67) : o.v.clone().multiplyScalar(-0.33)));
        // élargi un peu dans le temps (le plus grand besoin à ±4 images), puis lissé (~50 ms) : couvre le besoin, sans à-coup
        const raw = raw0.map((_, i) => { let b = raw0[i]; for (let k = -4; k <= 4; k++) { const c = raw0[Math.max(0, Math.min(n - 1, i + k))]; if (c.lengthSq() > b.lengthSq()) b = c; } return b; });
        const R2 = 9, sg = 3;
        pcs[s] = pcs[s].map((pc, i) => { const d = V(); let sw = 0;
          for (let k = -R2; k <= R2; k++) { const w = Math.exp(-0.5 * (k / sg) ** 2); d.addScaledVector(raw[Math.max(0, Math.min(n - 1, i + k))], w); sw += w; }
          return pushOut(this.body3().vol, pc.clone().add(d.divideScalar(sw)), 0.012); });
      }
      solveAll();
    }
    // lissage gaussien (sans décalage dans le temps) des positions, de l'orientation et des doigts
    const sig = 1.8, R = 8, wts = [], wtE = []; for (let k = -R; k <= R; k++) { wts.push(Math.exp(-0.5 * (k / sig) ** 2)); wtE.push(Math.exp(-0.5 * (k / 3.2) ** 2)); }
    const out = frames.map((fr, i) => {
      const o = { face: fr.face };
      for (const s of ['d', 'g']) {
        const E = V(), W = V(), q = new Quaternion(0, 0, 0, 0), ref = fr[s].q; let sw = 0, swE = 0;
        const sh = { d: fr[s].shape.d.map((f) => f.map(() => 0)), ecart: 0, pouce: fr[s].shape.pouce.map(() => 0), sp: fr[s].shape.sp ? [0, 0, 0, 0] : undefined };
        for (let k = -R; k <= R; k++) {
          const g = frames[Math.max(0, Math.min(n - 1, i + k))][s], w = wts[k + R]; sw += w;
          E.addScaledVector(g.E, wtE[k + R]); swE += wtE[k + R]; W.addScaledVector(g.W, w); // coude un peu plus lissé que la main
          const sgn = g.q.dot(ref) < 0 ? -w : w; q.x += g.q.x * sgn; q.y += g.q.y * sgn; q.z += g.q.z * sgn; q.w += g.q.w * sgn;
          g.shape.d.forEach((f, a) => f.forEach((v, b) => { sh.d[a][b] += v * w; })); sh.ecart += (g.shape.ecart || 0) * w;
          g.shape.pouce.forEach((v, a) => { sh.pouce[a] += v * w; }); if (sh.sp) for (let a = 0; a < 4; a++) sh.sp[a] += (g.shape.sp ? g.shape.sp[a] : splay(g.shape, a)) * w;
        }
        E.divideScalar(swE); W.divideScalar(sw); q.normalize();
        sh.d = sh.d.map((f) => f.map((v) => v / sw)); sh.ecart /= sw; sh.pouce = sh.pouce.map((v) => v / sw); if (sh.sp) sh.sp = sh.sp.map((v) => v / sw);
        o[s] = { S: fr[s].S, E, W, q, shape: sh, pc: fr[s].pc, phi: fr[s].phi, clamp: fr[s].clamp };
      }
      return o;
    });
    A.baked = { rig: this.rig, fps, frames: out, last: { d: frames[n - 1].d.phi, g: frames[n - 1].g.phi } };
    return A.baked;
  }
  /** Pose préparée au temps t (entre deux images : mélange). */
  sample(A, t) {
    const B = this.bake(A), f = Math.max(0, Math.min(B.frames.length - 1, t * B.fps)), i = Math.floor(f), u = f - i;
    const a = B.frames[i], b = B.frames[Math.min(i + 1, B.frames.length - 1)], res = { baked: true, face: a.face };
    for (const s of ['d', 'g']) {
      const x = a[s], y = b[s];
      res[s] = { S: x.S, E: x.E.clone().lerp(y.E, u), W: x.W.clone().lerp(y.W, u), q: x.q.clone().slerp(y.q, u), shape: mixShape(x.shape, y.shape, u), pc: x.pc.clone().lerp(y.pc, u), phi: lerp(x.phi, y.phi, u), clamp: x.clamp };
      this.phi[s] = res[s].phi;
    }
    return res;
  }

  /** Bras du personnage dessiné : segments et main aux positions données. */
  drawArm(side, f) {
    const { S, E, W, q } = f, h = this.hands[side]; h.setShape(f.shape);
    h.root.position.copy(W); h.root.quaternion.copy(q);
    const A = this.arms[side]; const up = V(0, 1, 0);
    const put = (mesh, from, to) => { const v = to.clone().sub(from); mesh.position.copy(from).add(to).multiplyScalar(0.5); mesh.quaternion.setFromUnitVectors(up, v.normalize()); };
    put(A.up, S, E);
    const ax = axes(q); const W2 = W.clone().add(E.clone().sub(W).normalize().multiplyScalar(0.03)); // la manche s'arrête sur l'avant-bras, juste avant le poignet
    put(A.fo, E, W2); A.elbow.position.copy(E);
    A.cuff.position.copy(W2); A.cuff.quaternion.setFromUnitVectors(up, W.clone().sub(E).normalize());
    A.wrist.position.copy(W).sub(ax.y.clone().multiplyScalar(0.012));
  }

  dispose() {
    this.alive = false; this.disposed = true; this.stop(); cancelAnimationFrame(this.raf); clearTimeout(this.idleTimer); this.ro.disconnect();
    this.renderer.dispose(); this.renderer.domElement.remove();
  }
}

/** poignet ramené à portée du bras (ni plus loin que le bras tendu, ni collé à l'épaule) */
function reach(S, W, max) {
  const d = W.clone().sub(S), len = d.length();
  if (len > max - 0.002) return S.clone().add(d.multiplyScalar((max - 0.002) / len));
  if (len < 0.13) return S.clone().add(d.multiplyScalar(0.13 / (len || 1)));
  return W;
}

function mix(a, b, u) {
  const q = a.q.clone().slerp(b.q, u); const pc = a.pc.clone().lerp(b.pc, u);
  // la main passe un peu en avant pendant le trajet (pas à travers le corps)
  pc.z += Math.sin(Math.PI * u) * 0.04;
  const ax = axes(q);
  return { pc, q, shape: mixShape(a.shape, b.shape, u), wrist: pc.clone().sub(ax.y.clone().multiplyScalar(PALM_C)), coude: lerp(a.coude || 0, b.coude || 0, u), phiMix: [a, b, u], coudeW: lerp(a.coudeW || 0, b.coudeW || 0, u), contact: (u > 0.5 ? b.contact : a.contact) || 0 };
}
