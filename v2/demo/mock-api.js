/*
 * CAA Loui — démo sans serveur.
 * Remplace fetch('/api/…') par une copie en mémoire de l'API Node (mêmes routes, mêmes
 * règles : positions des cases, PIN, bibliothèque commune). L'état est gardé dans le
 * navigateur (localStorage) : chaque personne qui teste a sa propre démo.
 * Données : window.DEMO = { img: { clé: dataURL }, seed } (construit par tools/build_demo.py).
 */
(() => {
  const D = window.DEMO, KEY = 'caa-demo-v1';
  const CMAP = { 1: 'verb', 2: 'noun', 3: 'soc', 4: 'adj', 5: 'pron', 6: 'misc' };
  const PRON = new Set(['je', 'tu', 'il', 'elle', 'on', 'nous', 'vous', 'ils', 'elles', 'moi', 'toi']);
  const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

  function fresh() {
    const s = D.seed, words = {}, sentences = {};
    for (const [id, fr, es, type, img] of s.words) words[id] = { id, name: fr, labels: { es }, type, img, lib: false };
    for (const [id, fr, es, type, img] of s.library) words[id] = { id, name: fr, labels: { es }, type, img, lib: true };
    for (const [id, fr, es, img] of s.sentences) sentences[id] = { id, name: fr, labels: { es }, img };
    const pages = s.pages.map((p) => ({
      id: p.id, title: p.fr, labels: { es: p.es }, img: p.img, cols: p.cols, rows: p.rows, nav: p.nav,
      cells: p.cells.map((c) => c === 'e' ? { type: 'empty' }
        : { type: { w: 'word', h: 'word', s: 'sentence', p: 'page' }[c[0]], ref: +c.slice(1), hidden: c[0] === 'h' }),
    }));
    return { v: 1, session: null, settings: {}, pin: s.profile.pin, words, sentences, pages, next: 1000 };
  }
  let S = null;
  try { S = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* stockage indisponible */ }
  if (!S || S.v !== 1) S = fresh();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* plein ou refusé */ } };
  window.demoReset = () => {
    try { for (const k of Object.keys(localStorage)) if (k === KEY || k.startsWith('caa2.')) localStorage.removeItem(k); } catch (e) {}
    S = fresh(); location.reload();
  };

  const img = (k) => (!k ? null : k.startsWith('data:') ? k : D.img[k] || null);
  const langs = D.seed.langs;
  const withFallback = (labels, base) => { const fr = labels.fr || base, o = { fr }; for (const l of langs) o[l] = labels[l] || fr; return o; };
  const role = (fr, t) => { const l = norm(fr); if (PRON.has(l)) return 'pron'; const c = CMAP[t];
    if (c === 'verb' && /(er|ir|re|oir)$/.test(l) && l.split(/\s+/).length <= 3) return 'verb'; return c === 'adj' ? 'adj' : 'noun'; };
  const wordCell = (w) => { const lab = withFallback(w.labels, w.name); return { k: 'w', id: w.id, ...lab, img: img(w.img), c: CMAP[w.type] || 'misc', r: role(lab.fr, w.type), t: w.type }; };
  const sentCell = (s) => ({ k: 's', id: s.id, ...withFallback(s.labels, s.name), img: img(s.img) });

  function page(p, edit) {
    const cells = p.cells.map((c) => {
      let cell = null;
      if (c.type === 'word' && S.words[c.ref]) cell = wordCell(S.words[c.ref]);
      else if (c.type === 'sentence' && S.sentences[c.ref]) cell = sentCell(S.sentences[c.ref]);
      else if (c.type === 'page' && S.pages.some((x) => x.id === c.ref)) cell = { k: 'p', to: c.ref };
      if (!edit) return c.hidden ? null : cell;
      cell = cell || { k: 'e' };
      if (c.hidden && cell.k !== 'e') cell.h = 1;
      return cell;
    });
    if (!edit) while (cells.length && cells[cells.length - 1] === null) cells.pop();
    return { id: p.id, ...withFallback(p.labels, p.title), img: img(p.img), cols: p.cols, rows: p.rows, nav: p.nav, cells };
  }
  const board = (edit) => ({ langs, pages: S.pages.map((p) => page(p, edit)) });

  class E extends Error { constructor(status, msg) { super(msg); this.status = status; } }
  const prof = () => ({ id: 1, name: D.seed.profile.name, pinSet: !!S.pin });
  const needAuth = () => { if (!S.session) throw new E(401, 'Connexion requise'); };
  const needAdult = () => { needAuth(); if (S.session.kind !== 'user') throw new E(403, 'Accès refusé à ce profil'); };
  const checkPin = (pin) => { if (S.pin && pin !== S.pin) throw new E(403, 'Code PIN incorrect'); };
  const needEditor = (h) => { needAuth(); if (S.session.kind === 'device') checkPin(h['x-aide-pin']); };
  const pageById = (id) => { const p = S.pages.find((x) => x.id === id); if (!p) throw new E(404, 'Page introuvable dans ce profil'); return p; };
  const pad = (p, i) => { if (i >= 200) throw new E(400, 'Position trop grande'); while (p.cells.length <= i) p.cells.push({ type: 'empty' }); };
  const match = (o, q) => !q || [o.name, ...Object.values(o.labels)].some((x) => norm(x).includes(q));
  const catalog = () => {
    const seen = new Map();
    for (const w of Object.values(S.words)) if (w.img && !w.img.startsWith('data:')) {
      const e = seen.get(w.img) || { id: 9000 + seen.size, img: w.img, kw: [] };
      e.kw.push(w.name, ...(D.seed.arasaac_extra[w.img] || [])); seen.set(w.img, e);
    }
    return [...seen.values()];
  };

  function route(method, path, q, body, h) {
    let m;
    if (method === 'GET' && path === '/api/health') return { ok: true };
    if (method === 'GET' && path === '/api/me') {
      if (!S.session) return { authenticated: false };
      if (S.session.kind === 'device') return { authenticated: true, kind: 'device', profile: prof() };
      const u = D.seed.user;
      return { authenticated: true, kind: 'user', user: { id: u.id, login: u.login, pseudo: u.pseudo, email: '', langId: 1 }, profiles: [{ ...prof(), role: 'owner' }] };
    }
    if (method === 'POST' && path === '/api/auth/login') {
      const u = D.seed.user, l = String(body.login || '').trim().toLowerCase();
      if (l !== u.login || body.password !== u.password) throw new E(401, 'Identifiant ou mot de passe incorrect');
      S.session = { kind: 'user' }; return { user: { id: u.id, login: u.login, pseudo: u.pseudo } };
    }
    if (method === 'POST' && path === '/api/auth/logout') { S.session = null; return { ok: true }; }
    if (method === 'POST' && path === '/api/auth/password') throw new E(400, 'Non disponible dans la démo');
    // La démo n'a pas de serveur de voix : l'interface garde la voix de l'appareil.
    if (method === 'GET' && path === '/api/tts/status') { needAuth(); return { enabled: false, langs: [] }; }

    if (!(m = /^\/api\/profiles\/(\d+)(\/.*)$/.exec(path))) throw new E(404, 'Introuvable');
    if (+m[1] !== 1) { needAuth(); throw new E(403, 'Accès refusé à ce profil'); }
    const sub = m[2];
    if (method === 'GET' && sub === '/board') { needAuth(); return board(false); }
    if (method === 'GET' && sub === '/board/edit') { needEditor(h); return board(true); }
    if (method === 'GET' && sub === '/settings') { needAuth(); return { settings: S.settings }; }
    if (method === 'PUT' && sub === '/settings') { needAuth(); if (S.session.kind === 'device') checkPin(body.pin); S.settings = body.settings || {}; return { ok: true }; }
    if (method === 'POST' && sub === '/unlock') { needAuth(); checkPin(body.pin); return { ok: true, pinSet: !!S.pin }; }
    if (method === 'PUT' && sub === '/pin') { needAdult(); if (!/^\d{4,8}$/.test(body.pin || '')) throw new E(400, 'Le code PIN doit contenir 4 à 8 chiffres'); S.pin = body.pin; return { ok: true }; }
    if (method === 'POST' && sub === '/link-device') { needAdult(); S.session = { kind: 'device' }; return { ok: true }; }
    if (method === 'GET' && sub === '/devices') { needAdult(); return []; }

    // ----- mode modification
    if (sub.startsWith('/editor') || sub.startsWith('/pages')) needEditor(h);
    if (method === 'GET' && sub === '/editor/meta') return { langs, types: D.seed.types.map((t) => ({ ...t, c: CMAP[t.id] || 'misc' })) };
    if (method === 'GET' && sub === '/editor/words') {
      const nq = norm(q.get('q'));
      return Object.values(S.words).filter((w) => match(w, nq))
        .sort((a, b) => (norm(b.name) === nq) - (norm(a.name) === nq) || norm(b.name).startsWith(nq) - norm(a.name).startsWith(nq) || a.name.localeCompare(b.name, 'fr'))
        .slice(0, 60).map((w) => { const c = wordCell(w); return { k: 'w', id: c.id, fr: c.fr, ...w.labels, img: c.img, c: c.c }; });
    }
    if (method === 'GET' && sub === '/editor/sentences') {
      const nq = norm(q.get('q'));
      return Object.values(S.sentences).filter((s) => match(s, nq)).map(sentCell);
    }
    if (method === 'GET' && sub === '/editor/arasaac') {
      const nq = norm(q.get('q')); if (!nq) throw new E(400, 'Requête invalide');
      return catalog().filter((e) => e.kw.some((k) => norm(k).includes(nq))).slice(0, 48)
        .map((e) => ({ id: e.id, label: e.kw.find((k) => norm(k).includes(nq)) || e.kw[0], thumb: img(e.img) }));
    }
    if ((m = /^\/editor\/words\/(\d+)$/.exec(sub))) {
      const w = S.words[+m[1]]; if (!w) throw new E(404, 'Mot introuvable');
      if (method === 'GET') return { id: w.id, name: w.name, typeId: w.type, img: img(w.img), arasaac: w.arasaac ?? (w.lib ? catalog().find((e) => e.img === w.img)?.id ?? null : null), labels: { fr: w.name, ...w.labels }, editable: !w.lib };
      if (method === 'PUT') {
        if (w.lib) throw new E(403, 'Ce mot vient de la bibliothèque commune : créez plutôt un nouveau mot.');
        applyWord(w, body); return { id: w.id };
      }
    }
    if (method === 'POST' && sub === '/editor/words') { const w = { id: S.next++, lib: false, labels: {} }; applyWord(w, body); S.words[w.id] = w; return { id: w.id }; }

    // ----- phrases
    if ((m = /^\/editor\/sentences\/(\d+)$/.exec(sub))) {
      const t = S.sentences[+m[1]]; if (!t) throw new E(404, 'Phrase introuvable');
      if (method === 'GET') return { id: t.id, img: img(t.img), labels: { fr: t.name, ...t.labels }, editable: true };
      if (method === 'PUT') { applyText(t, body); return { id: t.id }; }
    }
    if (method === 'POST' && sub === '/editor/sentences') { const t = { id: S.next++, labels: {} }; applyText(t, body); S.sentences[t.id] = t; return { id: t.id }; }

    // ----- pages
    if (method === 'POST' && sub === '/pages') { const p = { id: S.next++, labels: {}, cells: [] }; applyPage(p, body); S.pages.push(p); return { id: p.id }; }
    if (method === 'PUT' && sub === '/page-order') {
      const ids = (body.ids || []).map(Number), all = S.pages.map((p) => p.id);
      if (ids.length !== all.length || new Set(ids).size !== ids.length || ids.some((x) => !all.includes(x))) throw new E(400, 'La liste doit contenir chaque page du profil une fois');
      S.pages.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)); return { ok: true };
    }
    if ((m = /^\/pages\/(\d+)$/.exec(sub))) {
      const p = pageById(+m[1]);
      if (method === 'PUT') { applyPage(p, body); return { id: p.id }; }
      if (method === 'DELETE') {
        if (S.pages.length <= 1) throw new E(400, 'Impossible de supprimer la dernière page du profil');
        S.pages = S.pages.filter((x) => x !== p);
        for (const x of S.pages) x.cells = x.cells.map((c) => (c.type === 'page' && c.ref === p.id ? { type: 'empty' } : c));
        return { ok: true };
      }
    }

    if ((m = /^\/pages\/(\d+)\/cells\/(\d+)$/.exec(sub))) {
      const p = pageById(+m[1]), i = +m[2];
      if (method === 'PUT') {
        const k = body.k, ref = +body.ref;
        if (k === 'p' && ref === p.id) throw new E(400, 'Une page ne peut pas renvoyer vers elle-même');
        if (k === 'p') pageById(ref);
        if (k === 'w' && !S.words[ref]) throw new E(404, 'Mot introuvable');
        if (k === 's' && !S.sentences[ref]) throw new E(404, 'Phrase introuvable');
        pad(p, i); p.cells[i] = k === 'e' ? { type: 'empty' } : { type: { w: 'word', s: 'sentence', p: 'page' }[k], ref, hidden: false };
        return page(p, true);
      }
      if (method === 'PATCH') { if (!p.cells[i]) throw new E(404, 'Case introuvable'); p.cells[i].hidden = !!body.hidden; return page(p, true); }
    }
    if ((m = /^\/pages\/(\d+)\/move$/.exec(sub)) && method === 'POST') {
      const p = pageById(+m[1]), a = +body.from, b = +body.to;
      pad(p, Math.max(a, b)); [p.cells[a], p.cells[b]] = [p.cells[b], p.cells[a]]; return page(p, true);
    }
    throw new E(404, 'Introuvable');
  }

  function applyWord(w, body) {
    const labels = body.labels || {};
    if (!String(labels.fr || '').trim()) throw new E(400, 'Le mot en français est obligatoire');
    w.name = labels.fr.trim(); w.type = body.typeId ?? null;
    for (const l of langs) if (l !== 'fr' && l in labels) { if (labels[l].trim()) w.labels[l] = labels[l].trim(); else delete w.labels[l]; }
    if (body.image) { if (!/^data:image\/(png|jpeg|webp);base64,/.test(body.image)) throw new E(400, 'Image illisible'); w.img = body.image; w.arasaac = null; }
    else if (body.arasaacId) { const e = catalog().find((x) => x.id === +body.arasaacId); if (!e) throw new E(502, 'Impossible de récupérer ce pictogramme ARASAAC.'); w.img = e.img; w.arasaac = e.id; }
  }

  function setImage(o, body) {
    if (body.image) { if (!/^data:image\/(png|jpeg|webp);base64,/.test(body.image)) throw new E(400, 'Image illisible'); o.img = body.image; }
    else if (body.arasaacId) { const e = catalog().find((x) => x.id === +body.arasaacId); if (!e) throw new E(502, 'Impossible de récupérer ce pictogramme ARASAAC.'); o.img = e.img; }
  }
  function setLabels(o, labels, field) {
    o[field] = labels.fr.trim();
    for (const l of langs) if (l !== 'fr' && l in labels) { if (labels[l].trim()) o.labels[l] = labels[l].trim(); else delete o.labels[l]; }
  }
  function applyText(t, body) {
    const labels = body.labels || {};
    if (!String(labels.fr || '').trim()) throw new E(400, 'Le texte en français est obligatoire');
    setLabels(t, labels, 'name'); setImage(t, body);
  }
  function applyPage(p, body) {
    const labels = body.labels || {};
    if (!String(labels.fr || '').trim()) throw new E(400, 'Le nom de la page est obligatoire');
    const n = (v) => Math.max(1, Math.min(12, Math.round(+v || 1)));
    setLabels(p, labels, 'title'); p.cols = n(body.cols); p.rows = n(body.rows); p.nav = !!body.nav; setImage(p, body);
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.startsWith('/api/')) return realFetch(input, init);
    const u = new URL(url, 'http://demo'), method = (init.method || 'GET').toUpperCase();
    let body = {}; try { body = init.body ? JSON.parse(init.body) : {}; } catch (e) {}
    await new Promise((r) => setTimeout(r, 120)); // un peu de latence, comme un vrai serveur
    let status = 200, out;
    try { out = route(method, u.pathname, u.searchParams, body, init.headers || {}); if (method !== 'GET') save(); }
    catch (e) { status = e.status || 500; out = { error: e.status ? e.message : 'Erreur interne' }; if (!e.status) console.error(e); }
    return new Response(JSON.stringify(out), { status, headers: { 'content-type': 'application/json' } });
  };
})();
