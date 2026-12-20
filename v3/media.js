/* the file types to look for, and the rule that decides whether a request is listed */
const media = {
  video: ['mp4', 'webm', 'm3u8', 'mpd', 'm4v', 'mkv', 'ts', 'mov', 'avi', 'ogg', 'mpg', 'wmv', 'flv', '3gp', 'm2ts', 'mts'],
  audio: ['mp3', 'aac', 'm4a', 'flac', 'wav', 'pcm', 'wma', 'weba', 'opus'],
  minSize: 10 * 1024
};

const MIMES = {
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/x-m4v': 'm4v', 'video/x-matroska': 'mkv', 'video/mp2t': 'ts',
  'video/quicktime': 'mov', 'video/x-msvideo': 'avi', 'video/ogg': 'ogg', 'audio/ogg': 'ogg', 'video/mpeg': 'mpg',
  'video/x-ms-wmv': 'wmv', 'video/x-flv': 'flv', 'video/3gpp': '3gp', 'audio/mpeg': 'mp3', 'audio/aac': 'aac',
  'audio/mp4': 'm4a', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
  'audio/webm': 'weba', 'application/dash+xml': 'mpd', 'application/vnd.apple.mpegurl': 'm3u8',
  'application/x-mpegurl': 'm3u8', 'audio/mpegurl': 'm3u8', 'audio/x-mpegurl': 'm3u8'
};

media.typeOf = (url, contentType = '') => {
  const ext = /\.([a-z0-9]+)$/.exec(new URL(url).pathname.toLowerCase())?.[1];
  if (media.video.includes(ext) || media.audio.includes(ext)) {
    return ext;
  }
  return MIMES[contentType.split(';')[0].trim().toLowerCase()];
};

// total size of the file, which for a ranged response is not the length of this part
media.sizeOf = (headers = []) => {
  const get = name => headers.find(h => h.name.toLowerCase() === name)?.value;
  const size = Number(get('content-range')?.split('/')[1] || get('content-length'));
  return size > 0 ? size : undefined;
};

media.wanted = ({url, contentType, size, requestType}, {types, minSize}) => {
  const type = media.typeOf(url, contentType);
  if (type ? !types.includes(type) : requestType !== 'media') {
    return false;
  }
  // playlists are always tiny
  return type === 'm3u8' || type === 'mpd' || size === undefined || size >= minSize;
};

self.media = media;
