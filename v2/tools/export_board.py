#!/usr/bin/env python3
"""
Génère les données du prototype (v2/prototype) à partir de la base convertie en SQLite.

    python3 mysql2sqlite.py Dump.sql caa.sqlite
    python3 export_board.py --sqlite caa.sqlite --out ../prototype \
        --images ../../public/img ../../assets/images

Produit dans --out :
    data.json      pages, cases (pictos / liens / phrases), libellés fr+es
    images-1.json  images de l'écran d'ouverture (chargées en premier)
    images-2.json  toutes les autres images (chargées en arrière-plan)

Ces fichiers contiennent des données personnelles (noms, photos) : ils sont
exclus du dépôt par .gitignore. Dépendance : Pillow (pip install pillow).
"""
import argparse, base64, hashlib, io, json, os, re, sqlite3, unicodedata
from PIL import Image

CMAP = {1: 'verb', 10: 'verb', 11: 'verb', 22: 'verb', 2: 'noun', 16: 'noun', 21: 'noun', 3: 'soc',
        4: 'adj', 8: 'adj', 9: 'adj', 5: 'pron', 6: 'misc', 12: 'misc', 13: 'misc', 7: 'red'}
PRON = {'je', 'tu', 'il', 'elle', 'on', 'nous', 'vous', 'ils', 'elles', 'moi', 'toi'}


def role(fr, t):
    l = fr.lower().strip()
    if l in PRON:
        return 'pron'
    if CMAP.get(t) == 'verb' and re.search(r'(er|ir|re|oir)$', l) and len(l.split()) <= 3:
        return 'verb'
    if CMAP.get(t) == 'adj':
        return 'adj'
    return 'noun'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--sqlite', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--images', nargs='+', required=True, help="dossiers d'images du projet Symfony")
    ap.add_argument('--size', type=int, default=200, help='taille max des images (px)')
    ap.add_argument('--quality', type=int, default=70, help='qualité WebP')
    a = ap.parse_args()

    db = sqlite3.connect(a.sqlite)
    db.row_factory = sqlite3.Row
    src = {}
    for d in a.images:
        for f in os.listdir(d):
            src[unicodedata.normalize('NFC', f)] = os.path.join(d, f)

    imgs, blobs = {}, {}

    def img(fn):
        if not fn:
            return None
        fn = unicodedata.normalize('NFC', fn)
        if fn in imgs:
            return imgs[fn]
        p = src.get(fn)
        if not p:
            imgs[fn] = None
            return None
        try:
            im = Image.open(p).convert('RGBA')
            im.thumbnail((a.size, a.size))
            bg = Image.new('RGBA', im.size, (255, 255, 255, 255))
            bg.alpha_composite(im)
            buf = io.BytesIO()
            bg.convert('RGB').save(buf, 'WEBP', quality=a.quality, method=6)
            key = hashlib.md5(fn.encode()).hexdigest()[:10]
            blobs[key] = base64.b64encode(buf.getvalue()).decode()
            imgs[fn] = key
        except Exception as e:  # image illisible : la case affichera son mot
            print('image ignorée', fn, e)
            imgs[fn] = None
        return imgs[fn]

    def tr(table, col, fk, i, lang):
        r = db.execute(f'select {col} from {table} where {fk}=? and lang_id=? and {col} is not null and {col}<>"" '
                       f'order by id desc limit 1', (i, lang)).fetchone()
        return r[0].strip() if r else None

    nav = [r['id'] for r in db.execute('select id from page where visible=1 order by display_order, id')]
    todo, inc = list(nav), []
    while todo:
        p = todo.pop(0)
        if p in inc:
            continue
        inc.append(p)
        todo += [r[0] for r in db.execute("select page_picto_id from page_order where page_id=? and type='page' "
                                          "and page_picto_id is not null", (p,))]

    pages = []
    for pid in inc:
        p = db.execute('select * from page where id=?', (pid,)).fetchone()
        cells = []
        for o in db.execute('select * from page_order where page_id=? order by order_display, id', (pid,)):
            t = o['type']
            if o['hidden'] == 1 or t not in ('word', 'page', 'sentence'):
                cells.append(None)
            elif t == 'word':
                w = db.execute('select * from word where id=?', (o['word_id'],)).fetchone()
                if not w:
                    cells.append(None)
                    continue
                fr = tr('word_translation', 'name', 'word_translation_id', w['id'], 1) or w['name']
                es = tr('word_translation', 'name', 'word_translation_id', w['id'], 2) or fr
                cells.append({'k': 'w', 'id': w['id'], 'fr': fr, 'es': es, 'img': img(w['filename']),
                              'c': CMAP.get(w['type_id'], 'misc'), 'r': role(fr, w['type_id'])})
            elif t == 'page':
                cells.append({'k': 'p', 'to': o['page_picto_id']} if o['page_picto_id'] else None)
            else:
                s = db.execute('select * from sentences where id=?', (o['sentence_id'],)).fetchone()
                if not s:
                    cells.append(None)
                    continue
                fr = tr('sentences_translation', 'sentence', 'sentence_translation_id', s['id'], 1) or s['name']
                es = tr('sentences_translation', 'sentence', 'sentence_translation_id', s['id'], 2) or fr
                cells.append({'k': 's', 'id': s['id'], 'fr': fr, 'es': es, 'img': img(s['filename'])})
        while cells and cells[-1] is None:
            cells.pop()
        fr = tr('page_translation', 'name', 'page_id', pid, 1) or p['title']
        es = tr('page_translation', 'name', 'page_id', pid, 2) or p['title']
        pages.append({'id': pid, 'fr': fr, 'es': es, 'img': img(p['filename']), 'cols': p['nb_col'] or 5,
                      'rows': p['nb_row'] or 4, 'nav': pid in nav, 'cells': cells})

    # Images prioritaires : icônes des pages + première page de la liste
    first = next(p for p in pages if p['nav'])
    pri = {p['img'] for p in pages if p['nav'] and p['img']}
    for c in first['cells']:
        if c and c.get('img'):
            pri.add(c['img'])
        if c and c.get('k') == 'p':
            t = next((q for q in pages if q['id'] == c['to']), None)
            if t and t['img']:
                pri.add(t['img'])

    os.makedirs(a.out, exist_ok=True)
    dump = lambda name, obj: json.dump(obj, open(os.path.join(a.out, name), 'w', encoding='utf-8'),
                                       ensure_ascii=False, separators=(',', ':'))
    dump('data.json', {'pages': pages})
    dump('images-1.json', {k: v for k, v in blobs.items() if k in pri})
    dump('images-2.json', {k: v for k, v in blobs.items() if k not in pri})
    print(f"{len(pages)} pages ({len(nav)} dans la liste), {sum(len(p['cells']) for p in pages)} cases, "
          f"{len(blobs)} images ({len(pri)} prioritaires), {sum(1 for v in imgs.values() if not v)} introuvables")


if __name__ == '__main__':
    main()
