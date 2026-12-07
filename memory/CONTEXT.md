# Contexte de LocalDocAI

## Objectif et contraintes

LocalDocAI, nommé **Clair** dans l’interface, vise l’analyse documentaire entièrement hors ligne sur des postes professionnels Windows **Intel Core i5, 32 Go de RAM, sans GPU dédié**. La génération du processeur, l’iGPU, la présence d’un NPU et les pilotes peuvent varier selon le poste. La rapidité est une priorité majeure, avec un enjeu distinct pour le premier calcul et les demandes suivantes. Les seuils de latence par usage restent à confirmer.

Les usages cibles sont les questions-réponses avec passages sources, les résumés, la catégorisation de documents et l’extraction de données structurées, y compris au-delà de **150 pages**. Les formats pris en charge sont PDF texte, DOCX et TXT UTF-8. Les scans nécessitent un OCR préalable. L’initialisation peut demander une distribution interne ou un téléchargement des dépendances et des poids. Une fois préparé, le poste doit pouvoir analyser ses documents sans accès Internet.

## Deux architectures

| Aspect | Clair classique | Clair statique dans Edge ou Chrome |
| --- | --- | --- |
| Exécution | React, TypeScript et Vite avec FastAPI/Python sur le loopback. Lanceur Windows [demarrer.bat](../demarrer.bat). | React, TypeScript et Vite. Distribution statique, puis cache de l’interface par service worker. Lanceur de test [demarrer-navigateur.bat](../demarrer-navigateur.bat). |
| Documents | PyMuPDF pour les PDF, python-docx pour les DOCX. Fichiers et SQLite sous `data/`, avec historique, caches et métriques. | PDF.js, fflate et lecture XML des DOCX. IndexedDB conserve le texte découpé et l’historique dans l’origine du navigateur. |
| Sélection | SQLite FTS5/BM25, lecture directe ou ciblée, sélection extractive pour le résumé rapide, synthèse hiérarchique et mode hybride. | Index BM25 en TypeScript, nombre de tokens contrôlé avant génération, échantillonnage rapide, réduction hiérarchique ou heuristiques d’extraction. |
| Inférence | Qwen3 4B ONNX/WebNN dans un worker Edge, ou Qwen3 4B GGUF Q4_K_M via llama.cpp natif CPU et Wllama CPU/WebGPU. Alternatives WebNN légères selon les poids installés. Ollama reste utilisé par les scripts historiques. | Qwen3 4B ONNX INT4 via le worker WebNN partagé et ONNX Runtime Web. L’interface et les poids vérifiés sont stockés séparément dans Cache Storage et OPFS. |
| Traduction | WebNN ou Bergamot CPU (français ↔ anglais), reprise par bloc et export DOCX. | Bibliothèque et pipeline propres à ce mode. |

Dans le mode classique, [app/main.py](../app/main.py) orchestre les requêtes. [app/extract.py](../app/extract.py) et [app/store.py](../app/store.py) gèrent extraction et stockage, [app/engine.py](../app/engine.py), [app/selection.py](../app/selection.py) et [app/summary.py](../app/summary.py) préparent l’analyse. [app/llm.py](../app/llm.py) distribue les appels et agrège les métriques. Le téléchargement de traduction et les anciens documents appartiennent à cette bibliothèque.

Dans le mode statique, [documents.ts](../web/src/static/documents.ts) gère l’import et IndexedDB, [intelligence.ts](../web/src/static/intelligence.ts) prépare les passages, [model-manager.ts](../web/src/static/model-manager.ts) contrôle tailles et SHA-256, et [inference.ts](../web/src/static/inference.ts) pilote le [worker](../web/src/webnn-worker.ts). Le mode dépend de l’origine et du profil navigateur. L’installation hors ligne suppose que le service worker contrôle la page et que le modèle soit présent. Le guide de déploiement décrit les en-têtes attendus sur une origine dédiée.

WebNN est l’interface de calcul du navigateur. ONNX est le format du graphe, ONNX Runtime Web l’exécute via son fournisseur WebNN. Le worker charge des sessions distinctes de prétraitement (`prefill`) et de décodage, avec un cache KV FP16. Le contexte compilé détermine la taille du `prefill` statique. La préférence CPU/GPU/NPU, le contexte créé, les dispatches confirmés et le fournisseur natif sont des informations distinctes. OpenVINO dans une éventuelle chaîne native Chromium/Windows ML et OpenVINO compilé en WASM sont deux pistes distinctes.

Références disponibles dans le dépôt. [Architecture classique](../docs/ARCHITECTURE.md) · [Guide statique](../docs/MODE_NAVIGATEUR.md) · [Audit navigateur](../docs/AUDIT_NAVIGATEUR.md) · [État actuel](STATUS.md)
