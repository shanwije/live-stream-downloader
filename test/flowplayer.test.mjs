import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// runs the function that would be injected into the page against a fake page
async function players(page) {
  const context = vm.createContext({
    URL,
    location: { href: 'https://a.com/watch/1' },
    performance: { timing: { domComplete: 0 } },
    document: { querySelectorAll: () => [] },
    chrome: { scripting: { executeScript: async ({ func }) => [{ result: func() }] } },
    ...page,
  });
  context.self = context;
  vm.runInContext(readFileSync(new URL('../v3/data/job/extract.js', import.meta.url), 'utf8') + ';self.extract = extract;', context);
  return JSON.parse(JSON.stringify(await context.extract.player(1))).map((o) => [o.url, o.responseHeaders?.[0].value]);
}

test('reads the sources of a Flowplayer 7 player that has not been played', async () => {
  const root = {};
  const api = { conf: {
    clip: { sources: [{ type: 'application/x-mpegurl', src: '/v/master.m3u8' }] },
    playlist: [{ sources: [{ type: 'video/mp4', src: 'https://cdn.com/two.mp4' }] }],
  } };
  const found = await players({
    flowplayer: (el) => (el === root ? api : undefined),
    document: { querySelectorAll: (q) => (q.includes('.flowplayer') ? [root] : []) },
  });
  assert.deepEqual(found, [
    ['https://a.com/v/master.m3u8', 'application/x-mpegurl'],
    ['https://cdn.com/two.mp4', 'video/mp4'],
  ]);
});

test('reads the sources of Flowplayer Native players', async () => {
  const flowplayer = () => undefined;
  flowplayer.instances = [
    { opts: { src: 'https://cdn.com/a.m3u8' } },
    { opts: { src: [{ type: 'application/dash+xml', src: 'https://cdn.com/b.mpd' }, 'c.mp4'] } },
  ];
  assert.deepEqual(await players({ flowplayer }), [
    ['https://cdn.com/a.m3u8', undefined],
    ['https://cdn.com/b.mpd', 'application/dash+xml'],
    ['https://a.com/watch/c.mp4', undefined],
  ]);
});
