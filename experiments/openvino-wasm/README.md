# Prototype OpenVINO Runtime WASM

Ce module construit un programme C++ avec OpenVINO 2026.5.0 et un binding Emscripten. Un Web Worker appelle le binding et exécute un graphe autorégressif à quatre tokens. Le graphe renvoie les scores à partir du token précédent. Le programme sélectionne le prochain token, le réinjecte et affiche le texte décodé ainsi que l’inventaire des périphériques du Runtime. Il tente ensuite de compiler et d’exécuter ce même graphe avec le plugin CPU du Runtime.

Le graphe est construit en mémoire et utilise le vocabulaire écrit dans le test. Il couvre la boucle de génération et le fonctionnement du binding. Le chargement d’un IR Qwen et les performances de Qwen demandent leurs propres essais. Le build cible SIMD et `THREADING=SEQ`, comme la CI amont pour le choix du modèle de threads. [Guide WASM](https://github.com/openvinotoolkit/openvino/blob/master/docs/dev/build_webassembly.md) · [CI épinglée](https://github.com/openvinotoolkit/openvino/blob/f36b4c17f38cabca6d928606a1a0c996698fa5eb/.github/workflows/webassembly.yml)

## Compiler

Dans PowerShell à la racine du dépôt, sur un poste de build muni d’un moteur Docker Linux.

```powershell
$wasmOutput = (New-Item -ItemType Directory -Force data/openvino-wasm).FullName
$wasmSource = (Resolve-Path experiments/openvino-wasm).Path
docker run --rm --name clair-openvino-wasm-linux `
  --mount 'type=volume,source=clair-openvino-wasm-work,target=/work' `
  --mount "type=bind,source=$wasmOutput,target=/output" `
  --mount "type=bind,source=$wasmSource,target=/experiment,readonly" `
  -e CLAIR_WASM_WORK=/work -e CLAIR_BUILD_JOBS=10 `
  'emscripten/emsdk:3.1.61@sha256:30aa9fed39cc7810cc4338c77828bd513a6ee6b60c6b141bc6d9760aea5791e3' `
  bash -o pipefail -c 'bash /experiment/build.sh 2>&1 | tee /output/build.log'
```

Le volume Linux conserve les sources et les objets intermédiaires. Le journal est disponible dans `data/openvino-wasm/build.log`. Les fichiers attendus sont `clair_openvino_probe.mjs`, `clair_openvino_probe.wasm` et leurs fichiers de test statiques, dans `data/openvino-wasm/site`.

## Exécuter

Dans une nouvelle console PowerShell à la racine du dépôt.

```powershell
$env:CLAIR_BROWSER_PORT = '8882'
node web/scripts/serve-browser.mjs --openvino-probe
```

Ouvrez [la page de test](http://127.0.0.1:8882/) dans Edge ou Chrome. Cliquez sur **Lancer le graphe**. La sortie attendue est `Bonjour Clair.`. Le contrôle du Runtime affiche séparément les périphériques disponibles et le résultat des plugins CPU et TEMPLATE. Les résultats observés figurent dans [l’audit](../../docs/AUDIT_NAVIGATEUR.md).

Le test automatisé démarre son propre serveur sur le même port. Exécutez-le depuis la racine avec `node web/scripts/check-openvino-probe.mjs`, après installation des dépendances npm et compilation du prototype.
