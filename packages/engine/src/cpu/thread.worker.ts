// A thread of effects.c (cpu.ts): it joins the memory of the page and takes bands of work until the page closes it.
import type { EffectsC } from './cpu';

export interface ToThread { module: WebAssembly.Module; memory: WebAssembly.Memory; stack: number }

addEventListener('message', async ({ data }: MessageEvent<ToThread>) => {
  const c = (await WebAssembly.instantiate(data.module, { env: { memory: data.memory } })).exports as unknown as EffectsC;
  c.__stack_pointer.value = data.stack;
  postMessage('ready');
  c.serve();
  close();
});
