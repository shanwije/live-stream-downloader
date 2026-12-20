/* Rate-limit protection: one paced queue for every request, honoring 429 and 503. */
class Limiter {
  constructor({
    gap = 1000, maxGap = 60000, maxRetries = 6, now = Date.now,
    sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
    random = Math.random, onBackoff = () => {}
  } = {}) {
    Object.assign(this, {gap, maxGap, maxRetries, now, sleep, random, onBackoff});
    this.hosts = new Map();
    this.queue = Promise.resolve();
  }
  // send() must issue the request; it is called once per attempt
  request(url, send) {
    const run = this.queue.then(() => this.attempt(new URL(url).host, send));
    this.queue = run.catch(() => {}); // the caller gets the error; the queue carries on
    return run;
  }
  async attempt(host, send) {
    const state = this.hosts.get(host) || {gap: this.gap, nextAt: 0};
    this.hosts.set(host, state);
    for (let attempt = 1; ; attempt += 1) {
      const wait = state.nextAt - this.now();
      if (wait > 0) {
        await this.sleep(wait);
      }
      const response = await send();
      if (response.status !== 429 && response.status !== 503) {
        state.nextAt = this.now() + Math.max(this.gap, state.gap);
        state.gap = Math.max(this.gap, state.gap * 0.8);
        return response;
      }
      state.gap = Math.min(this.maxGap, state.gap * 2);
      const header = response.headers.get('Retry-After');
      const date = Date.parse(header);
      let delay = Math.min(this.maxGap, this.gap * 2 ** attempt) * (1 + this.random() * 0.25);
      if (/^\d+$/.test(header || '')) {
        delay = Number(header) * 1000;
      }
      else if (isNaN(date) === false) {
        delay = date - this.now();
      }
      delay = Math.max(delay, state.gap);
      state.nextAt = this.now() + delay;
      if (attempt > this.maxRetries) {
        throw Error('RATE_LIMITED_' + response.status);
      }
      this.onBackoff({host, status: response.status, wait: delay});
    }
  }
}

/* releases recorded-video segments no faster than they would play */
class Playback {
  constructor({speed, now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))}) {
    Object.assign(this, {speed, now, sleep});
    this.reset();
  }
  reset() {
    this.due = 0;
  }
  async wait(duration = 0) {
    const wait = this.due - this.now();
    if (wait > 0) {
      await this.sleep(wait);
    }
    // measured from this release, so a delay is never followed by a burst
    this.due = this.now() + duration / this.speed() * 1000;
  }
}

self.Limiter = Limiter;
self.Playback = Playback;
