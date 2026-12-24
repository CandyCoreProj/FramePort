# ID4 2.0.1 engine investigation

Inspected 2026-11-07 for the FramePort reconstruction. This report describes **static observations**, not a successful run of ID4. The supplied release is a macOS arm64 application; it was not executed on this Windows host.

## Artifact and evidence identity

| Item | Identity / location |
| --- | --- |
| Release | `https://github.com/newomp4/dl/releases/download/v2.0.1/ID4.dmg` |
| DMG SHA-256 | `81c785056b85cadff8b97d230fd1a4d9eda97178f93ccc2f3d6d5364d8f0fbbe` |
| Swift executable SHA-256 | `debe56b032dfb638a2e273b73e6f28bf6f9d30d6417e4b34734fedc7fd3f17bb` |
| Engine SHA-256 | `446fb0d921ea0a4da3d858acf96655e5c1c315c6a25023085bbb25d26ce7343c` |
| REA engine inventory | Parent `ev_f66f146a94bcee6f6b34f717a85afd79fc59c1f8b6413ae8e4f206357ec83db5`; summary `ev_04708297f6f490a21bd21b0c7d81d10dd7e9040d3a3a14b76326593f5bf0f4eb` |
| Local investigation root | `C:\Users\ArmZ\AppData\Local\Temp\frameport-id4-research` |

The REA inventory identified the engine as Mach-O, without recognizing its appended Python archive. A read-only Python parser recovered the PyInstaller cookie at file offset `17349786`, archive base `88400`, and TOC at relative offset `17260890` (496 bytes). The cookie declares Python `314` and `libpython3.14.dylib`. The TOC contains `engine_server` (file offset `113167`, compressed 12167 bytes, uncompressed 25650) and `PYZ.pyz` (file offset `125334`, 17223956 bytes).

`PYZ.pyz` has 2359 module entries. A custom marshal reader parsed Python 3.14 code records into data structures without importing or executing them. Every selected module was consumed exactly to its recorded uncompressed length. Stored filenames, function names, first-line numbers, docstrings, constant values, and referenced identifiers are available. **No complete bytecode disassembly or decompilation was performed.** Control-flow claims below follow explicit shipped function documentation and matching constants/references, rather than independently reconstructed instruction graphs.

| Module | PYZ relative compressed offset / bytes | Uncompressed SHA-256 |
| --- | --- | --- |
| `app` | `1066665 / 214022` | `1e9eb7b8e38cdd392aefda07dd7a98c4e6eab5981e8a3f050d5817fea02f5b50` |
| `sections` | `9069029 / 44361` | `0f1938c25452702cf8434b9f81e9ce8df4c54c09619380ee4bda99c12715436e` |
| `instrumental` | `6001570 / 11628` | `ca50e67eea6350a3884d74b1417092b16e8798247223c1ff32e7c27e31237886` |
| `spotify` | `9238398 / 7365` | Recorded in local inventory; not independently hashed for this report |
| `tiktok` | `9513087 / 6809` | Recorded in local inventory; not independently hashed for this report |

Reproducibility files in the local investigation root: `extract-engine.py`, `engine-inventory.json`, `parse-marshal.py`, `pyz-inventory.json`, `app-code.json`, `sections-code.json`, `instrumental-code.json`, `spotify-code.json`, `tiktok-code.json`, and corresponding `*-functions.txt`. These are investigation artifacts, not application dependencies. Two DMG symlinks could not be created by 7-Zip on Windows (`Applications`, `libctranslate2.4.8.2.dylib`); regular selected executables were extracted successfully.

## Architecture and lifecycle

Observed in `engine_server`'s module documentation/constants and the Swift executable's strings:

- SwiftUI shell launches the packaged Python engine as a child process. Flask/Werkzeug serves JSON on `127.0.0.1`; yt-dlp handles extraction/downloads and FFmpeg handles conversions.
- Shell supplies a random `ID4_API_TOKEN`. Every `/api` request returns it as `X-ID4-Token`. `app._require_api_token` and cross-origin/host checks exist.
- `ID4_PORT` optionally chooses a port; otherwise the OS chooses. Engine prints `ID4_ENGINE_READY port=<port>` after listening.
- `ID4_DATA_DIR` optionally selects the engine data folder. The Mac default is `~/Downloads/ID4`.
- The shell holds stdin open. EOF and SIGTERM trigger shutdown, job cancellation, FFmpeg shutdown, and scratch cleanup.
- `.engine.lock` prevents two engine instances from rewriting the same history. `.history.json`, `.history.json.bak`, `.settings.json`, and `.history-archive.jsonl` are stored under the data directory.
- Engine updater uses PyPI's yt-dlp metadata, stages an updated wheel, keeps a pointer/state under `.engine`, validates the candidate, and activates it on engine restart. These are observed function identities and docstrings; the updater was not run.

## Workflow and queue

`app._start_download` (stored source line 6889, marshal offset 400067) is the common path for `/api/download`, shell hotkeys, and `id4://` actions. It normalizes input, validates URL/options, expands supported collections, detects duplicate in-flight requests, and queues concrete single-URL jobs.

`app._queue_job` (6813, 395469) pins the output directory at enqueue time, creates a job, records its settings, and adds its ID to a worker queue. Its shipped documentation explicitly avoids a separate thread per imported URL. `ConcurrencyGate` (1659) documents a FIFO semaphore with a limit that can change while callers wait. Module constants expose `ID4_CONCURRENCY` and default string `3`; the exact upper cap was not reconstructed.

Job fields recovered from `new_job` (2448): `id`, `url`, `format`, `codec`, `source`, `section`, `origin`, `status`, `percent`, `speed`, `eta`, `downloaded_bytes`, `total_bytes`, `title`, `thumbnail`, `uploader`, `filename`, `dir`, `error`, `error_detail`, `size_bytes`, `speed_bps`, `created_at`, and optional `batch_id`. Terminal state constants include `completed`, `error`, and `cancelled`. Jobs/history expose revision headers (`X-History-Rev`) for the shell's polling.

Bulk import accepts multiple links, text/CSV contents, bare domains, numbered/bulleted lines, and TikTok handles. Collections include YouTube playlists, TikTok accounts, and Spotify albums/playlists. The estimator expands inputs, deduplicates media keys, probes each item in a thread pool, and tracks pending/failed results. `probe_bulk_item` (5818) explicitly says it does not download. `format_ladder` (5872) stores per-resolution size estimates so UI changes can recalculate a batch without another network probe. Batch start supports skipping existing downloads, bounded concurrency, and cancellation. Sizes/times are estimates, not guaranteed output sizes.

## Formats, conversion, and trimming

`_job_options` (1483) validates these recorded options:

- `format`: `mp4`, `mp3`, or `txt`.
- `quality`: `best` or a numeric resolution string.
- `video_codec`: `h264`, `hevc`, or `original`.
- `audio_codec`: `mp3`, `m4a`, or `wav`.
- Boolean flags: `embed_thumbnail`, `embed_metadata`, `embed_subs`, `editor_friendly`, `use_cookies`, and `instrumental`.

The request body cannot choose `output_dir`; it must use the folder validated in Settings. FFmpeg metadata and thumbnail postprocessors are present. Original video selection prefers known source codecs and avoids conversion. HEVC uses `libx265` or `hevc_videotoolbox`, with 8-bit `yuv420p` Main profile and `hvc1` tagging; software/hardware fallback rules appear in `_hevc_encode_args` (3970). `editor_friendly` converts to ProRes 422 `.mov` using `prores_videotoolbox` profile `standard`, falling back to `prores_ks` profile `2`, `yuv422p10le`, and PCM16 audio (`_transcode_to_prores`, 4067).

`section` is `{start: seconds, end: seconds | null}`. Null end means to EOF; zero start with no end means the whole video. `_section_option` (1529, 95593) records validation for nonnegative times, at least one second, start before end, and the first 24 hours. `_start_download` rejects sections for collections and rejects combining a section with transcript output. `_check_section_live` and `_check_section_fits` guard live streams and out-of-duration starts.

`build_ydl_opts` (2987) supplies `download_ranges` and `force_keyframes_at_cuts`. `_clip_encode_args` (2918, 175981) records exact-frame video settings: `libx264`, `preset fast`, `crf 18`, `yuv420p`, AAC `192k`, `+faststart`. `_trim_media` (3639) is the fallback for pipelines that only fetch whole files; it cuts a completed file with FFmpeg. Its documentation distinguishes re-encoded precise video cuts from original-mode stream-copy cuts at keyframes. Finished audio is copied to avoid a second lossy pass.

`sections.preview_fields` (193) returns source storyboards, chapters, replay heatmap, live state, and URL timestamps. `sections._preview_cmd` (1214) makes playable previews with max 640×360, 30 fps, H.264 ultrafast CRF26, AAC96k and MP4 faststart. Frame/preview caches, cancellation IDs, and finite byte/time limits are present. `StreamProxy` translates FFmpeg HTTP Range requests into Google's `range=` query form. A shipped docstring reports a speed comparison; that performance claim was not independently measured.

## Transcripts

`run_transcript_download` (4466) documents captions first, speech recognition second. `_pick_sub_lang` (4152) prefers human English captions, then the video's own language, then other human tracks. Automatic captions prefer English, then the video's language. `_transcript_from_captions` (4548) selects `json3/vtt/srt/best`; parsing functions remove subtitle formatting and emit plain text.

When no usable captions exist, bundled `faster_whisper` performs speech recognition. `_get_whisper` (4384) records `WhisperModel`, CPU, `int8`, and a local download-root cache. Global settings record `ID4_WHISPER_MODEL` with default `base`. `_WHISPER_RATE` is 16000; `_transcribe` (4345) records VAD and progress reporting. `engine_server` sets Hugging Face cache/telemetry/progress environment values. Model downloads and transcription quality were not tested.

## Spotify and instrumental audio

**Spotify audio is not downloaded from Spotify.** `spotify`'s shipped documentation says public page/embed metadata supplies title, artist, album, year, cover, and collection entries. The app searches YouTube for the matching song and applies Spotify metadata/cover to the result. No Spotify API key is needed by this implementation. This was recovered statically; current live-page compatibility is unknown.

**Instrumental means finding an existing instrumental upload on YouTube, not separating vocals with an AI model.** `instrumental.queries` builds artist/title and title-only searches; `search` (293) runs both concurrently; `pick` (264) selects the highest scoring passing candidate. `score` (175) requires instrumental/karaoke/off-vocal wording, title/artist match, compatible duration, and rejects vocal-only tracks, covers, remakes, type beats, altered-speed/reverb/extended/live variants, and unrelated instrument versions. Official/artist channels and other signals influence ranking. When no candidate passes, it returns no result instead of silently downloading the vocal version. `instrumental_url` binds download to the upload shown in preview.

## TikTok and error behavior

`tiktok` documents a fallback used only after yt-dlp fails: fetch `/embed/v2/<id>`, parse `__FRONTITY_CONNECT_STATE__` / video metadata, and read the CDN source. An oEmbed request supplies auxiliary metadata. The module includes progress and cancellation hooks. Claimed upstream maintenance behavior and present-day availability were not independently tested.

Error helpers classify disk-full, disappeared/read-only folders, private/deleted/geoblocked media, login/bot checks, rate limits, unsupported links, network failure, no-video/no-audio, and no-speech conditions. `_unique_path` (3489) uses `clip (2).mp4` style conflict handling. History uses locked atomic JSON writes, repair/quarantine paths and backup handling. `_persist_history` (2670) explicitly keeps a finished job successful if history persistence fails, while retaining its in-memory history for the next save. UI history supports search, reveal/open/Quick Look, forget-without-delete, and moving files to Trash.

## Observed API inventory

Routes recovered from `app` module constants:

```text
/api/health                 /api/info
/api/download               /api/jobs
/api/jobs/<job_id>          /api/jobs/<job_id>/cancel
/api/file/<job_id>          /api/history
/api/history/forget         /api/history/<entry_id>
/api/history/<entry_id>/file /api/history/<entry_id>/open
/api/history/<entry_id>/quicklook
/api/history/<entry_id>/reveal
/api/thumb/<entry_id>       /api/settings
/api/settings/reveal        /api/logins
/api/update-ytdlp           /api/bulk/estimate
/api/bulk/estimate/<eid>    /api/bulk/start
/api/batches                /api/batches/<batch_id>/cancel
/api/frame                  /api/frame/warm
/api/frame/<request_id>     /api/section-preview
/api/section-preview/<request_id>
```

## Reconstruction boundary

Portable behaviors can be implemented within FramePort's existing Electron/yt-dlp/FFmpeg stack. Native SwiftUI layout, Apple keychain/browser consent, VideoToolbox, Quick Look, macOS notifications and window materials require platform adaptations. Runtime ordering, exact UI dimensions/animations, extractor reliability, transcript quality, all numerical policy limits and network timing remain unverified. The marketing page and static package cannot establish a pixel-perfect or behavior-complete reconstruction by themselves.
