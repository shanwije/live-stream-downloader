/* background side of the in-page panel: it can do what a page script cannot */
const overlay = {};
{
  const ID = 'recorder';
  const recording = async () => (await chrome.storage.session.get('recording')).recording;
  const inPage = (tabId, details) => chrome.scripting.executeScript({
    target: {tabId, allFrames: true},
    world: 'MAIN',
    ...details
  }).then(a => a.map(o => o.result).filter(Boolean));

  overlay.show = tabId => chrome.scripting.executeScript({
    target: {tabId},
    files: ['overlay/place.js', 'overlay/panel.js']
  });

  const finish = async tabId => {
    await chrome.scripting.unregisterContentScripts({ids: [ID]}).catch(() => {});
    await chrome.storage.session.remove('recording');
    await inPage(tabId, {func: () => window.__gsdRecord?.stop()}).catch(() => {});
  };

  // players load a main playlist and then one per quality from folders below it
  overlay.withoutVariants = entries => {
    const folder = url => new URL(url).pathname.replace(/[^/]*$/, '');
    const playlists = entries.filter(e => /\.m3u8(\?|$)/i.test(e.url));
    return entries.filter(e => !playlists.includes(e) || !playlists.some(main => {
      const [a, b] = [folder(main.url), folder(e.url)];
      return new URL(main.url).host === new URL(e.url).host && b !== a && b.startsWith(a);
    }));
  };

  // tab is always the sender's, never one named in the message
  overlay.handle = async (request, tab) => {
    const current = await recording();

    if (request.cmd === 'status') {
      if (current !== tab.id) {
        return {state: current ? 'elsewhere' : 'idle'};
      }
      const frames = await inPage(tab.id, {func: () => window.__gsdRecord?.status()});
      return {
        state: 'recording',
        bytes: frames.reduce((sum, f) => sum + f.bytes, 0),
        seconds: Math.max(0, ...frames.map(f => f.seconds)),
        protected: frames.some(f => f.protected)
      };
    }
    if (request.cmd === 'start') {
      if (current && current !== tab.id) {
        throw Error('Already recording in another tab.');
      }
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
      await chrome.storage.session.set({recording: tab.id});
      // the recorder has to be there before the player starts
      await chrome.tabs.reload(tab.id);
      return {};
    }
    if (request.cmd === 'save' && current === tab.id) {
      await inPage(tab.id, {files: ['record/mediabunny.js', 'record/save.js']});
      const {title} = await chrome.tabs.get(tab.id);
      const results = await inPage(tab.id, {func: title => window.__gsdRecord?.save?.(title), args: [title]});
      if (!results.length) {
        throw Error('Nothing recorded yet. Press play.');
      }
      await finish(tab.id);
      return {files: results.flatMap(r => r.files), gaps: results.reduce((sum, r) => sum + r.gaps, 0)};
    }
    if (request.cmd === 'cancel' && current === tab.id) {
      await finish(tab.id);
      return {};
    }
    if (request.cmd === 'list') {
      return {entries: await self.foundMedia(tab)};
    }
    if (request.cmd === 'download' || request.cmd === 'window') {
      // one video, or the full window with everything found
      await self.openJob(tab, request.entry ? [
        {key: 'only', value: 'true'},
        {key: 'append', value: JSON.stringify(request.entry)}
      ] : []);
      return {};
    }
    throw Error('Unknown request.');
  };

  chrome.runtime.onMessage.addListener((request, sender, response) => {
    if (request.method === 'panel' && sender.tab) {
      overlay.handle(request, sender.tab).then(response, e => response({error: e.message}));
      return true;
    }
  });
  // the reload that starts a recording also removes the panel
  chrome.tabs.onUpdated.addListener(async (tabId, info) => {
    if (info.status === 'complete' && await recording() === tabId) {
      overlay.show(tabId).catch(() => {});
    }
  });
  chrome.tabs.onRemoved.addListener(async tabId => {
    if (await recording() === tabId) {
      await finish(tabId);
    }
  });
}
self.overlay = overlay;
