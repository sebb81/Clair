# Audit du mode navigateur

## Point de départ

Le dépôt Clair contient une interface React et trois voies de génération documentaires. Le frontal historique transmet le fichier et les demandes au FastAPI lié au loopback. Python extrait le texte avec PyMuPDF et python-docx, découpe les passages, indexe dans SQLite FTS5, sélectionne les sources par BM25, compose les prompts et conserve les messages, métriques et caches. Le résumé rapide sélectionne des extraits représentatifs et le résumé approfondi réduit des lots de façon hiérarchique. La traduction possède sa propre reprise par blocs et un moteur Bergamot natif.

Le worker WebNN utilise ONNX Runtime Web 1.31.1, un tokenizer local, deux sessions (prefill et decode), un cache KV FP16 et un export Qwen3 4B INT4 adapté par le script de préparation. llama.cpp et Wllama utilisent un GGUF Q4_K_M. Wllama s'exécute dans le navigateur, mais le flux documentaire historique continue à passer par Python. Les chemins locaux historiques permettent de comparer les performances et de conserver les anciennes bibliothèques de documents. Le profil de compilation WebNN et sa boucle de génération sont réutilisables dans une distribution statique.

## Faisabilité et preuves

| Voie | État de la preuve |
| --- | --- |
| ONNX Runtime Web → WebNN | La disponibilité de l'API, la création d'un contexte et la génération Qwen sont trois vérifications distinctes. Les opérateurs du graphe, notamment les variantes de matmul quantifié et les transformations d'attention, dépendent du graphe compilé et du fournisseur. |
| WebNN → Windows ML → OpenVINO | Chromium possède une voie ORT/Windows ML. Les EP Intel du système dépendent de la version de Windows, du matériel, des pilotes et du navigateur. Les API JS de Clair mesurent les dispatches WebNN. Le fournisseur natif doit être vérifié par une trace externe. |
| OpenVINO Runtime → WASM | Le guide officiel décrit un build Emscripten. Le package JS officiel `openvino-node` cible Node.js et la distribution GenAI consultée expose des API C++/Python. Le passage du build à une génération Qwen avec tokenizer, KV, INT4 et chargement des poids reste à démontrer. |
| llama.cpp natif | Référence existante avec Qwen3 4B Q4_K_M. Le format, la quantification et les révisions d'export diffèrent de l'ONNX. |

Le graphe préparé sépare les poids en deux fichiers, 1 609 956 352 et 857 927 680 octets. Cela contourne le fichier externe unique trop gros pour certaines API. Les deux sessions, le décodage des poids et le cache KV restent des postes de mémoire significatifs. Le contexte est fixé lors de la compilation. Le débit du prefill doit indiquer la taille réellement calculée, car le graphe statique reçoit des entrées remplies jusqu'au contexte sélectionné.

Les sources primaires sont les guides [WebNN dans ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/ep-webnn.html), [modèles volumineux](https://onnxruntime.ai/docs/tutorials/web/large-models.html), [EP Windows ML](https://learn.microsoft.com/en-us/windows/ai/new-windows-ml/supported-execution-providers), [architecture Chromium WebNN](https://chromium.googlesource.com/chromium/src/+/HEAD/services/webnn/SECURITY.md), [compilation OpenVINO WASM](https://github.com/openvinotoolkit/openvino/blob/master/docs/dev/build_webassembly.md), [API JS OpenVINO](https://docs.openvino.ai/2026/get-started/install-openvino/install-openvino-npm.html), [OpenVINO GenAI](https://github.com/openvinotoolkit/openvino.genai) et [Optimum Intel](https://github.com/huggingface/optimum-intel).

## Registre et paramètres vérifiés

| Moteur | Export | État |
| --- | --- | --- |
| WebNN | ONNX INT4 issu de `webai-community/ai-models`, révision `e3a73840b0df9378a2d32650c751ab638a9b49a1`, préparé par `scripts/prepare_webnn_graph.py`. | Graphe inspecté avec 253 `MatMulNBits`, 36 `GroupQueryAttention` et un `GatherBlockQuantized`. Fichiers et SHA-256 dans `web/src/static/model-registry.json`. |
| llama.cpp | Qwen/Qwen3-4B-GGUF, révision `bc640142c66e1fdd12af0bd68f40445458f3869b`, Q4_K_M, 2 497 280 256 octets. | Binaire `b12650` et poids contrôlés par les scripts historiques. |
| OpenVINO WASM | IR INT4 publié par OpenVINO, révision de référence `b467368`. | Le binaire de poids fait environ 2,26 Go. Le chargement, l’allocation du KV cache et la génération dans un navigateur restent à valider. |

Qwen3 4B est sous Apache-2.0. Les révisions ci-dessus épinglent des exports distincts. Le graphe WebNN emploie le tokenizer Qwen livré avec l’export et le format ChatML avec bloc thinking vide. L’IR est un candidat indépendant. La conversion ONNX historique est reproductible via le script de préparation et ses dépendances épinglées. [Qwen3 4B](https://huggingface.co/Qwen/Qwen3-4B) · [Dépôt ONNX à la révision retenue](https://huggingface.co/webai-community/ai-models/tree/e3a73840b0df9378a2d32650c751ab638a9b49a1/Qwen3-4B/onnx-webgpu) · [IR OpenVINO](https://huggingface.co/OpenVINO/Qwen3-4B-int4-ov/tree/b467368)

Le backend historique a généré la réponse « Le comité a approuvé un budget de 240 000 euros [S1]. » dans Edge 158.0.4370.45, avec le profil de test WebNN activé. Mesure à froid sur le poste de développement Intel Core i9-13980HX, Windows 26H2 build 26300, contexte 2 048. Le calcul a compté 24 dispatches WebNN, 217 tokens d’entrée et 23 de sortie. Temps total 73,47 s, dont 54,58 s de chargement, 12,62 s de prefill et 6,22 s de décodage. Le prefill statique calcule la fenêtre de 2 048 tokens. Aucun accès externe n’a été observé pendant cet essai. Ces chiffres décrivent le contexte WebNN CPU de ce navigateur. Ils ne donnent pas l’identité du fournisseur natif.

Les tests d’extraction hors ligne PDF, DOCX et TXT, de persistance et de vérification d’intégrité ont abouti dans Edge et Chrome 158. Le profil de test Edge standard ne montrait pas WebNN pour Qwen, d’où une relance avec l’option WebNN dans un profil de validation isolé. Le poste i5/i7 cible et la consommation de mémoire sur 16 Go demandent une validation matérielle séparée.

Le rejeu local llama.cpp a produit six mesures réelles sur un prompt synthétique court, avec trois chargements et leurs répétitions à chaud. Ce contrôle valide le chemin de rejeu et les métriques du processus natif.

### Banc statique dans Edge

Sur le même i9, Edge 158 avec WebNN explicitement activé a exécuté six fois le scénario de génération sans document, avec modèle déjà stocké dans OPFS, fenêtre 2 048 et plafond de 32 tokens. Chaque exécution a traité 30 tokens utiles et produit 20 tokens.

| État de la session | Médiane totale | Min.–max. | Essais |
| --- | ---: | ---: | ---: |
| Froide | 83,68 s | 74,13–97,94 s | 3 |
| Chaude | 22,96 s | 19,21–28,91 s | 3 |

Sur les essais chauds, le prefill a pris de 13,35 à 21,89 s et le décodage de 5,82 à 7,02 s. Le prefill calcule ici 2 048 positions pour 30 tokens utiles. La taille du prefill est le premier poste à mesurer lors d’un essai d’optimisation de ce scénario. La mémoire n’était pas exposée dans ces mesures. Le parcours de test couvre aussi une question de budget sur TXT, l’ouverture du passage fourni, un résumé rapide, une extraction et l’interruption d’une opération. Les variantes documentaires longues du banc restent à mesurer sur des fichiers de référence.

Le rejeu du même prompt sans document dans llama.cpp CPU, avec le même contexte et plafond, a donné une médiane de 3,91 s à froid (2,96–3,97 s) et de 1,37 s à chaud (1,28–1,44 s) sur trois paires. Le GGUF a produit 21 tokens par essai et l’ONNX 20. Les séries se sont déroulées successivement. Ces résultats indiquent que la voie WebNN CPU essayée reste plus lente pour ce prompt sur le poste de développement. Ils ne mesurent pas la voie GPU/NPU Intel, le poste i5 cible ou la réponse initiale de 50 s décrite dans la demande.

## Évaluation documentaire

Le flux statique borne les réponses à des passages sélectionnés via BM25 et comptés par le tokenizer. L'index de la sélection courante est réutilisé pendant la session. Une extraction par catégories privilégie les passages avec des indices de date, devise ou nom. L’interface de benchmark mesure extraction, indexation, sélection et génération séparément. La recherche vectorielle et l’évaluation du rappel sur les corpus longs restent à étudier avant de modifier cette stratégie. Les résumés rapides privilégient des passages espacés dans le document et un seul appel. Les résumés approfondis couvrent tous les blocs et peuvent nécessiter plusieurs appels.

Le [prototype OpenVINO WASM](../experiments/openvino-wasm/README.md) isole la génération à quatre tokens et la détection des périphériques du Runtime. Le dépôt amont désactive sa cible JS quand `EMSCRIPTEN` est actif. Le binding Node.js repose sur un addon natif. Le build du prototype utilise un binding Emscripten séparé avec SIMD et `THREADING=SEQ`. Les questions encore ouvertes pour l’IR sont la gestion de l’état KV, le coût des initialisateurs INT4 et les limites mémoire du navigateur face aux plus de deux gigaoctets de poids. L’interface Clair laisse donc la voie OpenVINO WASM désactivée.

Le prototype OpenVINO 2026.5.0 a été compilé avec Emscripten 3.1.61 puis exécuté dans des workers Edge 158.0.4370.45 et Chrome 158.0.8127.38. Le graphe évalué a généré « Bonjour Clair. » dans les deux navigateurs. Le Runtime a listé `CPU` et `TEMPLATE`. Le premier essai avec le plugin CPU a levé `RuntimeError: memory access out of bounds`. Avec une pile de 4 Mio et un contrôle de débordement, les deux navigateurs ont signalé `Not enough CPU resources!` dans la validation des ressources de l’exécuteur de streams. Le test du plugin TEMPLATE a levé un accès mémoire hors limites. Ces erreurs bornent la validation du build essayé à l’évaluation du graphe minimal par le Runtime.

La section mémoire du premier module WASM mesure un maximum de 32 768 pages de 64 Kio, soit 2 Gio. Le fichier IR de poids annoncé à environ 2,26 Go dépasse à lui seul cette limite pour un chargement intégral dans la mémoire linéaire de ce build. Un build avec un plafond supérieur ou une lecture non résidente demanderait une évaluation des copies, des opérateurs et du KV cache. Le module de preuve n’inclut aucun poids Qwen. [Limite par défaut dans Emscripten](https://emscripten.org/docs/tools_reference/settings_reference.html#maximum-memory)
