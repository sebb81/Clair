#!/usr/bin/env bash
set -euo pipefail

revision=f36b4c17f38cabca6d928606a1a0c996698fa5eb
work_dir="${CLAIR_WASM_WORK:-/output}"
source_dir="$work_dir/openvino-source"
build_dir="$work_dir/build"
if [[ ! -d "$source_dir/.git" ]]; then
    git init "$source_dir"
    git -C "$source_dir" remote add origin https://github.com/openvinotoolkit/openvino.git
fi
if [[ "$(git -C "$source_dir" rev-parse HEAD 2>/dev/null || true)" != "$revision" ]]; then
    git -C "$source_dir" fetch --depth 1 origin "$revision"
    git -C "$source_dir" checkout --detach FETCH_HEAD
fi
git -C "$source_dir" submodule update --init --recursive --depth 1 --jobs 8
line='add_subdirectory(/experiment ${CMAKE_BINARY_DIR}/clair-openvino-probe)'
if ! grep -Fxq "$line" "$source_dir/CMakeLists.txt"; then
    printf '\n%s\n' "$line" >> "$source_dir/CMakeLists.txt"
fi
python3 -m pip install --no-cache-dir cmake==3.26.4
emcmake cmake -S "$source_dir" -B "$build_dir" -DCMAKE_BUILD_TYPE=Release -DTHREADING=SEQ \
    -DCMAKE_CXX_FLAGS="-Wno-deprecated-declarations -msimd128" -DCMAKE_C_FLAGS="-msimd128" \
    -DENABLE_SAMPLES=OFF -DENABLE_OV_ONNX_FRONTEND=OFF -DENABLE_OV_PADDLE_FRONTEND=OFF \
    -DENABLE_OV_TF_FRONTEND=OFF -DENABLE_OV_TF_LITE_FRONTEND=OFF -DENABLE_OV_PYTORCH_FRONTEND=OFF \
    -DENABLE_OV_JAX_FRONTEND=OFF -DENABLE_AUTO=OFF -DENABLE_HETERO=OFF -DENABLE_MULTI=OFF \
    -DENABLE_AUTO_BATCH=OFF -DENABLE_PROXY=OFF
cmake --build "$build_dir" --target clair_openvino_probe --parallel "${CLAIR_BUILD_JOBS:-6}"
mkdir -p /output/site
find "$build_dir" "$source_dir/bin" -type f \( -name clair_openvino_probe.mjs -o -name clair_openvino_probe.wasm \) \
    -exec cp '{}' /output/site/ \;
test -s /output/site/clair_openvino_probe.mjs
test -s /output/site/clair_openvino_probe.wasm
cp /experiment/index.html /experiment/probe-page.mjs /experiment/probe-worker.mjs /output/site/
