/* "Record while playing": save what the player loads, without requesting anything again */
{
  const start = document.getElementById('record');
  const save = document.getElementById('record-save');
  const cancel = document.getElementById('record-cancel');
  const status = document.getElementById('record-status');
  const tabId = Number(new URLSearchParams(location.search).get('tabId'));
  const ID = 'recorder';
  let timer;

  const inPage = (details) => chrome.scripting.executeScript({
    target: {tabId, allFrames: true},
    world: 'MAIN',
    ...details
  }).then(a => a.map(o => o.result).filter(Boolean));

  const clock = s => new Date(s * 1000).toISOString().slice(11, 19);
  const poll = async () => {
    try {
      const frames = await inPage({func: () => window.__gsdRecord?.status()});
      const bytes = frames.reduce((sum, f) => sum + f.bytes, 0);
      const seconds = Math.max(0, ...frames.map(f => f.seconds));
      if (bytes) {
        status.textContent = `Recording: ${(bytes / 1e6).toFixed(1)} MB, spanning ${clock(seconds)}. Leave the video playing.`;
      }
      else if (frames.some(f => f.protected)) {
        status.textContent = 'This video is DRM protected and cannot be recorded.';
      }
      else {
        status.textContent = 'Press play in the video tab.';
      }
    }
    catch (e) {
      status.textContent = e.message;
    }
  };

  const show = recording => {
    start.hidden = recording;
    save.hidden = cancel.hidden = !recording;
    clearInterval(timer);
    if (recording) {
      timer = setInterval(poll, 1000);
    }
  };

  const finish = async () => {
    await chrome.scripting.unregisterContentScripts({ids: [ID]}).catch(() => {});
    await inPage({func: () => window.__gsdRecord?.stop()}).catch(() => {});
    show(false);
  };

  start.onclick = async () => {
    try {
      await chrome.scripting.unregisterContentScripts({ids: [ID]}).catch(() => {});
      await chrome.scripting.registerContentScripts([{
        id: ID,
        js: ['record/capture.js'],
        matches: ['*://*/*'],
        runAt: 'document_start',
        allFrames: true,
        world: 'MAIN',
        persistAcrossSessions: false
      }]);
      show(true);
      status.textContent = 'Reloading the video page…';
      // the recorder has to be there before the player starts
      await chrome.tabs.reload(tabId);
    }
    catch (e) {
      status.textContent = e.message;
    }
  };

  save.onclick = async () => {
    save.disabled = true;
    clearInterval(timer);
    status.textContent = 'Merging audio and video…';
    try {
      const {title} = await chrome.tabs.get(tabId);
      await inPage({files: ['record/mediabunny.js', 'record/save.js']});
      const results = await inPage({func: title => window.__gsdRecord?.save?.(title), args: [title]});
      if (!results.length) {
        throw Error('Nothing recorded yet. Press play in the video tab.');
      }
      const gaps = results.reduce((sum, r) => sum + r.gaps, 0);
      status.textContent = `Saved to Downloads: ${results.flatMap(r => r.files).join(', ')}.` +
        (gaps ? ` Missing sections that were skipped during playback: ${gaps}.` : '');
      await finish();
    }
    catch (e) {
      status.textContent = e.message;
      show(true);
    }
    save.disabled = false;
  };

  cancel.onclick = async () => {
    await finish();
    status.textContent = 'Recording discarded.';
  };

  if (tabId) {
    chrome.scripting.getRegisteredContentScripts({ids: [ID]}).then(a => show(a.length > 0));
  }
  else {
    start.hidden = true;
  }
}
