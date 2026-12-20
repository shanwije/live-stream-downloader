import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const u32 = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const box = (type, ...body) => {
  const data = body.flatMap((b) => [...b]);
  return Uint8Array.from([...u32(8 + data.length), ...Buffer.from(type), ...data]);
};
const join = (...parts) => Uint8Array.from(parts.flatMap((p) => [...p]));
// timescale 1000, so decode times are milliseconds
const init = (codec = 'avc1', extra = 0) => join(box('ftyp', u32(0)), box('moov', box('trak',
  box('tkhd', u32(0), u32(0), u32(0), u32(1)),
  box('mdia', box('mdhd', u32(0), u32(0), u32(0), u32(1000)),
    box('minf', box('stbl', box('stsd', u32(0), u32(1), box(codec, [extra]))))))));
const fragment = (ms, tag) => join(box('moof', box('traf', box('tfhd', u32(0), u32(1)), box('tfdt', u32(0), u32(ms)))), box('mdat', [tag]));

function page() {
  const appended = [];
  class SourceBuffer { constructor() { this.timestampOffset = 0; } appendBuffer(data) { appended.push(data.byteLength); } }
  class MediaSource { addSourceBuffer() { return new SourceBuffer(); } }
  const context = vm.createContext({ MediaSource, SourceBuffer, Blob, Uint8Array, ArrayBuffer, addEventListener() {} });
  context.window = context;
  vm.runInContext(readFileSync(new URL('../v3/record/capture.js', import.meta.url), 'utf8'), context);
  const add = (mime = 'video/mp4; codecs="avc1"') => new context.MediaSource().addSourceBuffer(mime);
  return { add, appended, record: context.__gsdRecord };
}
const bytes = async (blob) => [...new Uint8Array(await blob.arrayBuffer())];
// the mdat tags of a part, in file order
const tags = async (part) => {
  const data = await bytes(part.blob);
  return data.flatMap((_, i) => (String.fromCharCode(...data.slice(i, i + 4)) === 'mdat' ? [data[i + 4]] : []));
};

test('keeps what the player appends, however it is chunked, and passes it on', async () => {
  const { add, appended, record } = page();
  const buffer = add();
  const all = join(init(), fragment(0, 1), fragment(4000, 2));
  for (let i = 0; i < all.length; i += 7) buffer.appendBuffer(all.slice(i, i + 7));
  assert.equal(appended.reduce((a, b) => a + b), all.length);
  const [part] = record.parts()[0];
  assert.deepEqual(await bytes(part.blob), [...all]);
});

test('orders by time and keeps one copy after seeking back and forth', async () => {
  const { add, record } = page();
  const buffer = add();
  for (const data of [init(), fragment(8000, 3), fragment(0, 1), fragment(4000, 2), fragment(8010, 4)]) buffer.appendBuffer(data);
  assert.deepEqual(await tags(record.parts()[0][0]), [1, 2, 4]);
  assert.equal(record.status().seconds, 8);
});

test('folds timestampOffset into the fragment times', async () => {
  const { add, record } = page();
  const buffer = add();
  buffer.appendBuffer(init());
  buffer.timestampOffset = 10;
  buffer.appendBuffer(fragment(0, 2));
  buffer.timestampOffset = 0;
  buffer.appendBuffer(fragment(0, 1));
  const [part] = record.parts()[0];
  assert.deepEqual(await tags(part), [1, 2]);
  const data = await bytes(part.blob);
  const second = data.length - data.join().split('116,102,100,116').at(-1).split(',').slice(1).length;
  assert.deepEqual(data.slice(second + 4, second + 8), u32(10000));
});

test('a quality switch stays in one track, and a newer copy replaces the older one', async () => {
  const { add, record } = page();
  const buffer = add();
  for (const data of [init(), fragment(0, 1), fragment(4000, 2), init('avc1', 9), fragment(4000, 3), fragment(8000, 4)]) buffer.appendBuffer(data);
  const runs = record.parts()[0];
  assert.equal(record.parts().length, 1);
  assert.deepEqual(await Promise.all(runs.map(tags)), [[1], [3, 4]]);
});

test('refuses protected video', () => {
  const { add, record } = page();
  const buffer = add();
  buffer.appendBuffer(init('encv'));
  buffer.appendBuffer(fragment(0, 1));
  assert.equal(record.status().protected, true);
  assert.equal(record.status().bytes, 0);
});

test('keeps other containers in arrival order', async () => {
  const { add, record } = page();
  const buffer = add('audio/webm; codecs="opus"');
  buffer.appendBuffer(Uint8Array.from([1, 2]));
  buffer.appendBuffer(Uint8Array.from([3]).buffer);
  assert.deepEqual(await bytes(record.parts()[0][0].blob), [1, 2, 3]);
});
