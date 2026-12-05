# Rapports des signes

Liste de tous les signes à vérifier, par langue : [`a-verifier.md`](a-verifier.md).

Un fichier par lot de mots (`lot-01.md`, `lot-02.md`…). Pour chaque mot et chaque langue des
signes, le rapport donne :
- la vidéo de référence : lien Elix (LSF) ou Spread the Sign (LSE), ou mot de Mira què dic (LSC) ;
- les lignes CSV du geste, telles qu'elles sont dans `v2/prototype/avatar/signes-<langue>.csv` ;
- **À vérifier** quand le geste est incertain.

En fin de rapport : les mots ignorés (vidéo absente, ambiguë ou d'un autre sens) et les images de
contrôle de l'avatar (`img/`, 4 moments de chaque geste et une vue de côté).

Les gestes sont faits à partir des vidéos regardées image par image. Ces vidéos ne sont pas copiées
dans le projet. Ce sont des approximations, à faire valider par une personne qui signe.

**Pour modifier un signe** : ouvrir l'atelier (`/avatar/atelier.html`), choisir le fichier de la
langue, corriger les lignes du mot (ou « Importer un CSV »), « Essayer ces lignes », puis
« Télécharger le CSV » et remplacer le fichier du même nom dans `v2/prototype/avatar/`.
