/* the small panel next to the video player; runs in the page's isolated world */
if (window.__gsdOverlay) {
  window.__gsdOverlay.toggle();
}
else {
  const host = document.createElement('gsd-panel');
  const root = host.attachShadow({mode: 'closed'});
  root.innerHTML = `
    <style>
      :host { all: initial; position: fixed; z-index: 2147483647; display: block; }
      #panel { width: 300px; box-sizing: border-box; padding: 10px; border-radius: 10px; background: #0f172a; color: #e2e8f0;
        font: 13px/1.4 system-ui, sans-serif; box-shadow: 0 8px 28px rgba(0, 0, 0, .4); }
      header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; font-weight: 600; }
      button { font: inherit; cursor: pointer; border: 1px solid #475569; border-radius: 6px; background: #1e293b; color: inherit; padding: 4px 10px; }
      button.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
      button:disabled { opacity: .5; cursor: default; }
      button[hidden] { display: none; }
      #close { border: 0; background: none; font-size: 18px; line-height: 1; }
      #status { margin: 8px 0; min-height: 1.4em; }
      ul { list-style: none; margin: 0 0 8px; padding: 0; max-height: 168px; overflow: auto; }
      li { display: flex; gap: 8px; align-items: center; padding: 4px 0; border-top: 1px solid #1e293b; }
      li span { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    </style>
    <div id="panel">
      <header>Video saver <button id="close" title="Close" aria-label="Close">×</button></header>
      <button id="record" class="primary">Record while playing</button>
      <button id="save" class="primary" hidden>Save recording</button>
      <button id="cancel" hidden>Cancel</button>
      <div id="status" role="status"></div>
      <ul id="list"></ul>
      <button id="more">More options…</button>
    </div>`;
  document.documentElement.append(host);

  const $ = id => root.getElementById(id);
  const status = $('status');
  const ask = (cmd, extra) => chrome.runtime.sendMessage({method: 'panel', cmd, ...extra}).then(r => {
    if (r?.error) {
      throw Error(r.error);
    }
    return r;
  });
  const clock = s => new Date(s * 1000).toISOString().slice(11, 19);

  // the biggest video on the page; an embedded player is only visible as its frame
  const player = () => {
    const largest = selector => [...document.querySelectorAll(selector)]
      .map(e => e.getBoundingClientRect())
      .filter(r => r.width > 150 && r.height > 80)
      .sort((a, b) => b.width * b.height - a.width * a.height)[0];
    return largest('.flowplayer, .video-js, video') || largest('iframe');
  };
  const move = () => {
    const box = $('panel').getBoundingClientRect();
    const {left, top} = self.__gsdPlace(player(), {width: document.documentElement.clientWidth, height: innerHeight}, box);
    host.style.left = left + 'px';
    host.style.top = top + 'px';
  };

  let busy = false;
  let note = '';
  const refresh = async () => {
    if (busy) {
      return;
    }
    const s = await ask('status');
    const on = s.state === 'recording';
    $('record').hidden = on;
    $('record').disabled = s.state === 'elsewhere';
    $('save').hidden = $('cancel').hidden = !on;
    if (on) {
      status.textContent = s.bytes ? `Recording ${(s.bytes / 1e6).toFixed(1)} MB, spanning ${clock(s.seconds)}` :
        (s.protected ? 'DRM protected: this video cannot be recorded.' : 'Press play on the video.');
    }
    else {
      status.textContent = s.state === 'elsewhere' ? 'Recording in another tab.' : note;
    }
  };
  const list = async () => {
    const {entries} = await ask('list');
    $('list').replaceChildren(...entries.map(entry => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = entry.label;
      name.title = entry.url;
      const button = document.createElement('button');
      button.textContent = 'Download';
      button.onclick = () => ask('download', {entry}).catch(fail);
      li.append(name, button);
      return li;
    }));
  };
  const fail = e => {
    note = status.textContent = e.message;
  };

  const run = async (cmd, waiting) => {
    busy = true;
    note = '';
    status.textContent = waiting;
    $('save').disabled = true;
    try {
      const r = await ask(cmd);
      if (r.files) {
        note = `Saved ${r.files.join(', ')}` + (r.gaps ? `. Skipped sections missing: ${r.gaps}` : '');
      }
    }
    catch (e) {
      fail(e);
    }
    $('save').disabled = busy = false;
    await refresh();
  };
  $('record').onclick = () => run('start', 'Reloading the page…');
  $('save').onclick = () => run('save', 'Merging audio and video…');
  $('cancel').onclick = () => run('cancel', '');
  $('more').onclick = () => ask('window').catch(fail);

  let timers = [];
  const open = () => {
    host.style.display = 'block';
    const tick = () => {
      refresh().catch(fail);
      list().catch(() => {});
    };
    tick();
    move();
    timers = [setInterval(tick, 1500), setInterval(move, 300)];
  };
  const close = () => {
    host.style.display = 'none';
    timers.forEach(clearInterval);
  };
  $('close').onclick = close;

  window.__gsdOverlay = {root, toggle: () => host.style.display === 'none' ? open() : close()};
  open();
}
