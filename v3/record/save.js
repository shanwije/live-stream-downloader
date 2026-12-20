/* runs in the page after capture.js and mediabunny.js: merges the tracks and downloads the file */
if (window.__gsdRecord) {
  const recorder = window.__gsdRecord;
  const M = self.Mediabunny;

  const download = (blob, filename) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.documentElement.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };

  // the parameter sets of an H.264 stream, written the way they appear between frames
  const parameterSets = description => {
    const d = new Uint8Array(description.buffer || description, description.byteOffset || 0, description.byteLength);
    const size = (d[4] & 3) + 1;
    const out = [];
    let at = 5;
    for (const mask of [31, 255]) {
      let count = d[at++] & mask;
      while (count--) {
        const length = (d[at] << 8) | d[at + 1];
        at += 2;
        for (let i = size - 1; i >= 0; i--) {
          out.push(i < 4 ? (length >>> (8 * i)) & 255 : 0);
        }
        out.push(...d.subarray(at, at + length));
        at += length;
      }
    }
    return Uint8Array.from(out);
  };

  // the tracks of one kind, one for each piece, read as a single stream
  const reader = async (tracks, sizes) => {
    const pieces = [];
    for (const [n, track] of tracks.entries()) {
      pieces.push({
        codec: await track.getCodec(),
        config: await track.getDecoderConfig(),
        sink: new M.EncodedPacketSink(track),
        size: sizes[n]
      });
    }
    // the biggest piece describes the file
    const main = [...pieces].sort((a, b) => b.size - a.size)[0];
    const switches = main.codec === 'avc' && new Set(pieces.map(p => String(new Uint8Array(p.config.description || [])))).size > 1;

    async function* packets() {
      for (const {sink, config} of pieces) {
        // a quality switch needs its parameter sets next to every key frame
        const sets = switches && config.description ? parameterSets(config.description) : null;
        for await (const packet of sink.packets()) {
          if (sets && packet.type === 'key') {
            const data = new Uint8Array(sets.length + packet.data.length);
            data.set(sets);
            data.set(packet.data, sets.length);
            yield packet.clone({data});
          }
          else {
            yield packet;
          }
        }
      }
    }
    return {codec: main.codec, meta: {decoderConfig: main.config}, packets: packets()};
  };

  // copies the packets into one MP4 without re-encoding
  const merge = async runs => {
    const found = {video: [], audio: []};
    for (const part of runs) {
      const input = new M.Input({source: new M.BlobSource(part.blob), formats: M.ALL_FORMATS});
      for (const [kind, tracks] of [['video', await input.getVideoTracks()], ['audio', await input.getAudioTracks()]]) {
        if (tracks.length) {
          found[kind].push({track: tracks[0], size: part.blob.size});
        }
      }
    }

    const chunks = [];
    const output = new M.Output({
      format: new M.Mp4OutputFormat({fastStart: 'fragmented'}),
      target: new M.StreamTarget(new WritableStream({
        write: ({data}) => void chunks.push(new Blob([data]))
      }))
    });
    const streams = [];
    for (const [kind, list] of Object.entries(found)) {
      if (!list.length) {
        continue;
      }
      const {codec, meta, packets} = await reader(list.map(o => o.track), list.map(o => o.size));
      const source = kind === 'video' ? new M.EncodedVideoPacketSource(codec) : new M.EncodedAudioPacketSource(codec);
      output[kind === 'video' ? 'addVideoTrack' : 'addAudioTrack'](source);
      streams.push({source, meta, packets, packet: (await packets.next()).value});
    }
    const start = Math.min(...streams.map(s => s.packet.timestamp));
    await output.start();

    let gaps = 0;
    let last;
    for (;;) {
      // always the earliest pending packet, which keeps the tracks interleaved
      const next = streams.filter(s => s.packet).sort((a, b) => a.packet.timestamp - b.packet.timestamp)[0];
      if (!next) {
        break;
      }
      if (next === streams[0]) {
        gaps += last !== undefined && next.packet.timestamp - last > 1.5 ? 1 : 0;
        last = next.packet.timestamp;
      }
      await next.source.add(next.packet.clone({timestamp: next.packet.timestamp - start}), next.meta);
      next.packet = (await next.packets.next()).value;
    }
    await output.finalize();
    return {blob: new Blob(chunks, {type: 'video/mp4'}), gaps};
  };

  recorder.save = async title => {
    const tracks = recorder.parts();
    if (!tracks.length) {
      return null;
    }
    const size = runs => runs.reduce((sum, p) => sum + p.blob.size, 0);
    // a page may have more than one player or language; take the biggest of each
    const pick = kind => tracks.filter(t => t[0].mime.startsWith(kind)).sort((a, b) => size(b) - size(a))[0] || [];
    const {blob, gaps} = await merge([...pick('video/'), ...pick('audio/')]);
    const safe = (title || document.title || 'recording').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 100) || 'recording';
    download(blob, safe + '.mp4');
    return {files: [safe + '.mp4'], gaps};
  };
}
