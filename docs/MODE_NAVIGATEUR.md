# Clair dans Edge et Chrome

Clair propose une distribution statique en français. Elle extrait les PDF texte, les DOCX et les TXT UTF-8 dans le navigateur, pose des questions avec citations et produit des résumés rapides ou approfondis. La bibliothèque conserve le texte extrait et les réponses dans IndexedDB. Les poids sont stockés dans l’espace privé de l’origine (OPFS), et l’interface dans Cache Storage.

```mermaid
flowchart LR
    fichiers["PDF, DOCX et TXT"] --> extraction["Extraction et passages"]
    extraction <--> bibliotheque["IndexedDB"]
    extraction --> selection["BM25 ou sélection pour le résumé"]
    selection --> moteur["Worker ONNX Runtime Web · WebNN"]
    opfs["Modèle vérifié dans OPFS"] --> moteur
    moteur --> reponse["Réponse progressive et passages"]
```

## Préparer et déployer

Depuis la racine du dépôt, sur le poste de build Windows. Si les poids préparés sont déjà dans `data/webnn-model/qwen3-4b`, passez directement au build npm.
Sur un nouvel environnement de build, lancez d’abord `installer.bat` pour préparer l’environnement Python utilisé par le convertisseur.

```powershell
.\scripts\installer-webnn.ps1 -Model qwen3-4b
cd web
npm ci
npm run build:browser -- --with-model
npm run serve:browser
```

Le serveur de test expose [Clair sur le loopback](http://127.0.0.1:8876/). En production, publiez le contenu de `data/clair-browser` à la **racine d’une origine HTTPS dédiée** sur l’hébergement statique interne. Prévoir des types MIME corrects pour `.mjs` et `.wasm`, le rechargement du service worker, et ces en-têtes.

| En-tête | Valeur |
| --- | --- |
| Cross-Origin-Opener-Policy | same-origin |
| Cross-Origin-Embedder-Policy | require-corp |
| Cross-Origin-Resource-Policy | same-origin |
| X-Content-Type-Options | nosniff |
| Referrer-Policy | no-referrer |

Servez `/models/` avec `Cache-Control: no-store`. Le Model Manager crée sa propre copie vérifiée dans OPFS. L’option `--with-model` vérifie les fichiers préparés d’après le registre, puis les copie dans `models/qwen3-4b-webnn-v3`. Un build sans cette option convient à un hébergement où le modèle est distribué séparément. Pour les mises à jour, déployez ensemble l’index, le service worker et les fichiers à noms versionnés. Un répertoire de build réutilisé conserve les anciens artefacts sur le disque. Publiez une origine dédiée, car le service worker contrôle sa racine.

Sur le poste client, ouvrez l’URL interne. Dans **Paramètres et diagnostic**, téléchargez le modèle ou sélectionnez les cinq fichiers préparés dans le même dossier. L’import et le téléchargement vérifient la taille et la somme SHA-256 avant publication de chaque fichier dans le cache. Une interruption conserve les fichiers complets et reprend au fichier manquant. Les fichiers en cours reprennent depuis leur début. La persistance dépend du profil et de la politique du site. L’interface indique quand le service worker contrôle la page. Pour un usage hors ligne, attendez également l’état **Modèle prêt**, puis testez le rechargement depuis la même origine.

## Vérifier Edge, Chrome et Windows

Sur Windows, à partir du dépôt déjà compilé, double-cliquez sur `demarrer-navigateur.bat` si l’interface indique que WebNN est indisponible. Le lanceur ouvre le mode navigateur sur le port 8876 dans le profil Edge dédié de Clair. Avec un autre profil ou une autre origine, les documents et le modèle ont leur propre stockage. Dans le profil dédié, préparez le modèle depuis l’hébergement local puis réimportez le document si nécessaire.

Dans le navigateur administré, ouvrez **Tester les capacités du navigateur** et notez sa version et la disponibilité des contextes CPU, GPU et NPU. Si WebNN est absent, consultez `edge://policy` ou `chrome://policy` et la documentation de la version déployée. Selon la version et le canal, les réglages expérimentaux WebNN peuvent se trouver dans `edge://flags` ou `chrome://flags`. Leur disponibilité varie au fil des versions. Faites valider tout réglage par l’administrateur. [Compatibilité et options Chromium](https://webnn.io/en/api-reference/browser-compatibility/chrome-flags)

Pour le fournisseur Intel, relevez le build Windows, le modèle du processeur, l’iGPU ou le NPU et leur version de pilote. Vérifiez la disponibilité Windows ML selon la version du système. La distribution dynamique des EP requiert en général Windows 11 24H2 (26100) ou ultérieur et des pilotes compatibles. La présence d’OpenVINO dans Windows ML établit sa disponibilité pour des clients natifs compatibles. [Prérequis de déploiement Windows ML](https://learn.microsoft.com/en-us/windows/ai/new-windows-ml/distributing-your-app) · [Liste des fournisseurs](https://learn.microsoft.com/en-us/windows/ai/new-windows-ml/supported-execution-providers)

Pour une confirmation externe, lancez le benchmark avec un seul périphérique et notez l’heure exacte. Avec les outils approuvés par votre administration, relevez dans Windows Performance Recorder/Analyzer les chargements de DLL et les piles échantillonnées des processus du navigateur pendant cet intervalle. Recherchez les appels du fournisseur OpenVINO dans le processus de compilation ou le processus GPU/inférence et corrélez-les avec la fenêtre de génération. Le chargement d’un module, l’inventaire d’EP Windows, la charge GPU et `edge://gpu` ou `chrome://gpu` sont des indices. Conservez « Backend natif non vérifié » si la trace ne relie pas le fournisseur au calcul de la requête.

Le mode strict fixe le périphérique demandé et active `session.disable_cpu_ep_fallback` dans **ONNX Runtime Web**. Il peut refuser la compilation d’un graphe partitionné. Cette option ne donne pas de visibilité sur l’affectation des opérations à l’intérieur du backend WebNN natif. Un contexte GPU ou NPU créé par le navigateur ne prouve pas que le modèle complet y tourne.

Après une génération, Clair conserve normalement le modèle chargé pendant 30 secondes. L’option **Garder le modèle chargé deux minutes entre les questions** prolonge ce délai pour les questions rapprochées. Ce réglage conserve le modèle en mémoire vive. Le bouton **Libérer la mémoire du modèle** dans **Dernier calcul** ferme la session d’inférence. Le détail affiche également la vérification du périphérique et le temps consacré aux périphériques écartés lorsque ces étapes ont eu lieu.

## Comparer les temps

Dans **Benchmark**, choisissez un scénario, un périphérique explicite et un plafond de sortie. L’essai froid crée un nouveau worker avec les poids déjà présents sur disque. L’essai chaud réutilise ses sessions, sans réutiliser la réponse. Trois paires donnent la médiane et l’intervalle min–max. Les exports indiquent le contexte statique et les tokens utiles séparément. Le temps de création des sessions inclut l’initialisation ORT et la compilation. Le débit du prompt porte sur ses tokens utiles. La taille de prefill calculée figure séparément. La durée d’extraction remonte à l’import du document et n’est pas incluse dans le temps de question. La mémoire, lorsqu’exposée, est un instantané navigateur après la génération et peut manquer les allocations natives. Les mesures indisponibles restent vides.

Pour utiliser llama.cpp sur le poste de référence, cochez l’option de conservation des prompts, lancez les six essais puis exportez le rejeu local. Le fichier contient les passages utilisés dans les prompts. Depuis la racine du dépôt, exécutez la référence puis importez les mesures JSON dans la même session du benchmark.

```powershell
.\.venv\Scripts\python.exe -m scripts.benchmark_browser_llama C:\chemin\clair-rejeu-local.json data\clair-llama-resultats.json
```

Ce rejeu démarre un processus llama.cpp authentifié sur le loopback et utilise les mêmes messages, le contexte et le plafond de sortie. Son temps total couvre le rejeu de génération. Les opérations documentaires, déjà réalisées dans le navigateur, sont exclues de ce temps. Les exports ONNX INT4 et GGUF Q4_K_M sont deux quantifications de la même famille Qwen3 4B. WebNN applique la pénalité de répétition aux tokens générés, tandis que la fenêtre de llama.cpp peut inclure la fin du prompt lors des premiers tokens.

## Portée de cette version

- La recherche RAG repose sur BM25 et sélectionne des passages bornés par le tokenizer. Le résumé rapide échantillonne les passages sur toute la longueur du document dans le budget disponible. Le résumé approfondi parcourt les blocs puis regroupe les synthèses avec leurs références.
- Pour une question sur l’auteur, Clair lit directement un champ explicite sur la première page lorsqu’il peut identifier un seul nom. Dans un dossier de validation de certification, le champ « Nom, Prénom » est présenté comme le nom figurant sur la couverture. Dans les autres cas, Clair utilise la recherche documentaire habituelle.
- Les pièces jointes restent dans le navigateur. Les documents scannés demandent un OCR en amont. L’extraction des tableaux PDF est limitée à l’ordre du texte extrait. Le DOCX utilise des blocs et la structure textuelle des tableaux. Les citations vérifient l’existence des références choisies. Relisez le passage pour confirmer le fait.
- La bibliothèque SQLite historique, ses anciens résultats, la traduction et ses reprises restent accessibles depuis Clair classique. Le mode statique possède sa propre bibliothèque.
- La validation de 8 192 tokens, des accélérateurs Intel et des postes cibles 16–32 Go dépend de mesures séparées. La voie OpenVINO WASM est une expérience isolée.

Voir le [rapport d’audit et de compatibilité](AUDIT_NAVIGATEUR.md).

## Rejouer les tests

Depuis `web`, après compilation.

```powershell
npx playwright test --config playwright.browser.config.ts static.spec.ts
$env:CLAIR_BROWSER_CHANNEL = 'chrome'
npx playwright test --config playwright.browser.config.ts static.spec.ts
Remove-Item Env:CLAIR_BROWSER_CHANNEL
$env:CLAIR_BROWSER_REAL = '1'
$env:CLAIR_BROWSER_DOCUMENT_RUNS = '1'
npx playwright test --config playwright.browser.config.ts qwen-real.spec.ts
```

Le dernier test utilise les fichiers distribués par `--with-model` et active WebNN dans un profil Playwright isolé. Ajoutez `CLAIR_BROWSER_BENCH=1` pour poursuivre avec les six générations de benchmark. La vérification hors ligne coupe le réseau du contexte de test après contrôle du cache.
