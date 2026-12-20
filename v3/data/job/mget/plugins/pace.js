/* global MyGet */

/* waits until a segment is due at the chosen playback speed before requesting it */
class PGet extends MyGet {
  async prepare(segment, position) {
    await super.prepare(segment, position);
    await self.playback.wait(segment.cache ? 0 : segment.duration || 0);
  }
}

self.MyGet = PGet;
