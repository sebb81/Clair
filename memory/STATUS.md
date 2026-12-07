# État de LocalDocAI au 7 décembre 2026

## Périmètre vérifié

Historique Git local complet au sens de Git, avec six commits accessibles et un dépôt non superficiel. `main` et la référence locale `origin/main` pointent sur `c56fc7c` (27 novembre 2026). Le mode navigateur statique, le prototype OpenVINO WASM, le rejeu llama.cpp et les adaptations associées sont présents dans l’arbre de travail avant la création de cette mémoire. Ils ne font pas partie de ce commit. Les étapes historiques sont consignées dans [DECISIONS.md](DECISIONS.md).

Vérifications du 7 décembre sur l’arbre de travail, avec les dépendances présentes. **71 tests Python réussis**, test d’extraction synthétique de 3 000 pages inclus, avec un avertissement de dépréciation Starlette/httpx. Vérification TypeScript sans émission réussie. Aucun navigateur, modèle ou benchmark relancé dans cette mission. Les preuves antérieures sont dans [LEARNINGS.md](LEARNINGS.md).

## Fonctionnalités

| Fonction | État observé |
| --- | --- |
| Import, questions et sources | Disponibles dans les deux modes pour PDF texte, DOCX et TXT. Les questions sont traitées individuellement. Les citations donnent accès aux passages et demandent une vérification du contenu sur les réponses sensibles. |
| Résumés | Rapide et approfondi disponibles dans les deux modes. Clair classique ajoute le mode hybride, la préparation avec reprise et le cache de réponse exacte. Le statique conserve l’historique, avec une sélection rapide différente du classique. |
| Catégorisation de documents | Objectif produit ouvert. Aucune taxonomie ni interface de classement de documents repérée. Les règles de routage du classique et les catégories de champs du statique répondent à d’autres besoins. |
| Extraction de données structurées | Le statique propose « Extraire dates, montants et noms » avec citations. La sortie est du texte généré sur une sélection bornée, sans schéma métier, exhaustivité ni export des champs. Le JSON technique des formats de résumés du classique et les exports du benchmark ont un autre périmètre. |
| Traduction | Clair classique traduit le texte extrait, conserve les blocs terminés et exporte en DOCX. La bibliothèque statique ne propose pas cette fonction. |
| Hors ligne | Le classique sert l’application et les poids depuis le poste préparé. Le statique utilise une bibliothèque et des poids par origine/profil et recharge l’interface mise en cache. L’installation dans le navigateur administré cible et la conservation des données après redémarrage restent à valider sur ce poste. |

Références. [Guide classique](../README.md) · [Guide statique](../docs/MODE_NAVIGATEUR.md) · [Interface statique](../web/src/static/App.tsx)

## Points ouverts

- **Matériel et latence.** Aucune série contrôlée trouvée sur le i5/32 Go cible. Le repère HP fourni par l’utilisateur est détaillé dans [LEARNINGS.md](LEARNINGS.md#repère-communiqué-par-lutilisateur). Les mesures du PC de développement ne valident pas les postes cibles. Le GPU intégré avec Wllama a abouti dans un essai du classique. Les contextes WebNN Intel GPU/NPU, le fournisseur natif, la fenêtre statique de 8 192 tokens et l’impact mémoire réel restent à qualifier. OpenVINO WASM reste une expérience désactivée.
- **Documents longs.** Les essais d’analyse détaillés portent principalement sur 111 pages ou moins. L’extraction seule de 3 000 pages synthétiques valide un autre périmètre. La latence, le rappel, la fidélité et la couverture de bout en bout sur des documents métier de plus de 150 pages restent ouverts. La lecture de scans, d’images et la restitution fidèle des tableaux complexes restent des limites.
- **Fiabilité du statique.** La revue du 2 décembre a reproduit avec des doubles trois comportements dont les mécanismes sont toujours présents dans le code. Une citation hors sélection peut être retirée sans alerte si une autre reste valide, alors que le texte conserve l’affirmation. L’extraction privilégie au plus 16 passages et peut en retirer pour tenir dans le contexte. En mode automatique, une erreur transitoire peut écarter durablement un périphérique pour l’instance d’inférence. De plus, l’enregistrement d’une réponse relit la bibliothèque IndexedDB et les totaux de rejeu natif et de traitement documentaire n’ont pas le même périmètre. [Sélection et citations](../web/src/static/intelligence.ts) · [Repli d’inférence](../web/src/static/inference.ts) · [Bibliothèque et comparaison](../web/src/static/App.tsx)
- **Validation navigateur.** Des parcours statiques ciblés et de vraies générations ponctuelles ont déjà abouti. La suite réelle Qwen complète, incluant les variantes documentaires et le benchmark, a expiré le 1er décembre. Le 2 décembre, les trois tests statiques ont expiré à la préparation des pages Edge. Une nouvelle exécution isolée est nécessaire pour déterminer l’état de bout en bout. [Tests statiques](../web/tests-browser/static.spec.ts) · [Tests avec Qwen](../web/tests-browser/qwen-real.spec.ts)

## Prochaines étapes

1. Établir une référence sur un i5 Windows professionnel avec 32 Go et sans GPU dédié. Relever CPU, iGPU, pilotes, version et politiques navigateur. Comparer llama.cpp CPU, WebNN CPU et Wllama sur iGPU lorsqu’il est disponible, avec plusieurs paires froid/chaud et un contrôle de fonctionnement sans réseau. Ajouter WebNN GPU/NPU seulement si un calcul réel aboutit. Mesurer premier token, latence totale, chargement, prefill, décodage et pic mémoire.
2. Construire un corpus partageable avec documents courts et documents métier représentatifs de plus de 150 pages. Mesurer séparation des phases, rappel des passages, couverture des chapitres, fidélité des citations et exactitude des champs. Inclure des informations absentes et des réserves réparties dans le document.
3. Rejouer les parcours statiques réels sur un profil isolé. Traiter les défauts de citations, de couverture de l’extraction et de reprise après erreur. Définir les catégories métier et les schémas de sortie attendus avant une validation de ces fonctions.
4. Tester sur le même corpus les voies à faible coût déjà présentes, puis les hypothèses restantes. Mesurer lecture déterministe de champs connus, petits modèles, sélection extractive, lecture directe et hiérarchie. Comparer les résultats au BM25 actuel avant d’envisager un index vectoriel ou une autre stratégie de récupération. Toute comparaison de moteur doit utiliser le même périmètre de mesure.
