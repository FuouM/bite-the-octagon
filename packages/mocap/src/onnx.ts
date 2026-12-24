// Where the models run: the GPU provider that this onnxruntime-node build bundles (DirectML on Windows, CUDA where
// the build has it), with the CPU for the ops that the GPU provider leaves out. The same choice as Lyric-Sync's
// beatsync (packages/beatsync/src/device.ts).
import * as ort from 'onnxruntime-node';

export type InferenceDevice = 'gpu' | 'cpu';

/** GPU providers in order of preference. */
const GPU_PROVIDERS = ['dml', 'cuda'];

/** The GPU execution provider of this onnxruntime-node build, or null when it has none. */
export function gpuProvider(): string | null {
  const bundled = new Set(ort.listSupportedBackends().map((b) => b.name));
  return GPU_PROVIDERS.find((p) => bundled.has(p)) ?? null;
}

/** Execution providers for a session: the GPU provider first when `device` is gpu and one exists, the CPU last. */
export function executionProviders(device: InferenceDevice): string[] {
  const gpu = device === 'gpu' ? gpuProvider() : null;
  return gpu ? [gpu, 'cpu'] : ['cpu'];
}

/** A session of the model file `file` on `device`. Warnings of the graph optimizer stay quiet. */
export function openSession(file: string, device: InferenceDevice): Promise<ort.InferenceSession> {
  return ort.InferenceSession.create(file, { executionProviders: executionProviders(device), graphOptimizationLevel: 'all', logSeverityLevel: 3 });
}

export { ort };
