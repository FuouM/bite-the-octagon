#!/usr/bin/env bash
# Builds effects.wasm from effects.c. Needs clang with the wasm32 target and wasm-ld (tested with 18).
set -euo pipefail
cd "$(dirname "$0")"
clang --target=wasm32 -msimd128 -mbulk-memory -matomics -O3 -ffp-contract=off -fno-math-errno -ffreestanding -nostdlib -fvisibility=hidden -Wall \
  -Wl,--no-entry -Wl,--export-dynamic -Wl,--export=__stack_pointer -Wl,--export=__heap_base -Wl,--import-memory -Wl,--shared-memory -Wl,--max-memory=268435456 \
  -Wl,-z,stack-size=262144 -o effects.wasm effects.c
