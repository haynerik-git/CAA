#!/usr/bin/env python3
"""
Construit la démo autonome de CAA Loui v2 : une seule page HTML, sans serveur.

  python3 v2/tools/build_demo.py            # écrit v2/demo/dist/caa-demo.html

La page = l'interface réelle (v2/prototype/index.html)
        + un faux serveur dans la page (v2/demo/mock-api.js)
        + des données FICTIVES (v2/demo/seed.json) et leurs pictogrammes ARASAAC
          (assets/images, réduits en WebP 192 px)
        + un petit guide « Comment tester ».
Prérequis : pip install pillow
"""
import base64
import io
import json
import pathlib
import sys

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[2]
V2 = ROOT / 'v2'
IMAGES = ROOT / 'assets' / 'images'
OUT = V2 / 'demo' / 'dist' / 'caa-demo.html'


def picto(name: str) -> str:
    """Pictogramme en data URL WebP 192 px, sur fond blanc (comme dans les cartes)."""
    im = Image.open(IMAGES / f'{name}.png').convert('RGBA')
    im.thumbnail((192, 192))
    bg = Image.new('RGBA', im.size, 'white')
    bg.alpha_composite(im)
    buf = io.BytesIO()
    bg.convert('RGB').save(buf, 'WEBP', quality=82)
    return 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode()


GUIDE = """
<style>
.demo{position:fixed;left:12px;bottom:12px;z-index:25;width:min(380px,calc(100vw - 90px));background:#17181c;color:#fff;border-radius:18px;box-shadow:0 12px 30px rgba(0,0,0,.3);font:15px/1.45 "Atkinson Hyperlegible",system-ui,sans-serif;-webkit-user-select:text;user-select:text}
.demo>button.dh{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;min-height:46px;padding:10px 16px;cursor:pointer;font-weight:700;font-size:16px}
.demo>button.dh:focus-visible{outline:3px solid #8fb0ff;outline-offset:2px;border-radius:18px}
.demo .dh i{margin-left:auto;font-style:normal;opacity:.8}
.demo .db{padding:0 16px 14px;max-height:60vh;overflow:auto}
.demo.min{width:auto}.demo.min .db{display:none}.demo.min>button.dh{min-height:44px;padding:8px 14px}
.demo ol{margin:0;padding-left:20px}.demo li{margin:6px 0}
.demo b{color:#ffe07a}
.demo kbd{font:inherit;background:#2c2f37;border-radius:6px;padding:1px 6px;color:#ffe07a;font-weight:700}
.demo p{margin:8px 0 0;color:#c9ccd3;font-size:13px}
.demo .dr{display:flex;gap:8px;margin-top:12px}
.demo .dr button{flex:1;min-height:44px;border-radius:12px;border:0;font:inherit;font-weight:700;cursor:pointer;background:#2c2f37;color:#fff}
.demo .dr button.warn{background:#a51d1d}
html.editing .demo{display:none}
.dhint{margin:0!important;padding:12px 14px;border-radius:14px;background:#fff4cc;color:#3b2f00!important;font-size:16px!important}
.dhint kbd{font:inherit;font-weight:700;background:#fff;border:1px solid #e0b93a;border-radius:6px;padding:0 6px}
</style>
<aside class="demo" id="demo" aria-label="Guide de la démo">
  <button class="dh" id="demoh" aria-expanded="false"><span id="demot">Comment tester ?</span><i id="demoi">Ouvrir</i></button>
  <div class="db">
    <ol>
      <li>Connexion : identifiant <kbd>parent</kbd>, mot de passe <kbd>demo</kbd>, puis <b>Ouvrir sur cet appareil</b>.</li>
      <li>Touchez des pictos pour faire une phrase (« je vouloir jouer »), puis <b>Dire</b>.</li>
      <li>Maintenez le bouton ⚙ en bas à droite 1,5 s : réglages, puis <b>✎ Modifier les pages</b>.</li>
      <li>Touchez une case : modifier, masquer, retirer. Touchez un <b>+</b> : ajouter un mot existant ou <b>créer un mot</b> (pictogramme, photo ou image). Glissez une case sur une autre pour les échanger.</li>
      <li>Page <b>Jouer</b> : touchez <b>hélicoptère</b>, puis <b>Dire</b> : l'avatar 3D signe le mot (glissez sur lui pour le voir de côté).</li>
      <li>Réglages, <b>Relier cette tablette</b> : elle s'ouvre ensuite sans mot de passe ; le mode aidant demande le PIN <kbd>1234</kbd>.</li>
    </ol>
    <p>Données fictives, gardées dans ce navigateur seulement. Pictogrammes : Sergio Palao, ARASAAC, licence CC BY-NC-SA. La recherche de pictogrammes porte ici sur une petite sélection, pas sur tout ARASAAC.</p>
    <div class="dr"><button id="demor" class="warn">Réinitialiser la démo</button></div>
  </div>
</aside>
<script>
{
const box=document.getElementById('demo'),h=document.getElementById('demoh'),r=document.getElementById('demor');
/* réduit par défaut : une pastille qui ne cache ni la connexion ni la grille */
const setMin=m=>{box.classList.toggle('min',m);h.setAttribute('aria-expanded',String(!m));document.getElementById('demoi').textContent=m?'Ouvrir':'Réduire';document.getElementById('demot').textContent=m?'Comment tester ?':'Démo de test'};
setMin(true);h.onclick=()=>setMin(!box.classList.contains('min'));
/* les identifiants de la démo, directement dans l'écran de connexion */
const gb=document.getElementById('gbox');
new MutationObserver(()=>{const f=document.getElementById('lf');if(f&&!gb.querySelector('.dhint'))f.insertAdjacentHTML('beforebegin','<p class="dhint">Démo : identifiant <kbd>parent</kbd>, mot de passe <kbd>demo</kbd>. Code PIN de la tablette : <kbd>1234</kbd>.</p>')}).observe(gb,{childList:true});
let armed=false;r.onclick=()=>{if(!armed){armed=true;r.textContent='Tout effacer ? Toucher pour confirmer';setTimeout(()=>{armed=false;r.textContent='Réinitialiser la démo'},4000);return}window.demoReset()};
}
</script>
"""


def main() -> None:
    seed = json.loads((V2 / 'demo' / 'seed.json').read_text(encoding='utf-8'))
    names = {w[4] for w in seed['words'] + seed['library']} | {s[3] for s in seed['sentences']} | {p['img'] for p in seed['pages']}
    img = {n: picto(n) for n in sorted(names)}
    demo = {'img': img, 'seed': seed}
    data = json.dumps(demo, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')

    page = (V2 / 'prototype' / 'index.html').read_text(encoding='utf-8')
    mock = (V2 / 'demo' / 'mock-api.js').read_text(encoding='utf-8')
    anchor = '<script>\n{'
    if page.count(anchor) != 1 or page.count('<title>CAA Loui – Mes pages</title>') != 1:
        sys.exit("index.html a changé : point d'insertion introuvable")
    page = page.replace('<title>CAA Loui – Mes pages</title>', '<title>CAA Loui – Démo</title>')
    # Pas d'installation ni de service worker dans la démo : elle tient en une page.
    import re
    page = re.sub(r'<link rel="(manifest|icon|apple-touch-icon)"[^>]*>\n?', '', page)
    if page.count('  registerSW();\n') != 1:
        sys.exit("index.html a changé : appel registerSW() introuvable")
    page = page.replace('  registerSW();\n', '', 1)
    # Avatar 3D : le module et le fichier des signes sont inclus dans la page (pas de serveur).
    av_js = (V2 / 'prototype' / 'avatar' / 'avatar.js').read_text(encoding='utf-8')
    av_csv = {f.stem.split('-', 1)[1]: f.read_text(encoding='utf-8') for f in sorted((V2 / 'prototype' / 'avatar').glob('signes-*.csv'))}
    js = lambda x: json.dumps(x, ensure_ascii=False).replace('</', '<\\/')
    avatar = (f'<script>window.AVATAR_CSV={js(av_csv)};'
              f'window.AVATAR_URL=URL.createObjectURL(new Blob([{js(av_js)}],{{type:"text/javascript"}}));</script>')
    link = ' <a href="/avatar/atelier.html" target="_blank" rel="noopener">Atelier des signes</a> : essayer et régler un geste. <a href="/avatar/validation.html" target="_blank" rel="noopener">Validation des signes</a> : comparer chaque signe à sa vidéo, le corriger et le valider.'
    if page.count(link) != 1:
        sys.exit("index.html a changé : lien de l'atelier introuvable")
    page = page.replace(link, '', 1)
    page = page.replace(anchor, f'<script>window.DEMO={data};</script>\n{avatar}\n<script>\n{mock}\n</script>\n{GUIDE}\n{anchor}', 1)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(page, encoding='utf-8')
    print(f'{OUT.relative_to(ROOT)} : {len(page) // 1024} Ko, {len(img)} pictogrammes')


if __name__ == '__main__':
    main()
