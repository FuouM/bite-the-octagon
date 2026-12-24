// Run with bun test tests/rasters.test.ts. Which size of a picture is on the page at which output resolution.
import { afterEach, beforeEach, expect, test } from 'bun:test';

let original: [string, PropertyDescriptor | undefined][], store: Map<string, string>, page: EventTarget & { hidden: boolean }, n = 0;
const dataset = {} as Record<string, string>;
function device({ phone = false, search = '' } = {}) {
  store = new Map();
  page = Object.assign(new EventTarget(), { hidden: false, documentElement: { dataset, hasAttribute: () => true } });
  Object.assign(globalThis, {
    document: page, location: { search }, matchMedia: () => ({ matches: phone }),
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } },
  });
}
/** Each page load has its own list of pictures. The scale starts at 1, as the module of the scale is only read once. */
const load = (): Promise<typeof import('../packages/engine/src/rasters')> => import('../packages/engine/src/rasters.ts?page=' + ++n);
const settle = async () => { do await Bun.sleep(1); while (dataset.rasters === 'working'); };
function picture(name: string, log: string[], { at = 0, now = 0, broken = '' } = {}) {
  const size = (label: string, upTo: number) => ({ upTo, load: async () => {
    if (label === broken) throw Error('no ' + label);
    return () => { log.push(name + ' ' + label); };
  } });
  return { name, at, now, sizes: [size('small', .5), size('large', Infinity)] };
}
beforeEach(() => {
  original = ['document', 'location', 'matchMedia', 'sessionStorage'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
});
afterEach(() => {
  for (const [k, d] of original) if (d) Object.defineProperty(globalThis, k, d); else delete (globalThis as any)[k];
});

test('a phone follows the output both ways, in the order of the film', async () => {
  device({ phone: true });
  const { addRaster, fitRasters, startRasters, stream } = await load(), log: string[] = [];
  fitRasters(.5);
  addRaster(picture('late', log, { at: 20 }));
  addRaster(picture('early', log, { at: 2 }));
  startRasters();
  await settle();
  expect(log).toEqual([]);
  fitRasters(2);                        // above the largest size there is: that one
  await settle();
  expect(log.splice(0)).toEqual(['early large', 'late large']);
  expect(stream.revision).toBe(2);      // a paused player draws again
  fitRasters(1);
  await settle();
  expect(log).toEqual([]);
  fitRasters(.5);
  await settle();
  expect(log).toEqual(['early small', 'late small']);
});

test('nothing is replaced before playback is ready, and a late picture still is', async () => {
  device({ phone: true });
  const { addRaster, startRasters } = await load(), log: string[] = [];
  addRaster(picture('a', log));
  await Bun.sleep(2);
  expect(log).toEqual([]);
  startRasters();
  await settle();
  addRaster(picture('b', log));
  await settle();
  expect(log).toEqual(['a large', 'b large']);
});

test('changing back while a picture loads ends at the last choice', async () => {
  device({ phone: true });
  const { addRaster, fitRasters, startRasters } = await load(), log: string[] = [];
  fitRasters(.5);
  addRaster(picture('a', log));
  addRaster(picture('b', log));
  startRasters();
  fitRasters(1);
  fitRasters(.5);
  await settle();
  expect(log).toEqual(['a large', 'a small']);
});

test('other devices follow the output both ways too', async () => {
  device();
  const { addRaster, fitRasters, startRasters, startSmall } = await load(), log: string[] = [];
  expect(startSmall()).toBe(false);     // the page opened at 1x: it loaded the large sizes
  addRaster(picture('a', log, { now: 1 }));
  startRasters();
  await settle();
  expect(log).toEqual([]);
  fitRasters(.5);
  await settle();
  expect(log.splice(0)).toEqual(['a small']);
  fitRasters(1);
  await settle();
  expect(log).toEqual(['a large']);
});

test('clips=full keeps the large size at 0.5x, on a phone and elsewhere', async () => {
  for (const phone of [false, true]) {
    device({ phone, search: '?clips=full' });
    const { addRaster, fitRasters, startRasters, startSmall } = await load(), log: string[] = [];
    expect(startSmall()).toBe(phone);   // a phone still starts small and trades up
    fitRasters(.5);
    addRaster(picture('a', log));
    startRasters();
    await settle();
    expect(log).toEqual(['a large']);
  }
});

test('a size that cannot load leaves the picture as it is, and the next choice tries again', async () => {
  device({ phone: true });
  const { addRaster, fitRasters, startRasters, retryAfter } = await load(), log: string[] = [], warn = console.warn;
  retryAfter.length = 0;                // no tries of its own here: see the next test
  console.warn = () => { log.push('warned'); };
  try {
    addRaster(picture('a', log, { broken: 'large' }));
    addRaster(picture('b', log));
    startRasters();
    await settle();
    expect(log.splice(0)).toEqual(['warned', 'b large']);
    fitRasters(2);
    await settle();
    expect(log).toEqual(['warned']);
  } finally { console.warn = warn; }
});

test('after a page that ended with large pictures a phone keeps the small ones until the visitor chooses', async () => {
  device({ phone: true });
  const first = await load(), log: string[] = [], warn = console.warn;
  first.addRaster(picture('a', log));
  first.startRasters();
  await settle();
  expect(store.size).toBe(1);
  page.hidden = true;                   // the system may end a hidden page at any time: that says nothing
  page.dispatchEvent(new Event('visibilitychange'));
  expect(store.size).toBe(0);
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  expect(store.size).toBe(1);

  const next = await load(), after: string[] = [];
  console.warn = () => {};
  try {
    next.addRaster(picture('a', after));
    next.startRasters();
    await settle();
  } finally { console.warn = warn; }
  expect(after).toEqual([]);
  expect(store.size).toBe(0);           // one reload later it may try again
  next.fitRasters(1);
  await settle();
  expect(after).toEqual(['a large']);
  next.fitRasters(.5);
  await settle();
  expect(store.size).toBe(0);
});

test('a size that did not load is tried again after a pause, without holding up the others', async () => {
  device();
  const { addRaster, startRasters, retryAfter, stream } = await load(), log: string[] = [], warn = console.warn;
  retryAfter.splice(0, Infinity, 30, 30);
  let fails = 2;
  const flaky = picture('flaky', log);
  flaky.sizes[1]!.load = async () => {
    if (fails-- > 0) throw Error('network');
    return () => { log.push('flaky large'); };
  };
  console.warn = () => { log.push('warned'); };
  try {
    addRaster(flaky);
    addRaster(picture('steady', log, { at: 5 }));
    startRasters();
    await settle();
    expect(log.splice(0)).toEqual(['warned', 'steady large']);
    expect(dataset.rastersWaiting).toBe('1');
    await Bun.sleep(45);                // the first pause: it fails once more
    await settle();
    expect(log.splice(0)).toEqual(['warned']);
    await Bun.sleep(45);                // the second: it loads
    await settle();
    expect(log).toEqual(['flaky large']);
    expect([dataset.rastersWaiting, dataset.rastersLarge, stream.revision]).toEqual(['0', '2', 2]);
  } finally { console.warn = warn; }
});

test('after the last pause a size waits for the network or for the visitor', async () => {
  device();
  const { addRaster, fitRasters, startRasters, retryAfter } = await load(), log: string[] = [], warn = console.warn;
  retryAfter.splice(0, Infinity, 10);
  let online = false, tries = 0;
  const offline = picture('a', log);
  offline.sizes[1]!.load = async () => {
    tries++;
    if (!online) throw Error('offline');
    return () => { log.push('a large'); };
  };
  console.warn = () => {};
  try {
    addRaster(offline);
    startRasters();
    await settle();
    await Bun.sleep(60);
    await settle();
    expect([tries, dataset.rastersWaiting]).toEqual([2, '0']);   // the first try and one more: then it stops asking
    await Bun.sleep(40);
    expect(tries).toBe(2);
    dispatchEvent(new Event('online')); // back, but the file is still missing: its tries start again
    await settle();
    await Bun.sleep(60);
    await settle();
    expect(tries).toBe(4);
    online = true;
    fitRasters(1);                      // the visitor chooses
    await settle();
    expect(log).toEqual(['a large']);
  } finally { console.warn = warn; }
});
