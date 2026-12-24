use crate::{AppResult, State, str_arg, tools};
use regex::Regex;
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::LazyLock,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;

pub fn is_web_url(value: &str) -> bool {
    url::Url::parse(value).is_ok_and(|url| {
        matches!(url.scheme(), "http" | "https")
            && url.host().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && !value.chars().any(char::is_whitespace)
    })
}

pub fn preview(value: &Value) -> Value {
    let formats = value["requested_formats"]
        .as_array()
        .or_else(|| value["requested_downloads"].as_array());
    let duration = value["duration"].as_f64().unwrap_or(0.0);
    let format_size = |format: &Value| {
        format["filesize"]
            .as_f64()
            .or_else(|| format["filesize_approx"].as_f64())
            .or_else(|| {
                format["tbr"]
                    .as_f64()
                    .filter(|_| duration > 0.0)
                    .map(|rate| rate * 125.0 * duration)
            })
            .filter(|size| size.is_finite() && *size > 0.0)
    };
    let size = if let Some(formats) = formats {
        formats
            .iter()
            .map(format_size)
            .try_fold(0.0, |sum, size| size.map(|n| sum + n))
    } else {
        format_size(value)
    };
    let media_url = str_arg(value, "webpage_url");
    let thumbnail = str_arg(value, "thumbnail");
    let author = ["uploader", "channel", "artist"]
        .iter()
        .find_map(|key| value[*key].as_str())
        .unwrap_or("");
    let artist = ["artist", "creator", "uploader"]
        .iter()
        .find_map(|key| value[*key].as_str())
        .unwrap_or("");
    let heatmap = value["heatmap"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|point| {
            json!({
                "start":point["start_time"],"end":point["end_time"],"value":point["value"]
            })
        })
        .collect::<Vec<_>>();
    json!({
        "url": media_url, "title": value["title"], "thumbnail": if is_web_url(thumbnail) { thumbnail } else { "" },
        "author": author, "artist": artist.trim_end_matches(" - Topic"),
        "track": value["track"].as_str().or_else(|| value["title"].as_str()), "duration": duration,
        "size": size, "live": value["is_live"] == true || matches!(str_arg(value, "live_status"), "is_live" | "is_upcoming"), "heatmap": heatmap
    })
}

pub fn section(options: &Value) -> AppResult<Option<(f64, f64)>> {
    if options["section"].is_null() {
        return Ok(None);
    }
    let start = options["section"]["start"]
        .as_f64()
        .ok_or("Invalid section start")?;
    let end = options["section"]["end"]
        .as_f64()
        .ok_or("Invalid section end")?;
    if start < 0.0 || end <= start || !start.is_finite() || !end.is_finite() {
        return Err("Section end must be after its start".into());
    }
    if options["kind"] == "text" {
        return Err("Text transcripts use the whole media".into());
    }
    Ok(Some((start, end)))
}

pub fn safe_stem(path: &Path) -> &str {
    path.file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or("download")
}

fn is_windows_reserved_name(name: &str) -> bool {
    let base = name.split('.').next().unwrap_or(name).trim_end();
    matches!(
        base.to_ascii_uppercase().as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

pub fn sanitize_stem(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|ch| {
            if ch.is_control() || "<>:\"/\\|?*".contains(ch) {
                '_'
            } else {
                ch
            }
        })
        .collect();
    let trimmed = cleaned
        .trim()
        .trim_end_matches(['.', ' '])
        .chars()
        .take(150)
        .collect::<String>();
    let trimmed = trimmed.trim().trim_end_matches(['.', ' ']);
    if trimmed.is_empty() {
        "download".to_owned()
    } else if is_windows_reserved_name(trimmed) {
        format!("_{trimmed}")
    } else {
        trimmed.to_owned()
    }
}

fn parse_printed_path(line: &str) -> Option<PathBuf> {
    let raw = line.strip_prefix("[F]")?.trim();
    let text = serde_json::from_str::<String>(raw).ok()?;
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("NA") {
        return None;
    }
    Some(PathBuf::from(trimmed))
}

fn resolve_in_temp(candidate: &Path, temp_dir: &Path) -> Option<PathBuf> {
    let resolved = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        temp_dir.join(candidate)
    };
    if !resolved.is_file() {
        return None;
    }
    if let (Ok(canon_file), Ok(canon_temp)) = (fs::canonicalize(&resolved), fs::canonicalize(temp_dir)) {
        if canon_file.starts_with(&canon_temp) {
            return Some(canon_file);
        }
        return None;
    }
    if resolved.starts_with(temp_dir) {
        Some(resolved)
    } else {
        None
    }
}

fn is_ignored_fallback_file(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return true;
    };
    let lower = name.to_ascii_lowercase();
    if lower.starts_with("encoded-")
        || lower.starts_with("tagged-")
        || lower.starts_with("cover-")
        || lower.starts_with("spotify-cover-")
        || lower.ends_with(".info.json")
    {
        return true;
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    matches!(
        ext.as_str(),
        "part"
            | "ytdl"
            | "temp"
            | "tmp"
            | "vtt"
            | "srt"
            | "ass"
            | "lrc"
            | "webp"
            | "jpg"
            | "jpeg"
            | "png"
            | "json"
            | "description"
            | "xml"
            | "txt"
    )
}

fn scan_temp_media(temp_dir: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let Ok(entries) = fs::read_dir(temp_dir) else {
        return found;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file()
            && !is_ignored_fallback_file(&path)
            && fs::metadata(&path).is_ok_and(|meta| meta.len() > 0)
            && let Some(canon) = resolve_in_temp(&path, temp_dir)
        {
            found.push(canon);
        }
    }
    found.sort();
    found
}

fn publish_file(source: &Path, folder: &Path, stem: &str, extension: &str) -> AppResult<PathBuf> {
    use std::fs::OpenOptions;
    let stem = sanitize_stem(stem);
    let extension = extension.trim_start_matches('.');
    for index in 1..=10_000 {
        let name = if index == 1 {
            stem.clone()
        } else {
            format!("{stem} {index}")
        };
        let target = folder.join(if extension.is_empty() {
            name
        } else {
            format!("{name}.{extension}")
        });
        match fs::hard_link(source, &target) {
            Ok(()) => return Ok(target),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(_) => {}
        }
        let mut input = fs::File::open(source).map_err(|e| e.to_string())?;
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(mut output) => {
                if let Err(error) = io::copy(&mut input, &mut output).and_then(|_| output.flush()) {
                    drop(output);
                    let _ = fs::remove_file(&target);
                    return Err(error.to_string());
                }
                return Ok(target);
            }
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string()),
        }
    }
    Err("No unused output name".into())
}

pub fn add_history(
    state: &State,
    file: &Path,
    url: &str,
    kind: &str,
    output: &str,
    artwork: Option<&Path>,
) -> AppResult<()> {
    state.edit_history(|rows| {
        rows.insert(
            0,
            json!({
                "id":uuid::Uuid::new_v4().to_string(), "date":chrono::Utc::now().to_rfc3339(),
                "url":url, "kind":kind, "output":output, "file":file, "title":safe_stem(file),
                "size":fs::metadata(file).map(|m| m.len()).unwrap_or(0), "artwork":artwork
            }),
        );
    })
}

pub struct Job {
    pub id: String,
    pub url: String,
    pub index: usize,
    pub total: usize,
    pub stop: CancellationToken,
}

impl Job {
    pub fn progress(
        &self,
        app: &AppHandle,
        label: &str,
        pct: f64,
        name: &str,
        speed: &str,
        eta: &str,
    ) {
        self.emit_progress(
            app,
            json!({"label":label,"pct":pct,"name":name,"speed":speed,"eta":eta}),
        );
    }

    fn emit_progress(&self, app: &AppHandle, mut payload: Value) {
        let item = if self.total > 1 {
            format!("{}/{}", self.index + 1, self.total)
        } else {
            String::new()
        };
        payload["jobId"] = json!(self.id);
        payload["url"] = json!(self.url);
        payload["item"] = json!(item);
        let _ = app.emit_to("main", "progress", payload);
    }
}

#[derive(Default)]
pub struct Outcome {
    pub files: Vec<PathBuf>,
    pub error: String,
    pub degraded: bool,
    pub cancelled: bool,
}

pub async fn download(
    app: &AppHandle,
    state: &State,
    job: &Job,
    args: &Value,
    folder: &Path,
) -> AppResult<Outcome> {
    let kind = str_arg(args, "kind");
    let trim = section(args)?;
    let english = args["language"] == "en";
    let playlist = args["playlist"].as_bool().unwrap_or(false);
    job.emit_progress(
        app,
        json!({
            "phase":"connecting",
            "label": if english { "Reading link and connecting…" } else { "กำลังอ่านลิงก์และเชื่อมต่อ…" }
        }),
    );
    let temp = tempfile::Builder::new()
        .prefix(".frameport-")
        .tempdir_in(folder)
        .map_err(|e| e.to_string())?;
    let private = tempfile::tempdir().map_err(|e| e.to_string())?;
    let cookies = state.snapshot_cookies(private.path())?;
    let source = crate::search::resolve(app, state, &job.url, args, &job.stop).await?;
    let media_url = source
        .as_ref()
        .map(|track| track.youtube.as_str())
        .unwrap_or(&job.url);
    let media_url = single_video_url(media_url, playlist);
    if kind == "text" {
        return transcript(
            app,
            state,
            job,
            &media_url,
            args,
            temp.path(),
            folder,
            cookies.as_deref(),
        )
        .await;
    }
    let output = str_arg(args, "output");
    let quality = str_arg(args, "quality");
    let mut paths = Vec::new();
    let mut error = String::new();
    let mut first_error = String::new();
    let mut last_warning = String::new();
    let mut last_ok = false;
    let youtube = crate::is_youtube(&media_url);
    let mut attempt = YouTubeAttempt::Default;
    let output_template = tools::ytdlp_output_template(temp.path(), "%(title).150B [%(id)s].%(ext)s");
    loop {
        let mut cmd = tools::ytdlp(&state.root)?;
        cmd.args(["--no-simulate", "--no-mtime", "--newline", "--progress", "--socket-timeout", "15", "--extractor-retries", "1",
            "--retries", if attempt == YouTubeAttempt::Default { "3" } else { "1" }, "--concurrent-fragments", "4",
            "--progress-template", "download:[P]%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(info.title)s",
            "--progress-template", "postprocess:[PP]%(progress.status)s|%(progress.postprocessor)s|%(info.title)s",
            "--print", "after_move:[F]%(filepath)j", "-o"])
            .arg(&output_template)
            .arg(if playlist { "--yes-playlist" } else { "--no-playlist" });
        if let Some((start, end)) = trim {
            cmd.args([
                "--download-sections",
                &format!("*{start}-{end}"),
                "--force-keyframes-at-cuts",
            ]);
        }
        if kind == "audio" {
            if !matches!(quality, "mp3" | "wav" | "flac" | "m4a") {
                return Err("Invalid audio format".into());
            }
            cmd.args([
                "-f",
                "ba/b",
                "-x",
                "--audio-format",
                quality,
                "--audio-quality",
                "0",
            ]);
        } else {
            cmd.args([
                "-f",
                "bv*+ba/b/bv*",
                "-S",
                &format!("{},fps,hdr:sdr,br", tools::resolution(quality)),
            ]);
            if output != "original" {
                cmd.args(["--merge-output-format", "mp4", "--remux-video", "mp4"]);
            }
        }
        if args["embedMetadata"] != false {
            cmd.arg("--embed-metadata");
        }
        if args["embedThumbnail"] == true && quality != "wav" && source.is_none() {
            cmd.arg("--embed-thumbnail");
        }
        if kind == "video" && args["embedSubtitles"] == true {
            cmd.args(["--write-subs", "--embed-subs", "--sub-langs", "en.*,th"]);
        }
        if let Some(path) = &cookies {
            cmd.arg("--cookies").arg(path);
        }
        if let Some(clients) = attempt.clients() {
            cmd.args(["--extractor-args", clients]);
        }
        cmd.arg("--").arg(media_url.as_ref());
        let mut last = Instant::now() - Duration::from_secs(1);
        let mut last_stderr = String::new();
        let ok = tools::stream_split(&mut cmd, &job.stop, |stream_kind, raw_line| {
            let clean = tools::strip_ansi(raw_line);
            let line = clean.trim();
            if line.is_empty() {
                return;
            }
            if let Some(file) = parse_printed_path(line) {
                paths.push(file);
            } else if let Some(progress) = line.strip_prefix("[P]") {
                let mut parts = progress.splitn(7, '|').map(str::trim);
                let pct = parts
                    .next()
                    .unwrap_or("")
                    .trim_end_matches('%')
                    .parse::<f64>()
                    .unwrap_or(0.0);
                if pct < 100.0 && last.elapsed() < Duration::from_millis(125) {
                    return;
                }
                last = Instant::now();
                let speed = parts.next().unwrap_or("");
                let eta = parts.next().unwrap_or("");
                let downloaded = parts.next().and_then(|part| part.parse::<u64>().ok());
                let exact = parts.next().and_then(|part| part.parse::<u64>().ok()).filter(|n| *n > 0);
                let estimate = parts.next().and_then(|part| part.parse::<u64>().ok()).filter(|n| *n > 0);
                job.emit_progress(app, json!({
                    "label": if english { "Downloading" } else { "กำลังดาวน์โหลด" }, "phase":"transfer",
                    "pct":pct,"name":parts.next().unwrap_or(""),"speed":speed,"eta":eta,
                    "downloadedBytes":downloaded,"totalBytes":exact.or(estimate),
                    "totalEstimated":exact.is_none() && estimate.is_some()
                }));
            } else if let Some(progress) = line.strip_prefix("[PP]") {
                let mut parts = progress.splitn(3, '|');
                if parts.next() == Some("started")
                    && parts.next().is_some_and(|step| step.ends_with("ExtractAudio"))
                {
                    let format = quality.to_ascii_uppercase();
                    let label = if english { format!("Converting audio to {format}…") }
                        else { format!("กำลังแปลงเสียงเป็น {format}…") };
                    job.progress(app, &label, 100.0, parts.next().unwrap_or(""), "", "");
                }
            } else {
                let _ = app.emit_to("main", "log", raw_line);
                if let Some(message) = line.strip_prefix("ERROR:") {
                    error = message.trim().to_owned();
                } else if let Some(message) = line.strip_prefix("WARNING:") {
                    last_warning = message.trim().to_owned();
                } else if stream_kind == tools::StreamKind::Stderr {
                    if let Some((_, rest)) = line.split_once(": error:") {
                        error = rest.trim().to_owned();
                    } else {
                        last_stderr = line.to_owned();
                    }
                }
            }
        })
        .await;
        if job.stop.is_cancelled() {
            break;
        }
        let succeeded = ok?;
        last_ok = succeeded;
        if !succeeded && error.is_empty() {
            if !last_stderr.is_empty() {
                error = last_stderr;
            } else if !last_warning.is_empty() {
                error = last_warning.clone();
            }
        }
        let has_real_file = paths
            .iter()
            .any(|candidate| resolve_in_temp(candidate, temp.path()).is_some());
        if succeeded || has_real_file || !youtube {
            break;
        }
        let Some(next) = attempt.after_error(&error, cookies.is_some()) else {
            break;
        };
        if first_error.is_empty() && !error.is_empty() {
            first_error = error.clone();
        }
        attempt = next;
        job.emit_progress(
            app,
            json!({
                "phase":"connecting",
                "label":if english { "Reconnecting to YouTube…" } else { "กำลังเชื่อมต่อ YouTube ใหม่…" }
            }),
        );
        paths.clear();
        error.clear();
    }
    if !last_ok && !first_error.is_empty() {
        if error.is_empty() {
            error = first_error;
        } else if error != first_error {
            error = format!("{first_error}\n{error}");
        }
    }
    let mut outcome = Outcome {
        error,
        ..Default::default()
    };
    let mut seen = HashSet::new();
    let mut validated = Vec::new();
    for candidate in paths {
        if let Some(file) = resolve_in_temp(&candidate, temp.path())
            && seen.insert(file.clone())
        {
            validated.push(file);
        }
    }
    if validated.is_empty() && last_ok && !job.stop.is_cancelled() {
        for file in scan_temp_media(temp.path()) {
            if seen.insert(file.clone()) {
                validated.push(file);
            }
        }
    }
    for source_file in validated {
        if job.stop.is_cancelled() {
            break;
        }
        let downloaded = source_file.clone();
        let mut file = source_file;
        let mut out_kind = if kind == "audio" { quality } else { "original" };
        let mut attached = None;
        if !job.stop.is_cancelled()
            && kind == "video"
            && matches!(output, "h264" | "hevc" | "prores")
        {
            let extension = if output == "prores" { "mov" } else { "mp4" };
            let converted =
                temp.path()
                    .join(format!("encoded-{}.{}", outcome.files.len(), extension));
            if convert(app, state, job, args, &file, &converted).await? {
                out_kind = output;
                if output == "prores" {
                    let cover = temp
                        .path()
                        .join(format!("cover-{}.jpg", outcome.files.len()));
                    let ok = tools::stream(
                        tools::ffmpeg(&state.root, "ffmpeg")
                            .args(["-nostdin", "-v", "error", "-y", "-i"])
                            .arg(&file)
                            .args([
                                "-map",
                                "0:v:disp:attached_pic",
                                "-frames:v",
                                "1",
                                "-update",
                                "1",
                            ])
                            .arg(&cover),
                        &job.stop,
                        |_| {},
                    )
                    .await
                    .unwrap_or(false);
                    if ok && cover.is_file() && fs::metadata(&cover).is_ok_and(|m| m.len() > 0) {
                        attached = Some(cover);
                    }
                }
                file = converted;
            } else if !job.stop.is_cancelled() {
                outcome.degraded = true;
                outcome.error = if english {
                    "Video conversion failed. The downloaded source was kept."
                } else {
                    "แปลงวิดีโอไม่สำเร็จ เก็บไฟล์ต้นฉบับไว้แล้ว"
                }
                .into();
            }
        }
        if job.stop.is_cancelled() {
            break;
        }
        let mut stem = safe_stem(&downloaded).to_owned();
        if let Some(index) = stem.rfind(" [")
            && stem.ends_with(']')
        {
            stem.truncate(index);
        }
        if let Some(track) = &source {
            stem = sanitize_stem(&format!("{} - {}", track.artist, track.title));
            let want_meta = args["embedMetadata"] != false;
            let want_art = args["embedThumbnail"] == true
                && quality != "wav"
                && is_spotify_artwork_url(&track.thumbnail);
            let mut art_file = None;
            if want_art && !job.stop.is_cancelled() {
                let candidate = temp
                    .path()
                    .join(format!("spotify-cover-{}.jpg", outcome.files.len()));
                if fetch_spotify_artwork(&track.thumbnail, &candidate, &job.stop)
                    .await
                    .is_ok()
                {
                    art_file = Some(candidate);
                }
            }
            if (want_meta || art_file.is_some()) && !job.stop.is_cancelled() {
                let tag_ext = file
                    .extension()
                    .and_then(|v| v.to_str())
                    .filter(|v| !v.is_empty())
                    .unwrap_or(quality);
                let tagged = temp
                    .path()
                    .join(format!("tagged-{}.{}", outcome.files.len(), tag_ext));
                let mut cmd = tools::ffmpeg(&state.root, "ffmpeg");
                cmd.args(["-nostdin", "-v", "error", "-y", "-i"]).arg(&file);
                if let Some(art) = &art_file {
                    cmd.arg("-i").arg(art);
                    cmd.args(["-map", "0:a:0", "-map", "1:v:0", "-c", "copy", "-disposition:v:0", "attached_pic"]);
                } else {
                    cmd.args(["-map", "0", "-c", "copy"]);
                }
                if want_meta {
                    cmd.args([
                        "-metadata",
                        &format!("title={}", track.title),
                        "-metadata",
                        &format!("artist={}", track.artist),
                    ]);
                    if tag_ext.eq_ignore_ascii_case("mp3") {
                        cmd.args(["-id3v2_version", "3"]);
                    }
                } else {
                    cmd.args(["-map_metadata", "-1"]);
                }
                cmd.arg(&tagged);
                let ok = tools::stream(&mut cmd, &job.stop, |_| {})
                    .await
                    .unwrap_or(false);
                if ok && tagged.is_file() && fs::metadata(&tagged).is_ok_and(|m| m.len() > 0) {
                    file = tagged;
                }
            }
        }
        if job.stop.is_cancelled() {
            break;
        }
        let ext = file
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("");
        let destination = publish_file(&file, folder, &stem, ext)?;
        let cover_path = attached.and_then(|cover| {
            publish_file(
                &cover,
                folder,
                &format!("{}.cover", safe_stem(&destination)),
                "jpg",
            )
            .map_err(|err| {
                let _ = app.emit_to("main", "log", err);
            })
            .ok()
        });
        if let Err(err) = add_history(
            state,
            &destination,
            &job.url,
            kind,
            out_kind,
            cover_path.as_deref(),
        ) {
            let _ = app.emit_to("main", "log", format!("History: {err}"));
        }
        let _ = app.emit_to("main", "history-changed", ());
        outcome.files.push(destination);
    }
    outcome.cancelled = job.stop.is_cancelled();
    if outcome.error.is_empty() && outcome.files.is_empty() && !outcome.cancelled {
        outcome.error = if !last_warning.is_empty() {
            last_warning
        } else if english {
            "No downloaded file was produced".into()
        } else {
            "ไม่มีไฟล์ที่ดาวน์โหลดสำเร็จ".into()
        };
    }
    Ok(outcome)
}

fn is_spotify_artwork_url(value: &str) -> bool {
    url::Url::parse(value).is_ok_and(|url| {
        url.scheme() == "https"
            && url
                .host_str()
                .is_some_and(|host| host.ends_with(".scdn.co"))
    })
}

async fn fetch_spotify_artwork(url: &str, dest: &Path, stop: &CancellationToken) -> AppResult<()> {
    let fetch = async {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| e.to_string())?;
        let mut response = client
            .get(url)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .error_for_status()
            .map_err(|e| e.to_string())?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
            bytes.extend_from_slice(&chunk);
            if bytes.len() > 8 * 1024 * 1024 {
                return Err("Spotify artwork is too large".into());
            }
        }
        if bytes.is_empty() {
            return Err("Empty Spotify artwork".into());
        }
        fs::write(dest, bytes).map_err(|e| e.to_string())
    };
    tokio::select! {
        _ = stop.cancelled() => Err("Cancelled".into()),
        res = fetch => res,
    }
}

pub(crate) fn single_video_url(input: &str, playlist: bool) -> std::borrow::Cow<'_, str> {
    use std::borrow::Cow;
    if playlist || !crate::is_youtube(input) {
        return Cow::Borrowed(input);
    }
    let Ok(mut url) = url::Url::parse(input) else {
        return Cow::Borrowed(input);
    };
    let path = url.path();
    let pairs: Vec<_> = url.query_pairs().into_owned().collect();
    let video = (path == "/watch"
        && pairs
            .iter()
            .any(|(key, value)| key == "v" && !value.is_empty()))
        || (url.host_str() == Some("youtu.be") && path.len() > 1)
        || path.starts_with("/shorts/")
        || path.starts_with("/live/");
    let is_context = |key: &str| matches!(key, "list" | "index" | "start_radio");
    if !video || !pairs.iter().any(|(key, _)| is_context(key)) {
        return Cow::Borrowed(input);
    }
    url.set_query(None);
    url.query_pairs_mut()
        .extend_pairs(pairs.into_iter().filter(|(key, _)| !is_context(key)));
    if url.query() == Some("") {
        url.set_query(None);
    }
    Cow::Owned(url.into())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum YouTubeAttempt {
    Default,
    RefreshMediaUrl,
    ReloadPlayer,
}

impl YouTubeAttempt {
    fn clients(self) -> Option<&'static str> {
        match self {
            Self::Default => None,
            Self::RefreshMediaUrl => Some("youtube:player_client=tv,web_safari"),
            Self::ReloadPlayer => Some("youtube:player_client=web_embedded"),
        }
    }

    fn after_error(self, error: &str, signed_in: bool) -> Option<Self> {
        let error = error.to_ascii_lowercase();
        if self != Self::ReloadPlayer
            && error.contains("[youtube]")
            && error.contains("the page needs to be reloaded")
        {
            return Some(Self::ReloadPlayer);
        }
        if self == Self::Default
            && (error.contains("http error 403")
                || error.contains("timed out")
                || error.contains("timeout")
                || error.contains("etimedout")
                || (!signed_in && error.contains("sign in to confirm")))
        {
            return Some(Self::RefreshMediaUrl);
        }
        None
    }
}

async fn convert(
    app: &AppHandle,
    state: &State,
    job: &Job,
    options: &Value,
    source: &Path,
    target: &Path,
) -> AppResult<bool> {
    let output = str_arg(options, "output");
    let encoder = str_arg(options, "encoder");
    let hevc = output == "hevc";
    let cpu = if hevc { "libx265" } else { "libx264" };
    let prefix = if hevc { "hevc" } else { "h264" };
    let candidates = if output == "prores" {
        vec!["prores_ks".into()]
    } else {
        let hardware = |id: &str| format!("{prefix}_{id}");
        let mut codecs = match encoder {
            "nvenc" | "qsv" | "amf" => vec![hardware(encoder)],
            "vt" => vec![hardware("videotoolbox")],
            "cpu" => vec![],
            _ if cfg!(target_os = "macos") => vec![hardware("videotoolbox")],
            _ if cfg!(windows) => vec![hardware("nvenc"), hardware("qsv"), hardware("amf")],
            _ => vec![],
        };
        codecs.push(cpu.to_owned());
        codecs
    };
    job.progress(
        app,
        if options["language"] == "en" {
            "Converting video"
        } else {
            "กำลังแปลงวิดีโอ"
        },
        0.0,
        safe_stem(source),
        "",
        "",
    );
    for codec in candidates {
        let _ = fs::remove_file(target);
        let mut cmd = tools::ffmpeg(&state.root, "ffmpeg");
        cmd.args(["-nostdin", "-hide_banner", "-v", "error", "-y", "-i"])
            .arg(source)
            .args([
                "-map",
                "0:V:0",
                "-map",
                "0:a?",
                "-map",
                "0:s?",
                "-map_metadata",
                "0",
                "-filter:v:0",
                "pad=ceil(iw/2)*2:ceil(ih/2)*2",
                "-c:v:0",
                &codec,
                "-c:s",
                "mov_text",
            ]);
        if output == "prores" {
            cmd.args([
                "-pix_fmt:v:0",
                "yuv422p10le",
                "-profile:v:0",
                "2",
                "-c:a",
                "pcm_s16le",
            ]);
        } else {
            let pix_fmt = if codec.ends_with("_qsv") {
                "nv12"
            } else {
                "yuv420p"
            };
            cmd.args([
                "-map",
                "0:v:disp:attached_pic?",
                "-c:v:1",
                "copy",
                "-pix_fmt:v:0",
                pix_fmt,
                "-c:a",
                "aac",
                "-b:a",
                "256k",
                "-movflags",
                "+faststart",
            ]);
            if codec == cpu {
                cmd.args(["-preset", "fast", "-crf", if hevc { "18" } else { "16" }]);
            } else if codec.ends_with("_nvenc") {
                cmd.args([
                    "-preset",
                    "p2",
                    "-rc",
                    "vbr",
                    "-cq",
                    if hevc { "16" } else { "14" },
                    "-b:v",
                    "0",
                ]);
            } else if codec.ends_with("_qsv") {
                cmd.args([
                    "-preset",
                    "veryfast",
                    "-global_quality",
                    if hevc { "16" } else { "14" },
                ]);
            } else if codec.ends_with("_amf") {
                let (qp_i, qp_p) = if hevc { ("16", "18") } else { ("14", "16") };
                cmd.args([
                    "-quality", "balanced", "-rc", "cqp", "-qp_i", qp_i, "-qp_p", qp_p,
                ]);
                if !hevc {
                    cmd.args(["-qp_b", "18"]);
                }
            } else if codec.ends_with("_videotoolbox") {
                cmd.args(["-q:v", if hevc { "70" } else { "75" }]);
            }
            if hevc {
                cmd.args(["-tag:v:0", "hvc1"]);
            }
        }
        cmd.arg(target);
        match tools::stream(&mut cmd, &job.stop, |line| {
            let _ = app.emit_to("main", "log", line);
        })
        .await
        {
            Ok(true) if target.is_file() && fs::metadata(target).is_ok_and(|m| m.len() > 0) => {
                return Ok(true);
            }
            _ if job.stop.is_cancelled() => {
                let _ = fs::remove_file(target);
                return Ok(false);
            }
            _ => {
                let _ = fs::remove_file(target);
            }
        }
    }
    Ok(false)
}

fn vtt_text(value: &str) -> String {
    use html_escape::decode_html_entities;
    static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new("<[^>]+>").unwrap());
    let text = value.replace('\r', "");
    let mut output = Vec::new();
    for block in text.split("\n\n") {
        let mut lines = block.lines();
        if lines.by_ref().find(|line| line.contains(" --> ")).is_none() {
            continue;
        }
        let line = lines.collect::<Vec<_>>().join(" ");
        let text = decode_html_entities(&TAG.replace_all(&line, ""))
            .trim()
            .to_owned();
        if !text.is_empty() && output.last() != Some(&text) {
            output.push(text);
        }
    }
    if output.is_empty() {
        String::new()
    } else {
        output.join("\n") + "\n"
    }
}

#[allow(clippy::too_many_arguments)]
async fn transcript(
    app: &AppHandle,
    state: &State,
    job: &Job,
    media_url: &str,
    args: &Value,
    temp: &Path,
    folder: &Path,
    cookies: Option<&Path>,
) -> AppResult<Outcome> {
    let language = match str_arg(args, "subtitleLanguage") {
        "en" | "th" | "ja" | "ko" | "zh-Hans" => str_arg(args, "subtitleLanguage"),
        _ => "auto",
    };
    let sub_langs = if language == "auto" {
        "th,en.*,ja,ko,zh-Hans".to_owned()
    } else {
        format!("{language},{language}.*")
    };
    let mut cmd = tools::ytdlp(&state.root)?;
    cmd.args([
        "--skip-download",
        "--no-playlist",
        "--write-subs",
        "--write-auto-subs",
        "--sub-format",
        "vtt/best",
        "--convert-subs",
        "vtt",
        "--sub-langs",
        &sub_langs,
        "-o",
    ])
    .arg(tools::ytdlp_output_template(temp, "%(title).150B.%(ext)s"));
    if let Some(path) = cookies {
        cmd.arg("--cookies").arg(path);
    }
    cmd.args(["--", media_url]);
    job.progress(
        app,
        if args["language"] == "en" {
            "Reading captions"
        } else {
            "กำลังอ่านคำบรรยาย"
        },
        0.0,
        "",
        "",
        "",
    );
    let _ = tools::stream(&mut cmd, &job.stop, |line| {
        let _ = app.emit_to("main", "log", line);
    })
    .await?;
    if job.stop.is_cancelled() {
        return Ok(Outcome {
            cancelled: true,
            ..Default::default()
        });
    }
    let mut captions: Vec<_> = fs::read_dir(temp)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|entry| entry.path())
        .filter(|file| {
            file.extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| ext.eq_ignore_ascii_case("vtt"))
        })
        .collect();
    captions.sort_by_key(|path| {
        let stem = safe_stem(path);
        let locale = stem
            .rsplit_once('.')
            .map(|(_, locale)| locale)
            .unwrap_or("");
        let priority = ["th", "en", "ja", "ko", "zh-Hans"]
            .iter()
            .position(|key| locale.starts_with(key))
            .unwrap_or(5);
        (priority, path.clone())
    });
    let mut text = String::new();
    let mut title = String::new();
    for file in captions {
        text = vtt_text(&fs::read_to_string(&file).map_err(|e| e.to_string())?);
        if !text.is_empty() {
            let stem = safe_stem(&file);
            title = stem
                .rsplit_once('.')
                .map(|(name, _)| name)
                .unwrap_or(stem)
                .to_owned();
            break;
        }
    }
    if text.is_empty() {
        (title, text) =
            crate::speech::transcribe(app, state, job, media_url, args, temp, language, cookies)
                .await?;
    }
    if job.stop.is_cancelled() {
        return Ok(Outcome {
            cancelled: true,
            ..Default::default()
        });
    }
    let draft = temp.join("transcript.txt");
    fs::write(&draft, text).map_err(|e| e.to_string())?;
    let destination = publish_file(&draft, folder, &title, "txt")?;
    if let Err(err) = add_history(state, &destination, &job.url, "text", "txt", None) {
        let _ = app.emit_to("main", "log", format!("History: {err}"));
    }
    let _ = app.emit_to("main", "history-changed", ());
    Ok(Outcome {
        files: vec![destination],
        ..Default::default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retains_only_the_selected_youtube_video() {
        let mix = "https://youtu.be/example1234?list=RDexample1234&t=30";
        assert_eq!(
            single_video_url(mix, false),
            "https://youtu.be/example1234?t=30"
        );
        assert_eq!(single_video_url(mix, true), mix);
        let playlist = "https://www.youtube.com/playlist?list=PL123";
        assert_eq!(single_video_url(playlist, false), playlist);
    }
    #[test]
    fn ranges_and_captions() {
        assert_eq!(
            section(&json!({"section":{"start":1.2,"end":2.4}})).unwrap(),
            Some((1.2, 2.4))
        );
        assert!(section(&json!({"section":{"start":3,"end":2}})).is_err());
        assert_eq!(
            vtt_text("WEBVTT\n\n00:01.000 --> 00:02.000\nHello &amp; <b>world</b>\n"),
            "Hello & world\n"
        );
    }
    #[test]
    fn publishes_without_overwriting() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("input.mp3");
        fs::write(&source, "clip").unwrap();
        let first = publish_file(&source, temp.path(), "Song", "mp3").unwrap();
        let second = publish_file(&source, temp.path(), "Song", "mp3").unwrap();
        assert_eq!(first.file_name().unwrap(), "Song.mp3");
        assert_eq!(second.file_name().unwrap(), "Song 2.mp3");
    }
    #[test]
    fn sanitizes_windows_stems() {
        assert_eq!(sanitize_stem("   ...  "), "download");
        assert_eq!(sanitize_stem("CON"), "_CON");
        assert_eq!(sanitize_stem("nul.extra"), "_nul.extra");
        assert_eq!(sanitize_stem("Song: Title? ... "), "Song_ Title_");
        assert_eq!(sanitize_stem("เพลงไทย [2026]"), "เพลงไทย [2026]");
    }
    #[test]
    fn parses_printed_paths_and_rejects_na() {
        assert!(parse_printed_path("[F]\"NA\"").is_none());
        assert!(parse_printed_path("[F]\"\"").is_none());
        assert!(parse_printed_path("[F]null").is_none());
        assert_eq!(
            parse_printed_path(r#"[F]"C:\\Users\\Test\\เพลง.mp4""#),
            Some(PathBuf::from(r"C:\Users\Test\เพลง.mp4"))
        );
    }
    #[test]
    fn resolves_and_scans_temp_media_safely() {
        let outer = tempfile::tempdir().unwrap();
        let temp = outer.path().join(".frameport-job");
        fs::create_dir(&temp).unwrap();
        let media = temp.join("Clip [abc].mp4");
        let part = temp.join("Clip [abc].mp4.part");
        let thumb = temp.join("Clip [abc].webp");
        let empty = temp.join("empty.mp4");
        let outside = outer.path().join("outside.mp4");
        fs::write(&media, b"video-data").unwrap();
        fs::write(&part, b"partial").unwrap();
        fs::write(&thumb, b"image").unwrap();
        fs::write(&empty, b"").unwrap();
        fs::write(&outside, b"escape").unwrap();

        assert!(resolve_in_temp(&media, &temp).is_some());
        assert!(resolve_in_temp(Path::new("Clip [abc].mp4"), &temp).is_some());
        assert!(resolve_in_temp(&outside, &temp).is_none());
        assert!(resolve_in_temp(Path::new("../outside.mp4"), &temp).is_none());

        let scanned = scan_temp_media(&temp);
        assert_eq!(scanned.len(), 1);
        assert_eq!(scanned[0].file_name().unwrap(), "Clip [abc].mp4");
    }
    #[test]
    fn youtube_retry_transitions() {
        assert_eq!(
            YouTubeAttempt::Default.after_error("[youtube] id: The page needs to be reloaded.", false),
            Some(YouTubeAttempt::ReloadPlayer)
        );
        assert_eq!(
            YouTubeAttempt::Default.after_error("HTTP Error 403: Forbidden", false),
            Some(YouTubeAttempt::RefreshMediaUrl)
        );
        assert_eq!(
            YouTubeAttempt::Default.after_error("Sign in to confirm you're not a bot", false),
            Some(YouTubeAttempt::RefreshMediaUrl)
        );
        assert_eq!(
            YouTubeAttempt::Default.after_error("Sign in to confirm you're not a bot", true),
            None
        );
        assert_eq!(
            YouTubeAttempt::RefreshMediaUrl.after_error("[youtube] id: The page needs to be reloaded.", false),
            Some(YouTubeAttempt::ReloadPlayer)
        );
        assert_eq!(
            YouTubeAttempt::ReloadPlayer.after_error("[youtube] id: The page needs to be reloaded.", false),
            None
        );
    }
}
