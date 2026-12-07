# Instructions pour travailler sur LocalDocAI (Clair)

## Mémoire de travail

Avant toute mission substantielle, lire les quatre fichiers de [memory/](memory/) et vérifier dans le code, Git ou les résultats de tests les faits dont dépend la mission. La mémoire décrit un état daté et peut vieillir.

- [CONTEXT.md](memory/CONTEXT.md) décrit les objectifs, les contraintes et les deux architectures.
- [DECISIONS.md](memory/DECISIONS.md) conserve les décisions, leurs raisons et les alternatives examinées.
- [STATUS.md](memory/STATUS.md) décrit l’état actuel, les limites et les prochaines étapes.
- [LEARNINGS.md](memory/LEARNINGS.md) conserve les expériences, leurs mesures et leurs enseignements.

Après une modification significative, mettre à jour les fichiers concernés avant de clôturer la mission. Inscrire chaque information dans le fichier qui en fait référence et utiliser des liens internes pour éviter les doublons. Lorsqu’une décision change, conserver l’entrée historique, la dater si possible et ajouter la décision qui la remplace.

Indiquer ce qui est vérifié dans le code, testé réellement, simulé, rapporté par l’utilisateur ou encore hypothétique. Pour chaque mesure, préciser la date, le scénario, la machine, le moteur, le modèle, l’état des caches, le périmètre chronométré et le nombre d’essais quand ces éléments sont connus. Consigner aussi les échecs et les limites qui changent l’interprétation du résultat. Une configuration, un build ou un test simulé ne valide pas une génération réelle.

La mémoire doit rester partageable. Exclure les secrets, jetons, données confidentielles ou personnelles, extraits de documents privés, prompts réels, chemins personnels et journaux bruts. Partager des résultats agrégés et des références relatives au dépôt. Laisser les données, poids, caches et rapports bruts locaux dans les emplacements ignorés par Git.
