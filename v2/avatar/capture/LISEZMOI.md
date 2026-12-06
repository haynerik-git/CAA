# Capture de mouvement (essai)

Au lieu d'écrire un geste étape par étape, on copie le mouvement de la personne filmée dans la vidéo de
référence : un outil de suivi du corps (MediaPipe, de Google) repère à chaque image les épaules, coudes,
poignets et les 21 points de chaque main ; `retarget.py` en fait une animation de l'avatar.

```bash
./capture.sh https://mqdic.edigital.cat/data/videos/lleoaniml.mp4 lleo     # -> data/lleo-anim.json
```

Ce que fait `retarget.py`, image par image :
- la personne est ramenée de face (buste tourné de trois quarts dans certaines vidéos) ;
- poignet et coude : position par rapport à l'épaule, à l'échelle des bras de l'avatar (plus courts) ;
- orientation de la main (doigts, paume) et angles de chaque articulation des doigts et du pouce ;
- main non vue (repos, flou) : comblée entre les images voisines, forme « repos » si l'absence dure ;
- lissage dans le temps (plus fort sur la profondeur, mal estimée sur une vidéo de face).

L'avatar joue ces animations avec `avatar.playCapture(anim)` (ou `evaluateCapture`) : le coude de la
personne guide celui de l'avatar, et les limites du corps (`src/anatomie.js`) restent appliquées.

Limites : doigts imprécis quand les mains se croisent ou bougent vite ; profondeur estimée.

**Droits** : les vidéos appartiennent aux dictionnaires (Mira què dic, Elix, Spread the Sign). Les fichiers
produits (`data/`) restent hors du dépôt public ; demander l'autorisation avant de les diffuser.
