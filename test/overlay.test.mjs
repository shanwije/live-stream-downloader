import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const load = (file, context) => {
  context.self = context;
  vm.runInContext(readFileSync(new URL(file, import.meta.url), 'utf8'), vm.createContext(context));
  return context;
};

test('places the panel beside the player, or in its corner when there is no room', () => {
  const { __gsdPlace: place } = load('../v3/overlay/place.js', {});
  const view = { width: 1200, height: 800 };
  const size = { width: 300, height: 200 };
  const at = (player) => JSON.parse(JSON.stringify(place(player, view, size)));
  assert.deepEqual(at({ left: 100, top: 50, right: 700, bottom: 400 }), { left: 708, top: 50 });
  assert.deepEqual(at({ left: 500, top: 50, right: 1150, bottom: 400 }), { left: 192, top: 50 });
  assert.deepEqual(at({ left: 0, top: -900, right: 1200, bottom: -300 }), { left: 892, top: 8 });
  assert.deepEqual(at(null), { left: 892, top: 8 });
});

function service() {
  const calls = [];
  const session = {};
  const note = (name) => async (...args) => void calls.push([name, ...args]);
  const chrome = {
    storage: { session: { get: async () => ({ ...session }), set: async (o) => void Object.assign(session, o), remove: async (k) => void delete session[k] } },
    scripting: {
      registerContentScripts: note('register'), unregisterContentScripts: note('unregister'),
      executeScript: async ({ target }) => { calls.push(['run', target.tabId]); return [{ result: { bytes: 5, seconds: 2 } }]; },
    },
    tabs: {
      reload: note('reload'), get: async (id) => ({ id }),
      onRemoved: { addListener() {} }, onUpdated: { addListener() {} },
    },
    runtime: { onMessage: { addListener() {} } },
  };
  const { overlay } = load('../v3/overlay/service.js', { chrome, console, URL });
  return { overlay, calls };
}

test('records only the tab that asked, and reports to that tab only', async () => {
  const { overlay, calls } = service();
  await overlay.handle({ cmd: 'start' }, { id: 7 });
  assert.deepEqual(calls.filter((c) => c[0] === 'reload'), [['reload', 7]]);
  assert.equal((await overlay.handle({ cmd: 'status', tabId: 7 }, { id: 8 })).state, 'elsewhere');
  const own = await overlay.handle({ cmd: 'status' }, { id: 7 });
  assert.deepEqual([own.state, own.bytes], ['recording', 5]);
  await assert.rejects(overlay.handle({ cmd: 'start' }, { id: 8 }), /another tab/);
  await overlay.handle({ cmd: 'cancel' }, { id: 7 });
  assert.equal((await overlay.handle({ cmd: 'status' }, { id: 7 })).state, 'idle');
});

test('lists a video once, not once per quality', () => {
  const { overlay } = service();
  const urls = ['https://a.com/v/url_0/low.m3u8', 'https://a.com/v/master.m3u8?t=1', 'https://a.com/other/b.m3u8', 'https://a.com/v/url_8/hi.m3u8', 'https://a.com/v/clip.mp4'];
  const kept = overlay.withoutVariants(urls.map((url) => ({ url }))).map((e) => e.url);
  assert.deepEqual(kept, [urls[1], urls[2], urls[4]]);
});
