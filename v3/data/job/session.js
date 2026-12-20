/* global Limiter, Playback, record, events */
/* wires the rate-limit protection and live recording into the page */
{
  const speed = document.getElementById('speed');
  const gap = document.getElementById('gap');
  const status = document.getElementById('status');
  const stop = document.getElementById('stop-live');

  chrome.storage.local.get({speed: '1', gap: 1000}).then(prefs => {
    speed.value = prefs.speed;
    gap.value = prefs.gap;
    limiter.gap = Number(prefs.gap);
  });
  speed.onchange = () => chrome.storage.local.set({speed: speed.value});
  gap.onchange = () => {
    limiter.gap = Math.max(250, Number(gap.value) || 1000);
    chrome.storage.local.set({gap: limiter.gap});
  };

  const limiter = new Limiter({
    onBackoff: ({host, status: code, wait}) => {
      status.textContent = `${host} returned ${code}. Waiting ${Math.ceil(wait / 1000)}s, then continuing.`;
    }
  });
  self.pacedRequest = (url, send) => limiter.request(url, send);
  self.pacedFetch = url => limiter.request(url, () => fetch(url, {credentials: 'include', cache: 'no-store'}));
  self.playback = new Playback({speed: () => Number(speed.value)});

  events.before.add(() => {
    self.playback.reset();
    status.textContent = '';
  });

  self.liveJob = async (url, file) => {
    const writer = await file.createWritable();
    let stopped = false;
    let last = {seconds: 0, missed: 0};
    stop.onclick = () => stopped = true;
    stop.hidden = false;
    document.body.dataset.mode = 'live';
    // the stream sets the pace; a long pause would fall behind and lose segments after a 429
    const pause = limiter.gap;
    limiter.gap = Math.min(pause, 250);
    limiter.hosts.clear(); // each host still remembers the longer pause

    const clock = s => new Date(s * 1000).toISOString().slice(11, 19);
    try {
      const reason = await record(url, {
        fetch: self.pacedFetch,
        write: data => writer.write(data),
        stopped: () => stopped,
        onProgress: p => {
          last = p;
          const lost = p.missed ? `, ${p.missed} segments lost` : '';
          status.textContent = `Recording live: ${clock(p.seconds)}${lost}`;
          document.title = `REC ${clock(p.seconds)}`;
        }
      });
      const why = {ended: 'the stream ended', stopped: 'you stopped it', stalled: 'no new video arrived'}[reason];
      const lost = last.missed ? ` ${last.missed} segments were lost.` : '';
      status.textContent = `Saved ${clock(last.seconds)} because ${why}.${lost}`;
      document.title = 'Done. Recording saved.';
      document.body.dataset.mode = 'done';
    }
    finally {
      // closing is what puts the file on disk, so keep what was recorded even after an error
      limiter.gap = pause;
      await writer.close();
      stop.hidden = true;
    }
  };
}
