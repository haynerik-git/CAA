# Avatar 3D en langue des signes

L'avatar est un personnage en 3D, dessiné dans le navigateur. Il n'y a pas de modèle à
télécharger ni de service extérieur. Chaque langue a sa propre langue des signes, donc son fichier :

| langue de l'application | langue des signes | fichier |
|---|---|---|
| français | LSF | [`signes-fr.csv`](../prototype/avatar/signes-fr.csv) |
| catalan | LSC | [`signes-ca.csv`](../prototype/avatar/signes-ca.csv) |
| espagnol | LSE | [`signes-es.csv`](../prototype/avatar/signes-es.csv) |

L'avatar prend le fichier de la langue choisie dans l'application. Si un mot n'est pas dans ce
fichier, il n'est pas signé : la carte du picto s'affiche à sa place. Dans l'application, il
apparaît quand on appuie sur « Dire », mot par mot. Un mot qui a aussi une vidéo filmée suit le
réglage « montrer d'abord l'avatar ou la vidéo ».

Pour essayer un geste : ouvrir **`/avatar/atelier.html`** sur le serveur (lien dans les
réglages, rubrique « Langue des signes »). On y colle des lignes et on voit l'avatar signer
tout de suite. L'atelier signale chaque mot qu'il ne comprend pas, propose une vue de côté et
un zoom sur les mains.

## Les fichiers `signes-xx.csv`

Il s'ouvre dans Excel ou LibreOffice. Le séparateur est le point-virgule ; la virgule et la
tabulation sont aussi acceptées. La première ligne donne le nom des colonnes. Ensuite, il y a
**une ligne par étape et par main**.

| colonne | contenu | exemple |
|---|---|---|
| `mot` | le mot, dans la langue du fichier. D'autres écritures : séparer par `/` | `voler / vouloir` |
| `etape` | 1, 2, 3… Deux lignes avec le même numéro = les deux mains en même temps | `1` |
| `main` | `droite`, `gauche` ou `deux` (même geste, en miroir) | `droite` |
| `forme` | forme de la main (liste ci-dessous) | `plate` |
| `lieu` | où se trouve la main, plus des décalages | `neutre centre haut` |
| `paume` | vers où regarde la paume | `bas` |
| `doigts` | vers où pointent les doigts (la main, si elle est fermée) | `avant` |
| `mouvement` | mouvements pendant l'étape, séparés par `+` | `tourner` |
| `repetitions` | nombre de fois | `4` |
| `duree` | durée de l'étape en secondes (facultatif) | `1.5` |
| `visage` | expression, séparées par `+` | `sourcils levés` |
| `note` | texte libre, affiché dans l'atelier | `les pales` |

Les accents et les majuscules sont facultatifs. Une main absente d'une étape reste où elle
était, au repos au début.

**Formes** : `plate`, `platep` (main à plat, pouce levé à l'écart), `cinq` (doigts écartés), `poing`, `a` (poing, pouce le long), `pouce` (poing, pouce sorti), `bravo` (pouce levé poing fermé, comme 👍 : à orienter paume `dedans`, doigts `avant` ; aussi `super`),
`index`, `v`, `l`, `y`, `c`, `o`, `pince`, `griffe`, `crochet`, `bec` (doigts pliés à
angle droit), `corne`, `repos`. Celles de l'alphabet : `b`, `d`, `e`, `f`, `g`, `i`, `k`,
`r` (doigts croisés), `t`, `u` (deux doigts serrés), `w`, `trois` (trois doigts serrés). Pour compter : `quatre` (quatre doigts écartés, pouce replié), `troisp` (pouce, index et majeur). Crochues : `crochet` (index), `lcrochet` (L), `vcrochet` (V).
Autres : `indexc` (index courbé en C, le reste replié), `majeur` (main à plat, majeur plié), `cinqmaj` (doigts écartés, majeur plié), `petitc` (petit C pouce-index), `ily` (pouce, index et petit doigt).
**Forme réglée doigt par doigt** : `doigts` puis 5 lettres pour pouce, index, majeur, annulaire, petit doigt, et `e` si les doigts
sont écartés. Doigts : `t` tendu, `p` plié à la base, `m` arrondi, `c` crochu, `f` replié. Pouce : `t` écarté, `p` le long de la main,
`m` arrondi vers les doigts, `f` replié. Ex. `doigts ptptt` = main à plat, majeur plié ; `doigts tttff e`. Aussi après `devient`.

**Lieux** : `neutre` (devant la poitrine), `poitrine`, `ventre`, `epaule`, `cou`, `menton`,
`bouche`, `nez`, `joue`, `yeux`, `tempe`, `front`, `tete` (dessus), `oreille`, `cote`,
`devant visage`, `repos`. Par rapport à l'autre main : `autre main` (sur sa paume),
`dos autre main`, `bout autre main` (sur le bout de ses doigts), `poignet autre main`, `coude autre main`
(la paume contre le coude de l'autre bras).

**Décalages**, après le lieu : `haut`, `bas`, `avant`, `loin`, `proche`, `gauche`, `droite`,
`dedans`, `dehors`, `centre`, `dessus`, `dessous`. Exemple : `neutre centre haut`.
`coude` ne déplace pas la main : le coude se lève vers la hauteur de l'épaule (bras d'une pelleteuse, ailes…).
Exemple : `poitrine avant dehors coude`.

**Directions**, pour la paume et les doigts : `haut`, `bas`, `avant` (vers l'enfant qui
regarde), `soi` (vers le personnage), `gauche`, `droite` (celles du personnage), `dedans`
(vers le milieu du corps), `dehors`. On peut les combiner : `avant haut`.

**Mouvements** :
- `tourner` : la main tourne à plat, comme une hélice ;
- `balancer` : la main pivote d'un côté à l'autre ;
- `secouer` : le poignet tourne ;
- `tapoter` : toucher plusieurs fois ;
- `cercle`, `zigzag`, `vibrer`, `agiter doigts` (un doigt après l'autre), `agiter doigts ensemble` (« bouger les doigts en vague » : tous en même temps), `ouvrir fermer` (les doigts tendus de la forme se plient et se redressent — V : index et majeur seulement ; une main fermée s'ouvre en entier — autant de fois que `repetitions`, et revient à sa forme), `secouer haut bas` (allers-retours verticaux rapides, autant que `repetitions`), `gauche droite` / `droite gauche`
  (la main traverse tout l'espace devant le corps, de sa gauche à sa droite ou l'inverse ; 2 fois = aller et retour) ;
- `demi cercle haut`, `demi cercle milieu`, `demi cercle bas` : demi-cercle de 12 cm devant le corps, par l'extérieur,
  en partant du haut (vers le bas), du milieu du corps (par le haut, comme un arc-en-ciel) ou du bas (vers le haut) ;
  2 fois = aller et retour ;
- nombre de fois propre à un mouvement : `x` et le nombre après lui, ex. `ouvrir fermer x4 + gauche droite` = la main
  s'ouvre et se ferme 4 fois pendant une seule traversée (sinon la colonne `repetitions` vaut pour tous) ;
- sens du premier mouvement du poignet inversé : `inverse` après lui, ex. `hocher inverse` (plier le poignet vers le haut
  d'abord), `secouer inverse x2` ;
- `alterne` (avec `deux`) : la seconde main fait le même mouvement décalé d'un demi-cycle (« en alternance ») ;
- `hocher` : le poignet se plie vers le bas et revient ;
- `basculer` : la main penche vers le visage, comme un verre qu'on boit ;
- `tracer j`, `tracer z` : dessiner la lettre ;
- une direction (`haut`, `avant`, `soi`…) : la main se déplace, en aller-retour si
  `repetitions` est plus grand que 1 ;
- `vers menton` (vers un lieu) ;
- `devient poing` (changer de forme), `ouvrir`, `fermer`.

**Visage** : `sourire`, `neutre`, `sourcils levés`, `sourcils froncés`, `joues gonflées`,
`bouche o`, `bouche ouverte`, `oui de la tete`, `non de la tete`, `tete penchee`,
`yeux fermes`, `langue` (tirer la langue : la langue sort sur le personnage dessiné ; les personnages réalistes ne font qu'entrouvrir la bouche).

## Exemple : hélicoptère

```
mot;etape;main;forme;lieu;paume;doigts;mouvement;repetitions;duree;visage;note
hélicoptère;1;gauche;index;neutre centre;dedans;haut;;;;;L'index tendu : le mât
hélicoptère;1;droite;plate;bout autre main;bas;avant;tourner;4;1.8;joues gonflées;Les pales
```

## Valider, corriger et créer des signes

La page **`/avatar/validation.html`** est réservée aux adultes éditeurs ou propriétaires d'un
profil, connectés. On l'ouvre aussi depuis les réglages, rubrique « Langue des signes ».

- **L'avatar et la vidéo de référence** restent visibles côte à côte pendant qu'on édite. L'avatar
  rejoue le geste en boucle, et chaque changement se voit tout de suite. On peut le voir de côté ou
  zoomer sur les mains, et ralentir la vidéo.
- **Éditer** : chaque étape se règle avec des boutons en français :
  - la forme de la main, choisie sur des images ;
  - l'endroit (bouche, poitrine, autre main…) et un décalage (plus haut, plus en avant…) ;
  - la direction de la paume et des doigts ;
  - le mouvement, le nombre de fois, la durée et le visage. Les mouvements sont rangés par famille : les doigts
    (agiter, bouger en vague, ouvrir et fermer, s'ouvrir, se fermer, changer en), le poignet (tourner, pivoter, plier…), le trajet de la main
    (en trois directions qui se cumulent : monter / descendre, gauche / droite, avant / vers lui — ex. monter + vers sa droite
    = en diagonale — et les formes de trajet : cercle, demi-cercles, aller vers…), toute la main (trembler, secouer de haut en bas). Un par famille, et les familles se cumulent :
    `agiter doigts + avant` avec 2 fois = les doigts remuent pendant que la main fait deux allers-retours ;
  - « + Ajouter une étape » et « + Une autre main en même temps ».
- **Proposer un geste en quelques mots** : par exemple « main plate qui tape deux fois sur la
  poitrine, puis monte vers la bouche ». La page le transforme en étapes et l'avatar le montre ;
  elle dit ce qu'elle a compris et ce qu'elle n'a pas compris, et on ajuste ensuite.
- **+ Nouveau signe** : créer le signe d'un mot qui n'en a pas.
- **Enregistrer** : « Enregistrer et valider » (l'application l'utilise aussitôt), « À revoir plus
  tard », « Annuler mes changements », « Retirer ce signe », « Revenir au geste d'origine ». La page
  prévient si on quitte un signe sans enregistrer.

Les décisions sont gardées sur le serveur, dans `v2/server/data/signes/<langue>.json`, hors git : un
`git pull` ne les efface pas. L'application lit les signes par `/api/signs/<langue>`, corrections
appliquées. Pour les mettre dans le projet, il suffit de copier les lignes corrigées dans
`v2/prototype/avatar/signes-<langue>.csv`. L'index des vidéos de référence est dans
`v2/prototype/avatar/sources-<langue>.json`.

### Personnage réaliste

L'avatar affiche par défaut un personnage réaliste (`prototype/avatar/garcon.glb`, 5 Mo, téléchargé une fois puis
gardé hors connexion ; aussi `garcon2.glb`, `fille.glb`, `fille2.glb`, au choix dans les réglages et dans la page de
validation) : des enfants de la bibliothèque gratuite **Microsoft Rocketbox** (licence MIT,
`modele/LICENSE-Rocketbox.txt`), avec un squelette complet (3 phalanges par doigt, pouce) et 28 expressions du
visage (sourire, sourcils, joues, bouche, paupières…). `src/rig.js` pose ses os d'après les mêmes calculs que le
personnage dessiné (mains, coude, limites du corps) ; les endroits du visage sont recalés sur des repères mesurés
sur sa tête (nez, bouche, menton, joues, yeux, tempes, front, oreilles). Le dessin reste affiché pendant le
chargement et si le modèle ne se charge pas ; l'application propose « Personnage : Réaliste / Dessiné (plus léger) »
dans les réglages. `new Avatar(el, { modele: '/avatar/garcon.glb' })`. Pour changer de personnage :
`modele/convertir.js` (FBX Rocketbox -> GLB).

### Anticollision et fluidité

- Chaque geste est **préparé à l'avance** (60 images par seconde) quand il commence, puis rejoué : les bras sont
  calculés dans l'ordre, chaque image partant de la précédente (`bake` dans `src/avatar.js`).
- **Anticollision** (`src/corps.js`) : tête (ellipsoïde), cou et buste (sections elliptiques). Le milieu de la paume
  reste hors du corps (le contour est lissé, la main glisse autour au lieu de faire un angle) ; le coude, le haut
  du bras et l'avant-bras ne traversent ni le buste ni la tête ; le coude ne passe pas devant le milieu du corps.
- **Les deux bras** : avant-bras et mains ne se traversent pas. Quand ils se croisent (signes en X), le bras qui
  passe devant (la main la plus en avant, sinon la droite) avance un peu et l'autre recule un peu, en douceur. Les
  mains peuvent se toucher (paume contre paume, doigts croisés, une main sur l'autre) mais pas passer au travers.
- **Continuité** : le coude change de place d'au plus 8° par image, avec un peu d'inertie ; pendant un mouvement
  (tapoter, monter-descendre…) il reste près de sa place et c'est l'avant-bras qui pivote ; lissage final d'environ
  30 ms (main) et 50 ms (coude), sans retard.
- **Durée des trajets** selon la distance : 0,3 s pour un petit déplacement, jusqu'à 0,75 s pour traverser l'espace.
- Le buste et les épaules ne bougent plus : les endroits des gestes restent exacts.
- Le visage du personnage réaliste est recalé par une déformation continue (exacte sur chaque repère).
- Mesures sur les 1020 signes (avant -> après) : bras dans le corps 302 -> 16, paume dans le corps 36 -> 0,
  bras qui se traversent 215 -> 52 (avant-bras) ,
  signes avec des à-coups du coude 844 -> 62 (surtout des mains très hautes, où l'avant-bras court de l'enfant
  oblige le coude à monter).

### Limites du corps

- L'avatar respecte les limites d'un vrai bras (`src/anatomie.js`) : l'avant-bras ne tourne que d'environ 90°
  de chaque côté de la position « poignée de main », le poignet ne se plie pas au-delà de ses butées. Pour
  chaque pose, le coude se place (rotation du bras autour de la ligne épaule-poignet) là où le poignet est le
  plus à l'aise, sans monter vers l'épaule ni entrer dans le torse ; si le geste reste impossible, la main est
  ramenée dans les limites, la paume gardant sa place. « tourner » n'est plus un tour complet du poignet :
  la main pivote d'un côté à l'autre pendant que la paume décrit un petit cercle.
- Les étapes sans mouvement propre qui se suivent sont des **points de passage** d'une même trajectoire
  (courbe continue) : la main ne s'arrête qu'au début et à la fin de l'enchaînement, et ralentit seulement
  quand elle change de sens. Pour qu'elle s'arrête quelque part, donner un mouvement à l'étape ou la
  séparer par une étape avec mouvement.
- Les mouvements partent et arrivent en douceur (courbe « minimum jerk »), les épaules se lèvent ou avancent
  un peu quand la main va haut ou loin, le buste suit légèrement les mains et la tête regarde la main qui signe
  (sauf quand une main est près du visage, pour ne pas fausser les contacts).
- Page de validation, carte « Vidéo de référence » : **Changer la vidéo…** remplace le lien de la vidéo de
  référence (gardé sur le serveur, `data/signes/<langue>-sources.json`).

## D'où viennent les gestes

Chaque mot est fait à partir d'une vidéo de référence, regardée image par image :
- LSF : le dictionnaire [Elix](https://dico.elix-lsf.fr) ;
- LSC : [Mira què dic!](https://mqdic.edigital.cat) ;
- LSE : [Spread the Sign](https://www.spreadthesign.com/es.es/) ;
- sinon une description donnée par la famille.

La colonne `note` dit d'où vient chaque geste. Les vidéos ne sont pas copiées dans
l'application : elles servent seulement de modèle.

## L'alphabet

`v2/prototype/avatar/alphabet-fr.csv` contient les 26 lettres, une par ligne. Il est séparé des
mots pour que la lettre « A » ne soit pas prise pour le mot « à ». Dans l'atelier, choisir
`alphabet-fr.csv` dans « Fichier », puis « Tout enchaîner » pour voir toutes les lettres. Les
lettres marquées « À vérifier » dans la colonne `note` sont celles où la LSF diffère de
l'alphabet américain (A, F, G, H, M, N, P, Q, T) : elles sont à valider.

## Modifier le personnage

Le code est dans `v2/avatar/src` : `avatar.js` pour le personnage et l'animation, `signs.js`
pour la lecture du CSV, les formes de main et les lieux. Après une modification :

```bash
cd v2/avatar && npm install && npm run build
```

Cette commande écrit `v2/prototype/avatar/avatar.js` : un seul fichier, three.js compris
(licence MIT). C'est lui que sert le serveur.
