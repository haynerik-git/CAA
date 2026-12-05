# CAA Loui — v2 (PWA + Node/TypeScript)

Refonte du communicateur à pictogrammes : même base MySQL que l'application Symfony,
nouvelle interface pensée pour des personnes avec des difficultés de communication
(simple, épurée, grandes cibles), et gestion multi-utilisateurs.

```
v2/
├── prototype/   Interface « parler » (une page HTML autonome) — sert de maquette fonctionnelle
├── server/      API Node.js / TypeScript (Fastify) : comptes, profils, tableaux de pictos
└── tools/       Scripts : conversion du dump MySQL, export des données du prototype
```

L'application Symfony n'est pas modifiée et continue de fonctionner : la migration est **additive**.

## Comptes et profils

| Notion | Qui | Contenu |
|---|---|---|
| **Compte** (`user`) | un adulte qui se connecte : parent, éducatrice, orthophoniste… | identifiant, e-mail, mot de passe |
| **Profil** (`profile`) | la personne qui communique (Loui) | pages, phrases, réglages, code PIN du mode aidant |
| **Accès** (`profile_member`) | relie un compte à un profil | rôle `owner`, `editor`, `viewer` ou `device` |

- Un profil peut être partagé entre plusieurs adultes ; un adulte peut gérer plusieurs profils.
- **L'enfant n'a pas de mot de passe** : un adulte se connecte une fois sur la tablette et la
  *relie* au profil (`POST /api/profiles/:id/link-device`). La tablette s'ouvre ensuite directement
  sur la grille pendant un an (révocable). Le mode aidant est protégé par un **code PIN**.
- Les mots de passe Symfony existants (bcrypt `$2y$`) fonctionnent tels quels et sont
  re-chiffrés en **argon2id** à la première connexion. Personne n'a à les changer.
- Sessions par cookie `httpOnly` ; seule l'empreinte SHA-256 du jeton est en base.
  10 tentatives de connexion max par 15 minutes.

Reprise des comptes actuels (migration `001`) :

| Compte | Rôle sur le profil « Loui » |
|---|---|
| `loui` | `device` (compte tablette) |
| `papa` | `owner` |
| `txell` | `editor` |

Toutes les pages de `loui` et la page « Quick Speak » de `papa` rejoignent le profil Loui.

## Mise en route du serveur

Prérequis : Node.js 20+, la base MySQL 8 de l'application.

```bash
# 1. Sauvegarde, puis migration (additive)
mysqldump -u … -p caa > sauvegarde-avant-v2.sql
mysql -u … -p caa < v2/server/migrations/001_profils_multi_utilisateurs.sql

# 2. Serveur
cd v2/server
cp .env.example .env        # puis renseigner DATABASE_URL
npm install
npm run dev                 # http://localhost:3000
```

### Images manquantes

```bash
cd v2/server && npm run images
```

L'outil liste les mots, phrases et pages dont l'image est introuvable dans `IMAGES_DIRS`. Pour
chacune, il indique s'il existe un fichier proche ailleurs dans le projet (autre dossier,
autre majuscule, autre extension). Il ne modifie rien.

### Liste des mots (pour préparer les signes)

```bash
cd v2/server && npm run -s words > mots.csv
```

Le fichier contient une ligne par mot placé dans une page : identifiant, type, puis le mot
dans chaque langue de la base.

### En production (pm2)

```bash
sudo npm install -g pm2
cd v2/server && npm install && npm run build
pm2 start ecosystem.config.cjs     # serveur « caa-loui », NODE_ENV=production
pm2 save && pm2 startup            # puis lancer la commande sudo affichée
```

Mise à jour : `git pull && npm install && npm run build && pm2 restart caa-loui`.
Journal : `pm2 logs caa-loui`.

### API

| Méthode | Route | Accès |
|---|---|---|
| POST | `/api/auth/login` `{login, password}` | public (login ou e-mail) |
| POST | `/api/auth/logout` | connecté |
| GET | `/api/me` | connecté : compte + profils, ou tablette + profil |
| POST | `/api/auth/password` `{current, next}` | adulte |
| GET | `/api/profiles/:id/board` | `device`+ : pages, cases, libellés (fr, es, en, ca, de) |
| GET / PUT | `/api/profiles/:id/settings` | lecture `device`+ ; écriture `editor`+, ou tablette avec PIN |
| POST | `/api/profiles/:id/unlock` `{pin}` | `device`+ : ouvre le mode aidant |
| PUT | `/api/profiles/:id/pin` `{pin}` | `editor`+ |
| POST | `/api/profiles/:id/link-device` | `editor`+ : relie cet appareil au profil |
| GET / DELETE | `/api/profiles/:id/devices[/:sessionId]` | `editor`+ : tablettes reliées, révocation |
| GET / PUT / DELETE | `/api/profiles/:id/members[/:userId]` | `owner` : partage du profil |
| GET | `/media/<fichier>` | images des dossiers Symfony existants |

## Interface

`prototype/index.html` est l'interface actuelle (grille `nb_col × nb_row` et feuilles,
défilement infini entre pages, voix synchronisée, signes, modèles d'écran / couleurs / pictos,
contacteur…). Servie par le serveur (`npm run dev`, puis http://localhost:3000), elle est
branchée sur l'API :

| Situation | Ce que voit l'appareil |
|---|---|
| Personne n'est connecté | écran de connexion (identifiant ou e-mail + mot de passe) |
| Un adulte vient de se connecter | choix du profil : **Ouvrir sur cet appareil** ou **Relier cette tablette** (`editor`+) |
| Tablette reliée | la grille du profil s'ouvre directement, sans mot de passe |

- Pages, pictos et libellés viennent de `/api/profiles/:id/board`, les images de `/media/…`.
- **Mode aidant** (bouton en bas à droite, maintenir appuyé) : sur une tablette reliée, il demande
  le **code PIN** du profil (pavé numérique ; 10 essais par 15 minutes). La rubrique **Compte**
  permet de définir le PIN, changer de profil, relier ou délier la tablette, se déconnecter.
- **Réglages** enregistrés sur le serveur et partagés par les appareils du profil, sauf la voix
  et la taille des pictos, propres à chaque appareil. L'historique « Mes phrases » est propre à
  chaque profil.

### Hors connexion et installation

L'interface est une application web installable (`manifest.webmanifest`, icônes) qui fonctionne sans réseau
grâce à un service worker (`prototype/sw.js`) :

| Contenu | Stratégie |
|---|---|
| page, icônes | réseau d'abord, copie locale si hors connexion |
| `/api/me`, tableau, réglages, statut de la voix | réseau d'abord (5 s), copie locale sinon |
| images `/media/…`, voix `/api/tts` | copie locale d'abord (leur adresse ne change jamais de contenu) |

Après l'ouverture d'un profil, la tablette télécharge en arrière-plan toutes les images et les voix de ses
pages (état dans le mode aidant, rubrique « Hors connexion »). Connexion, déconnexion ou liaison d'une
tablette effacent la copie de `/api/…`. Le mode modification demande une connexion.
Installation : bouton « Installer » du mode aidant (Chrome / Android), ou « Ajouter à l'écran d'accueil »
(Safari). Un service worker n'est accepté que sur **HTTPS** (ou `localhost`).

### Voix d'enfant

Avec une clé Azure « Speech » (l'offre gratuite suffit pour commencer), chaque mot et chaque phrase est lu
par une voix neuronale, la même sur tous les appareils :

```bash
# v2/server/.env
AZURE_SPEECH_KEY=…
AZURE_SPEECH_REGION=westeurope
```

**Garçon ou fille, et langue.** Dans le mode aidant, « Loui est : un garçon / une fille ». La voix est
fixée par le serveur selon le sexe de l'enfant **et la langue choisie** ; seule la **vitesse** se règle
(appliquée à la lecture par la tablette, sans changer la hauteur : effet immédiat, sans retélécharger) :

| Langue | Garçon | Fille |
|---|---|---|
| français | `fr-FR-EloiseNeural`, −15 % | `fr-FR-EloiseNeural`, +10 % |
| espagnol | `es-ES-EstrellaNeural`, +15 % | `es-ES-IreneNeural`, 0 % |
| catalan | `ca-ES-JoanaNeural`, −15 % | `ca-ES-JoanaNeural`, +10 % |

Azure n'a pas de voix de petit garçon : une voix d'enfant ou de jeune femme rendue plus grave sonne plus
naturel qu'une voix d'homme rendue aiguë. Autres langues : voix de l'appareil. Pour changer une voix sur le
serveur : `AZURE_VOICE_ES_GARCON=…`, `AZURE_PITCH_ES_GARCON=…` (voir `.env.example`).

**Si la voix ne change pas** : le mode aidant (rubrique Voix) dit quelle voix parle et pourquoi : pas de
clé Azure (c'est alors la voix de l'appareil, choisie masculine ou féminine d'après son nom quand c'est
possible), ou dernière erreur d'Azure (« service occupé », « ne répond pas »…).

Chaque texte n'est généré **qu'une fois** par voix (le serveur le garde dans `TTS_DIR`, la tablette aussi).
Hors connexion, une phrase jamais entendue est rejouée mot par mot avec les voix déjà gardées, sinon avec la
voix de l'appareil, toujours dans la langue choisie. L'offre gratuite Azure limite à 20 demandes par
minute : le serveur ne dépasse pas 18 demandes par minute (`AZURE_TTS_PER_MINUTE`) et donne la priorité
aux mots touchés par l'enfant ; le téléchargement en arrière-plan attend son tour (quelques minutes après
un changement de voix). Limite de sécurité : `AZURE_TTS_MAX_PER_HOUR` (2000). Sans clé Azure, l'interface garde la voix de l'appareil.

### Application Android (APK)

`v2/android` est une **Trusted Web Activity** : une petite application Android qui ouvre le site en plein
écran avec le moteur de Chrome. Même interface, même mode hors connexion, et les mises à jour du serveur
arrivent sans republier l'APK. Il faut que le site soit en **HTTPS**, et Chrome (ou un navigateur
compatible) sur la tablette ; sinon l'application s'affiche dans une WebView.

Prérequis sur la machine qui construit : Java 17 ou plus, et le kit Android en ligne de commande :

```bash
mkdir -p ~/android-sdk/cmdline-tools && cd ~/android-sdk/cmdline-tools
curl -LO https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
unzip commandlinetools-linux-*.zip && mv cmdline-tools latest
yes | latest/bin/sdkmanager "platforms;android-36" "build-tools;36.0.0"
export ANDROID_HOME=~/android-sdk
```

Construction :

```bash
cd v2/android
cp caa.properties.example caa.properties   # puis caa.url=https://votre-adresse
./build-apk.sh                              # → android/caa-loui.apk
```

À la première construction, le script crée la **clé de signature** (`keystore/caa-loui.jks`, mot de passe
dans `caa.properties`) : **sauvegardez ces deux fichiers**, sans eux les tablettes refuseront les mises à
jour de l'application. Le script affiche ensuite deux lignes à ajouter dans `v2/server/.env`
(`ANDROID_APP_ID`, `ANDROID_CERT_SHA256`) : le serveur publie alors `/.well-known/assetlinks.json` et
l'application s'ouvre sans barre d'adresse. Pour installer : copier l'APK sur la tablette et l'ouvrir
(autoriser « sources inconnues »), ou `adb install caa-loui.apk`. Nouvelle version : augmenter
`caa.versionCode` puis relancer le script.

**Si une barre d'adresse reste affichée en haut** alors que `/.well-known/assetlinks.json` est correct
(vérifiable sur `https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://VOTRE-ADRESSE&relation=delegate_permission/common.handle_all_urls`) :
mettre **Chrome comme navigateur par défaut** de la tablette. Sur certaines marques (Xiaomi…), le
navigateur maison est réglé par défaut ; il ouvre alors le site dans un onglet intégré, toujours avec la
barre d'adresse. Après un changement de `assetlinks.json` : désinstaller puis réinstaller l'application.

### Avatar 3D (langue des signes)

Quand on appuie sur « Dire » (option « Montrer les signes »), un avatar 3D signe chaque mot
décrit dans le fichier de la langue choisie (`v2/prototype/avatar/signes-fr.csv` pour la LSF,
`signes-ca.csv` pour la LSC…), une ligne par étape du geste. L'atelier
`/avatar/atelier.html` sert à essayer et régler un geste. La page `/avatar/validation.html` sert à valider ou corriger chaque signe en le comparant à sa vidéo de référence ; les décisions sont gardées dans `v2/server/data/signes/` (hors git). Le format est décrit dans
[`v2/avatar/LISEZMOI.md`](avatar/LISEZMOI.md).

### Mode modification

Dans le mode aidant, **✎ Modifier les pages** (adulte `editor` / `owner`, ou tablette après le PIN) :

- toucher une case : modifier le mot, le remplacer, le **masquer** (il garde sa place) ou le **retirer**
  (la case devient vide : les autres pictos ne bougent pas, l'enfant garde ses repères) ;
- **glisser** une case sur une autre : elles échangent leur place ;
- **taille de la case**, propre à cette place dans cette page (le même mot peut être 1 × 1 sur une page
  et 4 × 4 sur une autre) : quadrillage de la place disponible, jusqu'à 6 × 6. Une grande case part de sa place
  (coin en haut à gauche) et prend les cases **vides** à sa droite et en dessous, sans dépasser le bord
  de la feuille (nb_col × nb_row). Gardé dans `page_order.size_cell` (« 2x2 »). Si la page change de
  taille ou qu'une case recouverte se remplit, la grande case redevient 1 × 1 à l'affichage ;
- toucher une case vide **+** : y mettre un mot existant (recherche), une phrase, un lien vers une page,
  ou **créer un nouveau mot** : nom, couleur (type de mot), traductions, et une image —
  pictogramme **ARASAAC**, **photo** prise avec la tablette ou image importée (réduite à 512 px) ;
- un mot de la bibliothèque commune (`word.user_id` vide) ne se modifie pas : on en crée une copie ;
- **Déplacer vers une autre case…** : vers n'importe quelle feuille de la page ;
- **signe** d'un mot (LSF, Makaton) : dans « Modifier ce mot », filmer ou importer la vidéo, la voir,
  la supprimer (vidéo gardée sur la tablette) ;
- **phrases** : créer (texte, traductions, image) et modifier ;
- **pages** : « ＋ Nouvelle page » dans la barre, et « Réglages de la page » : nom, image, colonnes × lignes,
  affichage dans la barre, place dans la barre, suppression (les liens vers elle deviennent des cases vides) ;
- **↶ Annuler** : revient sur les dernières opérations sur les cases et les réglages de pages
  (pas sur la création ou la modification d'un mot, ni sur la suppression d'une page).

Les modifications vont dans les tables Symfony (`page_order`, `word`, `word_translation`) et se voient
aussi dans l'ancienne application. Les images sont enregistrées dans `assets/images` (`UPLOAD_DIR`).

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/api/profiles/:id/board/edit` | tableau avec cases masquées et vides (position = index) |
| GET | `/api/profiles/:id/editor/meta` | langues et types de mots |
| GET | `/api/profiles/:id/editor/words?q=` · `/sentences?q=` · `/arasaac?q=&lang=` | recherche |
| GET / POST / PUT | `/api/profiles/:id/editor/words[/:wordId]` | lire, créer, modifier un mot |
| PUT / PATCH | `/api/profiles/:id/pages/:pageId/cells/:index` | contenu / masquage (`hidden`) ou taille (`size: [col, lignes]`) d'une case |
| POST | `/api/profiles/:id/pages/:pageId/move` `{from, to}` | échanger deux cases |
| GET / POST / PUT | `/api/profiles/:id/editor/sentences[/:sentenceId]` | lire, créer, modifier une phrase |
| POST / PUT / DELETE | `/api/profiles/:id/pages[/:pageId]` | créer, régler, supprimer une page |
| PUT | `/api/profiles/:id/page-order` `{ids}` | ordre des pages |
| GET | `/api/tts?l=fr&v=…&p=15&r=0.9&t=…` · `/api/tts/status` | voix d'enfant (toute session) |

Ces routes demandent `editor`+, ou, pour une tablette, le PIN dans l'en-tête `x-aide-pin`.

Sans serveur (fichier ouvert seul, ou `python3 -m http.server`), l'interface retombe sur les
fichiers générés à partir d'un dump :

```bash
cd v2/tools
python3 mysql2sqlite.py /chemin/Dump.sql caa.sqlite
pip install pillow
python3 export_board.py --sqlite caa.sqlite --out ../prototype \
    --images ../../public/img ../../assets/images
# puis servir v2/prototype (ou lancer le serveur, qui le sert sur /)
```

Les fichiers générés (`data.json`, `images-*.json`) et les vidéos de signes contiennent des
**données personnelles** : ils sont exclus du dépôt par `v2/.gitignore`.

## Démo sans serveur

```bash
pip install pillow
python3 v2/tools/build_demo.py      # → v2/demo/dist/caa-demo.html (non versionné)
```

Une seule page HTML à ouvrir dans un navigateur : l'interface réelle, un faux serveur dans la page
(`demo/mock-api.js`, mêmes routes et mêmes règles que l'API) et des données **fictives**
(`demo/seed.json`, pictogrammes ARASAAC uniquement). Identifiant `parent`, mot de passe `demo`,
PIN `1234`. Les modifications restent dans le navigateur ; « Réinitialiser la démo » repart de zéro.

## Prochaines étapes

1. ~~Brancher l'interface sur l'API avec écran de connexion et liaison de la tablette.~~ Fait.
2. ~~Hors connexion, installable, APK Android~~ fait. Reste : réécriture React + TypeScript (Vite) quand
   l'interface se stabilise.
3. ~~Voix d'enfant Azure, gardée hors connexion~~ fait (clé Azure à fournir).
4. ~~Mode édition complet~~ fait.
5. Vidéos de signes stockées sur le serveur et partagées entre les adultes du profil.

## ⚠️ Sécurité du dépôt

Le dépôt est **public**. Le mot de passe MySQL (`.env`) et deux clés API Gemini
(`src/Controller/SpeakerController.php`) y sont visibles, y compris dans l'historique git.
Il faut **révoquer les clés**, **changer le mot de passe** et déplacer ces valeurs dans un
`.env.local` non versionné (ou passer le dépôt en privé).
