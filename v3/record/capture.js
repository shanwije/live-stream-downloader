/* runs in the page: keeps a copy of everything the player hands to the video element,
   so nothing is requested a second time */
if (!window.__gsdRecord && window.MediaSource) {
  const tracks = [];
  let active = true;

  const join = (a, b) => {
    const out = new Uint8Array(a.length + b.length);
    out.set(a);
    out.set(b, a.length);
    return out;
  };
  const u32 = (b, at) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
  const write32 = (b, at, n) => b.set([n >>> 24, n >>> 16, n >>> 8, n], at);
  const name = (b, at) => String.fromCharCode(b[at + 4], b[at + 5], b[at + 6], b[at + 7]);

  // every box found at the end of the path
  const find = (b, path, start = 0, end = b.length) => {
    const found = [];
    for (let at = start; at + 8 <= end;) {
      const size = u32(b, at);
      if (size < 8) {
        break;
      }
      if (name(b, at) === path[0]) {
        const box = {at, body: at + 8, end: at + size};
        found.push(...(path.length === 1 ? [box] : find(b, path.slice(1), box.body, box.end)));
      }
      at += size;
    }
    return found;
  };

  const readInit = init => {
    const scales = {};
    let setup = '';
    let locked = false;
    for (const trak of find(init, ['moov', 'trak'])) {
      const [tkhd] = find(init, ['tkhd'], trak.body, trak.end);
      const [mdhd] = find(init, ['mdia', 'mdhd'], trak.body, trak.end);
      const [stsd] = find(init, ['mdia', 'minf', 'stbl', 'stsd'], trak.body, trak.end);
      if (tkhd && mdhd) {
        scales[u32(init, tkhd.body + (init[tkhd.body] ? 20 : 12))] = u32(init, mdhd.body + (init[mdhd.body] ? 20 : 12));
      }
      if (stsd) {
        setup += String.fromCharCode(...init.subarray(stsd.at, stsd.end));
        locked ||= ['encv', 'enca'].includes(name(init, stsd.body + 8));
      }
    }
    return {scales, setup, locked};
  };

  // returns the start time in seconds, and moves the stored times by timestampOffset
  const place = (moof, scales, offset) => {
    let time;
    for (const traf of find(moof, ['moof', 'traf'])) {
      const [tfhd] = find(moof, ['tfhd'], traf.body, traf.end);
      const [tfdt] = find(moof, ['tfdt'], traf.body, traf.end);
      const scale = tfhd && scales[u32(moof, tfhd.body + 4)];
      if (!tfdt || !scale) {
        continue;
      }
      const wide = moof[tfdt.body] === 1;
      const stored = wide ? u32(moof, tfdt.body + 4) * 2 ** 32 + u32(moof, tfdt.body + 8) : u32(moof, tfdt.body + 4);
      const moved = Math.max(0, Math.round(stored + offset * scale));
      if (wide) {
        write32(moof, tfdt.body + 4, Math.floor(moved / 2 ** 32));
        write32(moof, tfdt.body + 8, moved % 2 ** 32);
      }
      else {
        write32(moof, tfdt.body + 4, moved);
      }
      time ??= moved / scale;
    }
    return time;
  };

  // MP4 arrives as boxes, possibly split across appends
  const takeBoxes = (track, offset) => {
    while (track.pending.length >= 8) {
      const size = u32(track.pending, 0);
      if (size < 8) {
        track.pending = new Uint8Array();
        return;
      }
      if (track.pending.length < size) {
        return;
      }
      const box = track.pending.slice(0, size);
      track.pending = track.pending.subarray(size);
      const type = name(box, 0);

      if (type === 'ftyp') {
        track.ftyp = box;
      }
      else if (type === 'moov') {
        const init = join(track.ftyp || new Uint8Array(), box);
        const {scales, setup, locked} = readInit(init);
        track.protected ||= locked;
        // players repeat the init segment; only a new codec setup is a new one
        if (track.current?.setup !== setup) {
          track.current = {init, scales, setup};
        }
      }
      else if (type === 'moof') {
        track.moof = box;
      }
      else if (type === 'mdat' && track.moof && track.current && !track.protected) {
        const time = place(track.moof, track.current.scales, offset);
        const {fragments} = track;
        // a re-download of the same moment, at any quality, replaces the older copy
        const same = fragments.findIndex(f => Math.abs(f.time - time) < 0.25);
        const fragment = {time, init: track.current.init, blob: new Blob([track.moof, box])};
        if (same === -1) {
          fragments.push(fragment);
        }
        else {
          fragments[same] = fragment;
        }
        track.moof = undefined;
      }
    }
  };

  const keep = (track, data, offset) => {
    const view = ArrayBuffer.isView(data) ?
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
    if (track.mime.includes('mp4')) {
      track.pending = join(track.pending, view);
      takeBoxes(track, offset);
    }
    else {
      track.raw.push(new Blob([view.slice()]));
    }
  };

  const owners = new WeakMap();
  const addSourceBuffer = MediaSource.prototype.addSourceBuffer;
  MediaSource.prototype.addSourceBuffer = function(mime) {
    const buffer = addSourceBuffer.call(this, mime);
    if (active) {
      const track = {mime: String(mime).toLowerCase(), pending: new Uint8Array(), fragments: [], raw: [], protected: false};
      tracks.push(track);
      owners.set(buffer, track);
    }
    return buffer;
  };
  const appendBuffer = SourceBuffer.prototype.appendBuffer;
  SourceBuffer.prototype.appendBuffer = function(data) {
    const track = owners.get(this);
    if (track && active) {
      try {
        keep(track, data, this.timestampOffset || 0);
      }
      catch (e) {
        console.warn('[recorder]', e);
      }
    }
    return appendBuffer.call(this, data);
  };

  // for each track, the pieces in playing order; a new piece starts where the codec setup changes
  const parts = () => tracks.filter(t => !t.protected).map(t => {
    if (t.raw.length) {
      return [{mime: t.mime, blob: new Blob(t.raw)}];
    }
    const runs = [];
    for (const f of [...t.fragments].sort((a, b) => a.time - b.time)) {
      if (runs.at(-1)?.[0] !== f.init) {
        runs.push([f.init]);
      }
      runs.at(-1).push(f.blob);
    }
    return runs.map(run => ({mime: t.mime, blob: new Blob(run)}));
  }).filter(list => list.length);

  const status = () => {
    let seconds = 0;
    for (const {fragments} of tracks) {
      if (fragments.length) {
        const times = fragments.map(f => f.time);
        seconds = Math.max(seconds, times.reduce((a, b) => Math.max(a, b)) - times.reduce((a, b) => Math.min(a, b)));
      }
    }
    return {
      seconds: Math.round(seconds),
      bytes: parts().flat().reduce((sum, p) => sum + p.blob.size, 0),
      protected: tracks.some(t => t.protected)
    };
  };

  const stop = () => {
    active = false;
    tracks.length = 0;
  };

  addEventListener('beforeunload', e => {
    if (active && status().bytes) {
      e.preventDefault();
    }
  });

  Object.defineProperty(window, '__gsdRecord', {value: {parts, status, stop}});
}
