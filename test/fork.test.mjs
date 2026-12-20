import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// The extension uses classic scripts, so load them into a sandbox.
function load(...files) {
  const context = vm.createContext({ console: { info() {}, warn() {}, error() {} }, URL, Response, setTimeout, Date, Math, crypto, Uint8Array, DataView, TextDecoder });
  context.self = context.window = context;
  for (const file of files) vm.runInContext(readFileSync(new URL(`../v3/data/job/${file}`, import.meta.url), 'utf8'), context);
  return (expression) => vm.runInContext(expression, context);
}

function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms) => { t += ms; }, advance: (ms) => { t += ms; } };
}

test('limiter obeys Retry-After and spaces requests', async () => {
  const c = clock(), sent = [], Limiter = load('pace.js')('Limiter');
  const limiter = new Limiter({ now: c.now, sleep: c.sleep, random: () => 0 });
  const replies = [[429, '30']];
  const send = async () => {
    sent.push(c.now());
    const [status, after] = replies.shift() ?? [200];
    return new Response('x', { status, headers: after ? { 'Retry-After': after } : {} });
  };
  assert.equal((await limiter.request('https://a.com/1', send)).status, 200);
  await limiter.request('https://a.com/2', send);
  assert.deepEqual(sent.slice(0, 2), [0, 30000]);
  assert.ok(sent[2] >= 31000);
});

test('playback pacing releases segments as fast as they play, without catching up', async () => {
  const c = clock(), Playback = load('pace.js')('Playback');
  const playback = new Playback({ speed: () => 2, now: c.now, sleep: c.sleep });
  const times = [];
  for (const duration of [4, 4, 4]) {
    await playback.wait(duration);
    times.push(c.now());
  }
  c.advance(60000);
  for (const duration of [4, 4]) {
    await playback.wait(duration);
    times.push(c.now());
  }
  assert.deepEqual(times, [0, 2000, 4000, 64000, 66000]);
});

test('list hides reloads and fragments', () => {
  const tidy = load('tidy.js')('tidy');
  const urls = [
    'https://a.com/x.m3u8?k=1&_HLS_msn=1&_HLS_part=0',
    'https://a.com/x.m3u8?k=1&_HLS_msn=2&_HLS_part=0',
    'https://a.com/1_part0.mp4', 'https://a.com/x_init_ab.mp4', 'https://a.com/s1.ts', 'https://a.com/movie.mp4',
  ];
  const out = tidy(new Map(urls.map((url) => [url, { url }])));
  assert.deepEqual([...out.keys()], ['https://a.com/x.m3u8?k=1', 'https://a.com/movie.mp4']);
  assert.equal(out.get('https://a.com/x.m3u8?k=1').url, 'https://a.com/x.m3u8?k=1');
});

test('parser downloads recorded playlists and hands live ones to the recorder', async () => {
  const run = load('externals/m3u8-parser.js', 'parse.js');
  const recorded = [];
  run('self').liveJob = async (url) => recorded.push(url);
  const parse = run('parse');
  const vod = '#EXTM3U\n#EXTINF:4,\nhttps://a.com/0.ts\n#EXT-X-ENDLIST';
  const next = async (segments) => segments.length;
  assert.equal(await parse(vod, null, 'https://a.com/v.m3u8', undefined, next), 1);
  await parse(vod.replace('#EXT-X-ENDLIST', ''), null, 'https://a.com/live.m3u8', undefined, next);
  assert.deepEqual(recorded, ['https://a.com/live.m3u8']);
});

const playlist = (first, count, extra = '', end = false) => ['#EXTM3U', '#EXT-X-TARGETDURATION:4', `#EXT-X-MEDIA-SEQUENCE:${first}`, extra,
  ...Array.from({ length: count }, (_, i) => `#EXTINF:4,\ns${first + i}.ts`), end ? '#EXT-X-ENDLIST' : ''].join('\n');

async function record(playlists, { stopAfter = Infinity, files = {} } = {}) {
  const c = clock(), written = [], events = [];
  const run = load('externals/m3u8-parser.js', 'live.js');
  const reason = await run('record')('https://a.com/live.m3u8', {
    now: c.now, sleep: c.sleep,
    fetch: async (url) => {
      const name = url.split('/').pop();
      if (name === 'live.m3u8') return new Response(playlists.length > 1 ? playlists.shift() : playlists[0]);
      return new Response(files[name] ?? `[${name}]`);
    },
    write: async (data) => written.push(Buffer.from(data).toString()),
    stopped: () => written.length >= stopAfter,
    onProgress: (p) => events.push(p),
  });
  return { reason, written, events };
}

test('records each new live segment once until the stream ends', async () => {
  const r = await record([playlist(5, 3), playlist(5, 3), playlist(6, 3), playlist(7, 3, '', true)]);
  assert.deepEqual(r.written, ['[s5.ts]', '[s6.ts]', '[s7.ts]', '[s8.ts]', '[s9.ts]']);
  assert.equal(r.reason, 'ended');
  assert.equal(r.events.at(-1).seconds, 20);
});

test('stops when asked', async () => {
  const r = await record([playlist(0, 6)], { stopAfter: 2 });
  assert.equal(r.written.length, 2);
  assert.equal(r.reason, 'stopped');
});

test('gives up when the stream goes quiet', async () => {
  const r = await record([playlist(0, 2)]);
  assert.equal(r.written.length, 2);
  assert.equal(r.reason, 'stalled');
});

test('reports segments that expired before they could be fetched', async () => {
  const r = await record([playlist(0, 2), playlist(5, 2, '', true)]);
  assert.equal(r.events.at(-1).missed, 3);
});

test('writes the init segment once', async () => {
  const map = '#EXT-X-MAP:URI="init.mp4"';
  const r = await record([playlist(0, 2, map), playlist(1, 2, map, true)]);
  assert.deepEqual(r.written, ['[init.mp4]', '[s0.ts]', '[s1.ts]', '[s2.ts]']);
});

test('decrypts AES-128 live segments', async () => {
  const key = new Uint8Array(16).fill(7), iv = new Uint8Array(16);
  iv[15] = 3; // the media sequence number is the default IV
  const imported = await crypto.subtle.importKey('raw', key, 'AES-CBC', false, ['encrypt']);
  const secret = await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, imported, Buffer.from('hello'));
  const r = await record([playlist(3, 1, '#EXT-X-KEY:METHOD=AES-128,URI="k"', true)], { files: { k: key, 's3.ts': secret } });
  assert.deepEqual(r.written, ['hello']);
});

test('starts a live recording near the live edge, not at the oldest buffered segment', async () => {
  const r = await record([playlist(0, 100, '', true)]);
  assert.deepEqual(r.written, ['[s97.ts]', '[s98.ts]', '[s99.ts]']);
  assert.equal(r.events.at(-1).missed, 0);
});

test('lowest quality still has a picture when there are audio-only variants', async () => {
  const run = load('externals/m3u8-parser.js', 'parse.js');
  const master = ['#EXTM3U', '#EXT-X-STREAM-INF:BANDWIDTH=900,RESOLUTION=640x360', 'high.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=300,RESOLUTION=320x180', 'low.m3u8', '#EXT-X-STREAM-INF:BANDWIDTH=64', 'audio.m3u8'].join('\n');
  const asked = [];
  run('self').chrome = { storage: { local: { get: async () => ({ quality: 'lowest' }) } } };
  run('self').pacedFetch = async (url) => {
    asked.push(url.split('/').pop());
    return new Response('#EXTM3U\n#EXTINF:4,\n0.ts\n#EXT-X-ENDLIST');
  };
  await run('parse')(master, null, 'https://a.com/m.m3u8', undefined, async () => {});
  assert.deepEqual(asked, ['low.m3u8']);
});
