# ID4 behavior port into FramePort

Inspected on 7 November 2026. Reference: [ID4 website](https://polyviral.org/id4/) and [ID4 2.0.1 release](https://github.com/newomp4/dl/releases/tag/v2.0.1). Detailed static findings, hashes, recovered module identities, API names and evidence boundaries are in [id4-engine-research.md](id4-engine-research.md).

## Implemented

- Two-pane Electron workspace: download composer and searchable history, list/grid views, Thai/English, light/dark themes, keyboard focus and narrower-window layouts. This layout is a reconstruction informed by packaged Swift component names and text. The public teaser does not show the complete native interface, so it is not a measured pixel match.
- Video/audio/text outputs, 8K source selection, MP3/M4A/FLAC/WAV, H.264/HEVC/original and ProRes 422/PCM16 MOV.
- Metadata/size inspection with estimates labeled approximate; unavailable sizes stay explicit. Timeline start/end fields and range controls support tenths of seconds. Most-replayed selection uses the source heatmap when available.
- FIFO queue with 1–3 concurrent downloads, per-job and whole-batch cancellation, independent temporary names and private cookie snapshots.
- Site captions to TXT, with optional local faster-whisper CPU/int8/base fallback. The installer creates a private Python venv under FramePort user data; Python must already be installed. Model files are downloaded on first transcription and reused locally.
- Existing-upload instrumental search with strict title/artist/duration checks. It does not separate vocals. Search scoring is reconstructed policy, not a recovered copy of ID4's exact numeric scoring.
- Individual Spotify links resolve public metadata, match a YouTube upload and tag the downloaded audio. Collections are rejected explicitly when complete public metadata cannot be established. Spotify audio is not fetched from Spotify.
- Optional metadata, artwork and video subtitles. MP4 conversion preserves embedded cover/subtitle streams. ProRes MOV retains subtitles and saves artwork losslessly as a version-safe `.cover.jpg`/`.cover.png` sidecar because the MOV muxer does not preserve MP4-style attached cover art.
- Durable history with search/filter, reveal, hide without deleting media, original source links, missing-file indication and retry-to-composer. Conversion failure preserves the source and reports a degraded result; history records its actual output type.

## Validation

`test-media-tools.js`, `test-download-queue.js`, `test-instrumental-search.js`, `test-spotify-resolver.js`, `test-speech-to-text.js` and `test-workspace-ui.js` cover parsing, range rejection, estimates, queue ordering/cancellation, matching policies, history safety, language, themes, focus and responsive layout.

`test-media-workflows.js` uses local generated media and a local HTTP server to verify real metadata inspection, exact-duration H.264 cuts, ProRes/PCM16, VTT-to-text, MP4 cover/subtitle retention, lossless ProRes cover sidecars, queued cancellation, filename collisions, degraded conversion and persisted history. Existing download-quality, multi-download, startup, language, path and updater checks also run.

Live YouTube metadata inspection and media download passed with the bundled PO-token provider. Windows installer and portable builds are under `dist/id4-port`; the packaged ASAR passed the startup smoke test. No publishing action was performed.

Real faster-whisper 1.2.1 inference was tested with a generated spoken WAV: “This is a test. We can download video and audio files.” The base/int8 model transcribed it correctly. The isolated installation pins PyAV 18.1.0 because [PyAV 19 removed an argument used by faster-whisper 1.2.1](https://github.com/SYSTRAN/faster-whisper/issues/1589). This is a smoke test, not an accuracy benchmark or a Thai speech evaluation.

## Remaining differences and unknowns

### macOS-style glass revision

The later supplied screenshot establishes a compact sidebar, a nearly empty dark blue-tinted library, small title-bar actions and macOS window controls. FramePort now uses a fluid 236–292px sidebar that scales with window width, visible option grids showing every resolution/audio/output value, segmented tabs, switches, sliders and filter buttons in a green accent, an anchored settings menu and a frameless rounded window. Minimize/maximize/close controls perform real window actions. Windows uses native Acrylic; macOS is configured for under-window Vibrancy, following [Electron's window material and title-bar APIs](https://www.electronjs.org/docs/latest/api/structures/base-window-options).

The reference is a small, perspective-distorted image, so exact physical dimensions and blur values are reconstructed rather than measured. The CSS also supplies translucent surfaces and a subdued blue cast when the OS material is unavailable. Composed secondary-text contrast was checked against worst-case white/black backdrops: dark sidebar 6.30:1, dark library 5.07:1 and light library 4.75:1. UI checks cover both themes, 125% zoom, narrow windows, settings dismissal with Escape, dropdown/radio synchronization and actual maximize/restore actions. The backend media integration suite still passes. Revised Windows artifacts are in `dist/glass`.

- The original macOS program was not executed. Native dimensions, animations, materials, keyboard ordering, exact matching weights and every runtime branch remain unverified. Static constants and function documentation are evidence, not execution traces.
- No native macOS Quick Look, Keychain consent, global download hotkey, bookmarklet/deep-link integration, full storyboard/playable section preview, notifications or native trash workflow were ported.
- Bulk input accepts up to 200 explicit links. YouTube playlist extraction uses yt-dlp. Full Spotify album/playlist crawling and ID4's custom TikTok fallback are not ported.
- Instrumental and Spotify helpers have fixture tests; live song-match accuracy is unverified. External extractor compatibility can change independently of FramePort.
- Whisper requires Python and an optional local install. The original Mac application bundles its Python runtime. Windows behavior was tested; this change was not built or run on macOS.

Local investigation artifacts, the original DMG, decoded package records, screenshots and REA export are under `C:\Users\ArmZ\AppData\Local\Temp\frameport-id4-research`. None of ID4's executable code, icons, fonts or media is packaged in FramePort. REA screenshot evidence: `ev_13b5066313bbdedce90ad7b4739b2e4e809d53ba1064206eeeadb063d06f13c5`; artifact inventory parent: `ev_f66f146a94bcee6f6b34f717a85afd79fc59c1f8b6413ae8e4f206357ec83db5`. Portable evidence export: `rea-evidence.json` in that investigation directory.
