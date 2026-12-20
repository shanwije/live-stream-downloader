import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ URL });
context.self = context;
vm.runInContext(readFileSync(new URL('../v3/media.js', import.meta.url), 'utf8'), context);
const { media } = context;
const all = { types: [...media.video, ...media.audio], minSize: 10 * 1024 };
const wanted = (file, options = all) => media.wanted({ requestType: 'xmlhttprequest', ...file }, options);

test('supports every requested file type', () => {
  const list = 'mp4 webm m3u8 mpd m4v mkv ts mov avi ogg mpg wmv flv 3gp m2ts mts mp3 aac m4a flac wav'.split(' ');
  for (const ext of list) {
    assert.ok(wanted({ url: `https://a.com/x.${ext.toUpperCase()}?t=1`, size: 5e6 }), ext);
  }
});

test('honors the chosen types', () => {
  const only = { types: ['mp4'], minSize: 0 };
  assert.ok(wanted({ url: 'https://a.com/x.mp4' }, only));
  assert.ok(!wanted({ url: 'https://a.com/x.mp3' }, only));
  assert.ok(!wanted({ url: 'https://a.com/play', contentType: 'audio/mpeg' }, only));
});

test('recognizes a type from Content-Type, and keeps unknown media elements', () => {
  assert.ok(wanted({ url: 'https://a.com/play', contentType: 'video/x-flv', size: 1e6 }));
  assert.ok(wanted({ url: 'https://a.com/play', requestType: 'media' }));
  assert.ok(!wanted({ url: 'https://a.com/api', contentType: 'application/json' }));
});

test('ignores small files, but never playlists or unknown sizes', () => {
  assert.ok(!wanted({ url: 'https://a.com/x.mp4', size: 500 }));
  assert.ok(wanted({ url: 'https://a.com/x.mp4' }));
  assert.ok(wanted({ url: 'https://a.com/x.m3u8', size: 500 }));
});

test('reads the full size from response headers', () => {
  assert.equal(media.sizeOf([{ name: 'Content-Length', value: '2' }, { name: 'content-range', value: 'bytes 0-1/5000' }]), 5000);
  assert.equal(media.sizeOf([{ name: 'content-length', value: '42' }]), 42);
  assert.equal(media.sizeOf([]), undefined);
});
