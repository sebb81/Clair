# Journal des changements

## Mode navigateur — décembre 2026

- Distribution statique avec import PDF, DOCX et TXT, bibliothèque IndexedDB, recherche BM25, réponses citées et résumés en deux modes.
- Réutilisation du worker Qwen3 4B WebNN avec génération progressive, arrêt et métriques de chargement, de prefill et de décodage. Sélection explicite CPU, GPU ou NPU et option stricte ONNX Runtime Web.
- Cache d’interface hors ligne et préparation du modèle dans OPFS avec contrôle SHA-256, téléchargement interne et import de fichiers.
- Diagnostic matériel, benchmark froid/chaud, export JSON et CSV, et rejeu local comparable dans llama.cpp.
- Prototype OpenVINO Runtime WASM isolé, sans activation dans l’interface de production.
