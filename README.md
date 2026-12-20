# gentle stream downloader

Fork of [chandler-stimson/live-stream-downloader](https://github.com/chandler-stimson/live-stream-downloader) (MPL-2.0).

Changes in this fork:

- One paced queue for every request. It obeys `Retry-After` and slows down after a 429 or 503.
- Recorded videos download at playback speed by default.
- Live playlists are recorded continuously until the stream ends or you press **Stop and save**.
- Playlist reloads and player fragments are hidden from the list.
- Restyled download window.
- Choose which video and audio file types to look for, and ignore files below a minimum size.
- Finds Flowplayer videos before they are played.
- The toolbar icon opens a small panel next to the video player.
- **Record while playing** saves what the player loads, without requesting anything again. Click it, the video page reloads, press play, then **Save recording**. Only what the player loads is saved; DRM-protected video is refused.

Limits: no tool can guarantee a server never returns 429. A live recording is written to disk when it
stops, so keep the window open. Audio served as a separate live stream is not merged into the video.

Load it from `chrome://extensions` → **Load unpacked** → the `v3` folder. Record only what you are allowed to.

Tests: `node --test test/*.test.mjs`

---

# live-stream-downloader
Download M3U8 live streams to the local disk

#### Content Creators
If you want this extension to ignore your website's streams, please request a pull merge for [blocked.json](https://github.com/chandler-stimson/live-stream-downloader/blob/master/v3/network/blocked.json), or open a bug report. To ensure protection against misuse, I also require an email that includes the link to the pull request from the owner of the website.


### MCP Server
This extension can be used with coding agents such as OpenCode. Read [FAQs page](https://webextension.org/listing/hls-downloader.html) for more info. Also check the [mcp.json](/v3/mcp/mcp.json) (LLM tool definition) file which defines available tools for an agent, using JSON-RPC 2.0 as the envelope and JSON Schema for input/output.
