"""Capture (MediaPipe) -> animation de l'avatar : une image = pour chaque main poignet, doigts, paume, coude,
angles des doigts et du pouce, dans le repère de l'avatar (x vers sa gauche, y en haut, z vers l'enfant)."""
import sys, json, numpy as np

src, out = sys.argv[1], sys.argv[2]
D = json.load(open(src)); F = D['frames']; n = len(F); fps = D['fps']
SH = {'d': np.array([-0.165, 0.405, -0.005]), 'g': np.array([0.165, 0.405, -0.005])}
UPPER, FORE = 0.215, 0.205
POSE = {'d': (12, 14, 16, 20, 18), 'g': (11, 13, 15, 19, 17)}  # épaule, coude, poignet, index, auriculaire (côté de la personne)

def av(p):  # repère MediaPipe (x à droite de l'image, y en bas, z vers le fond) -> avatar
    p = np.asarray(p, float)[..., :3]; return np.stack([p[..., 0], -p[..., 1], -p[..., 2]], -1)

def unit(v): v = np.asarray(v, float); n_ = np.linalg.norm(v); return v / n_ if n_ > 1e-9 else v

def ang(a, b):  # angle en degrés entre deux vecteurs
    return float(np.degrees(np.arccos(np.clip(np.dot(unit(a), unit(b)), -1, 1))))

# quelle main détectée est la droite / la gauche de la personne : la plus proche du poignet du squelette
def assign(fr):
    res = {}
    if 'pose2d' not in fr: return res
    p = np.array(fr['pose2d'])[:, :2]
    for h in fr['hands']:
        w = np.array(h['pts2d'][0][:2]); dd = np.linalg.norm(p[16] - w); dg = np.linalg.norm(p[15] - w)
        s = 'd' if dd < dg else 'g'
        if s not in res or h['score'] > res[s]['score']: res[s] = h
    return res

def hand_frame(pts, side):
    """Doigts (y), paume (z) et angles des doigts à partir des 21 points d'une main (repère avatar)."""
    P = av(pts); y = unit(P[9] - P[0]); t = P[5] - P[17]  # vers le pouce
    x = unit(t - y * np.dot(t, y)) * (1 if side == 'd' else -1); z = np.cross(x, y)
    d = []
    for a, b, c, e in ((5, 6, 7, 8), (9, 10, 11, 12), (13, 14, 15, 16), (17, 18, 19, 20)):
        base = ang(P[a] - P[0], P[b] - P[a]); mid = ang(P[b] - P[a], P[c] - P[b]); tip = ang(P[c] - P[b], P[e] - P[c])
        # pliure vers la paume seulement (le signe dit si le doigt part vers la paume ou vers le dos)
        if np.dot(P[b] - P[a], z) < 0: base = -min(base, 20)
        d.append([base, mid, tip])
    ecart = float(np.clip((ang(P[6] - P[5], P[18] - P[17]) - 8) / 30, 0, 1))
    u = unit(P[4] - P[2]); side_x = np.dot(u, x * (1 if side == 'd' else -1))
    spread = np.degrees(np.arctan2(abs(np.dot(u, x)), np.dot(u, y)))
    op = float(np.clip(np.degrees(np.arcsin(np.clip(np.dot(u, z), -1, 1))) * 1.2, -5, 60))
    ab = float(np.clip(12 - (spread - 15), -45, 15))
    f1 = ang(P[2] - P[1], P[3] - P[2]); f2 = ang(P[3] - P[2], P[4] - P[3])
    pouce = [ab, op, -70 - 20 * min(1, max(0, op / 40)), f1, f2]
    return y, z, d, ecart, pouce

REPOS = {'d': [[12, 18, 10], [14, 20, 10], [16, 22, 12], [18, 24, 12]], 'ec': 0.2, 'p': [0, 15, -70, 10, 10]}
# buste tourné (vue de trois quarts) : on ramène la personne de face, angle lissé dans le temps
yaw = np.full(n, np.nan)
for i, fr in enumerate(F):
    if 'pose3d' in fr:
        sh = av(fr['pose3d'])[11] - av(fr['pose3d'])[12]; yaw[i] = np.arctan2(sh[2], sh[0])
def rot(v, th):
    v = np.asarray(v, float); c, s_ = np.cos(th), np.sin(th)
    return np.stack([v[..., 0] * c + v[..., 2] * s_, v[..., 1], -v[..., 0] * s_ + v[..., 2] * c], -1)
_m = ~np.isnan(yaw); _idx = np.arange(n)
yaw_f = np.interp(_idx, _idx[_m], yaw[_m]) if _m.any() else np.zeros(n)
_r = 6; _k = np.exp(-0.5 * (np.arange(-_r, _r + 1) / 3.0) ** 2); _k /= _k.sum()
yaw_s = np.convolve(np.pad(yaw_f, _r, mode='edge'), _k, mode='valid')
print('rotation du buste (degrés) : min', round(float(np.degrees(yaw_s.min()))), 'max', round(float(np.degrees(yaw_s.max()))))
chan = {s: {k: np.full((n, m), np.nan) for k, m in (('w', 3), ('e', 3), ('y', 3), ('z', 3), ('d', 12), ('ec', 1), ('p', 5), ('ok', 1))} for s in 'dg'}
for i, fr in enumerate(F):
    if 'pose3d' not in fr: continue
    th = yaw_s[i]; p3 = rot(av(fr['pose3d']), th); hs = assign(fr)
    for s in 'dg':
        S, E, W, I, Pk = (p3[j] for j in POSE[s])
        k_up = UPPER / max(1e-3, np.linalg.norm(E - S)); k_arm = (UPPER + FORE) / max(1e-3, np.linalg.norm(E - S) + np.linalg.norm(W - E))
        c = chan[s]
        c['e'][i] = SH[s] + (E - S) * k_up
        c['w'][i] = SH[s] + (W - S) * k_arm
        if s in hs:
            y, z, d, ec, pouce = hand_frame(hs[s]['pts3d'], s); y, z = rot(y, th), rot(z, th)
            c['y'][i], c['z'][i], c['d'][i], c['ec'][i], c['p'][i], c['ok'][i] = y, z, np.ravel(d), ec, pouce, 1
        else:  # main non vue : orientation grossière d'après le squelette, forme « repos »
            y = unit((I + Pk) / 2 - W); t = I - Pk; x = unit(t - y * np.dot(t, y)) * (1 if s == 'd' else -1)
            c['y'][i], c['z'][i] = y, np.cross(x, y); c['ok'][i] = 0

def fill_smooth(a, sigma):
    a = a.copy(); idx = np.arange(len(a))
    for j in range(a.shape[1]):
        m = ~np.isnan(a[:, j])
        if m.sum() == 0: continue
        a[:, j] = np.interp(idx, idx[m], a[m, j])
    if sigma <= 0: return a
    r = int(3 * sigma); k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2); k /= k.sum()
    pad = np.pad(a, ((r, r), (0, 0)), mode='edge')
    return np.stack([np.convolve(pad[:, j], k, mode='valid') for j in range(a.shape[1])], 1)

frames = [{} for _ in range(n)]
for s in 'dg':
    c = chan[s]; ok = c['ok'][:, 0] > 0
    # forme : celle vue ; sinon « repos » au repos (main loin de tout) et la dernière vue pendant un court trou
    for k_, rep in (('d', np.ravel(REPOS['d'])), ('ec', [REPOS['ec']]), ('p', REPOS['p'])):
        for i in range(n):
            if not ok[i]:
                gap_prev = next((j for j in range(i, -1, -1) if ok[j]), None); gap_next = next((j for j in range(i, n) if ok[j]), None)
                if gap_prev is None or gap_next is None or gap_next - gap_prev > fps * 0.5: c[k_][i] = rep
    sm = {'w': fill_smooth(c['w'], 1.6), 'e': fill_smooth(c['e'], 2.5), 'y': fill_smooth(c['y'], 1.6), 'z': fill_smooth(c['z'], 1.6),
          'd': fill_smooth(c['d'], 1.2), 'ec': fill_smooth(c['ec'], 1.5), 'p': fill_smooth(c['p'], 1.5)}
    # profondeur (z) plus bruitée : lissage plus fort
    sm['w'][:, 2] = fill_smooth(c['w'][:, 2:3], 3.5)[:, 0]
    for i in range(n):
        r3 = lambda v: [round(float(x), 4) for x in v]; r1 = lambda v: [round(float(x), 1) for x in v]
        frames[i][s] = {'w': r3(sm['w'][i]), 'e': r3(sm['e'][i]), 'y': r3(sm['y'][i]), 'z': r3(sm['z'][i]),
                        'd': [r1(sm['d'][i][j * 3:j * 3 + 3]) for j in range(4)], 'ec': round(float(sm['ec'][i][0]), 2), 'p': r1(sm['p'][i])}
json.dump({'fps': fps, 'frames': frames}, open(out, 'w'), separators=(',', ':'))
print(out, n, 'images, mains vues :', {s: int((chan[s]['ok'][:, 0] > 0).sum()) for s in 'dg'})
