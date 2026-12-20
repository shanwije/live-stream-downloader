/* global m3u8Parser */
/* records a live HLS playlist by reloading it until it ends, stalls, or is stopped */
const record = async (url, {
  fetch, write, stopped = () => false, onProgress = () => {}, now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
}) => {
  const get = async href => {
    const response = await fetch(href);
    if (!response.ok) {
      throw Error('STATUS_' + response.status);
    }
    return response;
  };
  const keys = new Map();
  const decrypt = async (data, segment, sequence) => {
    if (!segment.key || segment.key.method === 'NONE') {
      return data;
    }
    if (segment.key.method !== 'AES-128') {
      throw Error('UNSUPPORTED_ENCRYPTION');
    }
    const href = new URL(segment.key.uri, url).href;
    if (!keys.has(href)) {
      const raw = await (await get(href)).arrayBuffer();
      keys.set(href, await crypto.subtle.importKey('raw', raw, 'AES-CBC', false, ['decrypt']));
    }
    let iv = segment.key.iv;
    if (!iv) {
      iv = new Uint8Array(16);
      new DataView(iv.buffer).setUint32(12, sequence);
    }
    return crypto.subtle.decrypt({name: 'AES-CBC', iv}, keys.get(href), data);
  };

  let next; // sequence number of the first segment not yet handled
  let init;
  let seconds = 0;
  let missed = 0;
  let target = 4;
  let lastNew = now();

  for (;;) {
    const started = now();
    let manifest;
    try {
      const parser = new m3u8Parser.Parser();
      parser.push(await (await get(url)).text());
      parser.end();
      manifest = parser.manifest;
    }
    catch (e) {
      console.warn('playlist reload failed', e.message);
    }

    if (manifest) {
      target = manifest.targetDuration || target;
      const first = manifest.mediaSequence || 0;
      // join where a player would: three segments back from the newest
      next ??= first + Math.max(0, manifest.segments.length - 3);
      for (const [index, segment] of manifest.segments.entries()) {
        const sequence = first + index;
        if (sequence < next) {
          continue;
        }
        if (stopped()) {
          return 'stopped';
        }
        missed += sequence - next;
        next = sequence + 1;
        lastNew = now();
        try {
          const map = segment.map && new URL(segment.map.uri, url).href;
          if (map && map !== init) {
            await write(await (await get(map)).arrayBuffer());
            init = map;
          }
          const data = await (await get(new URL(segment.uri, url).href)).arrayBuffer();
          await write(await decrypt(data, segment, sequence));
          seconds += segment.duration || 0;
        }
        catch (e) {
          if (e.message === 'UNSUPPORTED_ENCRYPTION') {
            throw e;
          }
          console.warn('segment lost', sequence, e.message);
          missed += 1;
        }
        onProgress({seconds, missed});
      }
      if (manifest.endList) {
        onProgress({seconds, missed});
        return 'ended';
      }
    }
    if (stopped()) {
      return 'stopped';
    }
    if (now() - lastNew > Math.max(30, target * 6) * 1000) {
      return 'stalled';
    }
    const wait = started + target * 1000 - now();
    await sleep(Math.max(1000, wait));
  }
};
self.record = record;
