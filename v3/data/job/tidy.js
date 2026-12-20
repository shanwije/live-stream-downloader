/* one row per video: merge playlist reloads and hide the player's fragments */
self.tidy = entries => {
  const clean = url => {
    const [path, ...rest] = url.split('?');
    const query = rest.join('?').split('&').filter(p => p && !/^_HLS_(msn|part|skip)=/.test(p)).join('&');
    return query ? `${path}?${query}` : path;
  };
  const hasPlaylist = [...entries.keys()].some(url => /\.(m3u8|mpd)(\?|$)/i.test(url));
  const out = new Map();
  for (const [url, entry] of entries) {
    if (hasPlaylist && /(\.(ts|m4s)|_part\d+\.mp4|_init_[^/?]*\.mp4)(\?|$)/i.test(url)) {
      continue;
    }
    const key = clean(url);
    out.set(key, {...entry, url: key});
  }
  return out;
};
