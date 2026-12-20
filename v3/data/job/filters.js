/* global media */
/* settings for which file types to look for, and how small is too small */
chrome.storage.local.get({
  'network.types.core': [...media.video, ...media.audio],
  'min-size': media.minSize
}).then(prefs => {
  const chosen = new Set(prefs['network.types.core']);
  const boxes = [];
  for (const kind of ['video', 'audio']) {
    for (const type of media[kind]) {
      const box = Object.assign(document.createElement('input'), {type: 'checkbox', value: type, checked: chosen.has(type)});
      const label = document.createElement('label');
      label.append(box, ' ' + type);
      document.getElementById(kind + '-types').append(label);
      boxes.push(box);
      box.onchange = () => chrome.storage.local.set({
        'network.types.core': boxes.filter(b => b.checked).map(b => b.value)
      });
    }
  }

  const custom = document.getElementById('custom-size');
  const radios = [...document.querySelectorAll('[name=size]')];
  const kb = prefs['min-size'] / 1024;
  const preset = radios.find(r => Number(r.value) === kb) || radios.at(-1);
  preset.checked = true;
  custom.value = kb;
  document.getElementById('sizes').onchange = () => {
    const value = radios.find(r => r.checked).value;
    const size = value === 'custom' ? Math.max(0, Number(custom.value) || 0) : Number(value);
    custom.value = size;
    chrome.storage.local.set({'min-size': size * 1024});
  };
});
