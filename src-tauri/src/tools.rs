use crate::{AppResult, str_arg};
use serde_json::{Value, json};
use std::{
    ffi::OsStr,
    io,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tauri::{AppHandle, Emitter};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::{Child, Command},
};
use tokio_util::sync::CancellationToken;

pub fn executable(name: &str) -> String {
    format!("{name}{}", std::env::consts::EXE_SUFFIX)
}

pub fn local(root: &Path, name: &str) -> PathBuf {
    root.join("bin").join(executable(name))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StreamKind {
    Stdout,
    Stderr,
}

pub fn command(bin: impl AsRef<OsStr>) -> Command {
    let mut cmd = Command::new(bin);
    cmd.stdin(Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd
}

pub fn ytdlp_output_template(dir: &Path, filename_template: &str) -> String {
    let escaped = dir.to_string_lossy().replace('%', "%%");
    let sep = std::path::MAIN_SEPARATOR;
    if escaped.ends_with(['\\', '/']) {
        format!("{escaped}{filename_template}")
    } else {
        format!("{escaped}{sep}{filename_template}")
    }
}

pub fn strip_ansi(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut chars = value.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' && chars.peek() == Some(&'[') {
            chars.next();
            for next in chars.by_ref() {
                if ('@'..='~').contains(&next) {
                    break;
                }
            }
        } else {
            out.push(ch);
        }
    }
    out
}

async fn terminate(child: &mut Child) {
    #[cfg(windows)]
    if let Some(id) = child.id() {
        let _ = command("taskkill")
            .args(["/PID", &id.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .await;
    }
    let _ = child.kill().await;
}

pub async fn capture(cmd: &mut Command, stop: &CancellationToken) -> AppResult<String> {
    let mut child = cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let stdout = child.stdout.take().ok_or("Missing process output")?;
    let stderr = child.stderr.take().ok_or("Missing process errors")?;
    use tokio::io::AsyncReadExt;
    let read = async {
        let mut out = Vec::new();
        let mut err = Vec::new();
        let mut stdout = stdout.take(16 * 1024 * 1024 + 1);
        let mut stderr = stderr.take(1024 * 1024 + 1);
        let (status, o, e) = tokio::join!(
            child.wait(),
            stdout.read_to_end(&mut out),
            stderr.read_to_end(&mut err)
        );
        o?;
        e?;
        Ok::<_, io::Error>((status?, out, err))
    };
    let (status, out, err) = tokio::select! {
        biased;
        _ = stop.cancelled() => { terminate(&mut child).await; return Err("Cancelled".into()); }
        result = tokio::time::timeout(Duration::from_secs(90), read) => match result {
            Ok(result) => result.map_err(|e| e.to_string())?,
            Err(_) => { terminate(&mut child).await; return Err("Process timed out".into()); }
        },
    };
    if out.len() > 16 * 1024 * 1024 || err.len() > 1024 * 1024 {
        return Err("Process output is too large".into());
    }
    if !status.success() {
        let message = String::from_utf8_lossy(&err);
        return Err(if message.trim().is_empty() {
            status.to_string()
        } else {
            message.trim().to_owned()
        });
    }
    Ok(String::from_utf8_lossy(&out).into_owned())
}

fn emit_decoded_lines(
    buf: &[u8],
    kind: StreamKind,
    on_line: &mut impl FnMut(StreamKind, &str),
) {
    let text = String::from_utf8_lossy(buf);
    let trimmed = text.trim_end_matches(['\n', '\r']);
    if !trimmed.contains('\r') {
        on_line(kind, trimmed);
        return;
    }
    for segment in trimmed.split('\r') {
        if !segment.is_empty() {
            on_line(kind, segment);
        }
    }
}

pub async fn stream_split(
    cmd: &mut Command,
    stop: &CancellationToken,
    mut on_line: impl FnMut(StreamKind, &str),
) -> AppResult<bool> {
    if stop.is_cancelled() {
        return Err("Cancelled".into());
    }
    let mut child = cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut stdout = BufReader::new(child.stdout.take().ok_or("Missing process output")?);
    let mut stderr = BufReader::new(child.stderr.take().ok_or("Missing process errors")?);
    let mut out_buf = Vec::new();
    let mut err_buf = Vec::new();
    let (mut out_open, mut err_open) = (true, true);
    while out_open || err_open {
        tokio::select! {
            biased;
            _ = stop.cancelled() => { terminate(&mut child).await; return Err("Cancelled".into()); }
            item = stdout.read_until(b'\n', &mut out_buf), if out_open => match item {
                Ok(0) => {
                    if !out_buf.is_empty() {
                        emit_decoded_lines(&out_buf, StreamKind::Stdout, &mut on_line);
                        out_buf.clear();
                    }
                    out_open = false;
                }
                Ok(_) => {
                    emit_decoded_lines(&out_buf, StreamKind::Stdout, &mut on_line);
                    out_buf.clear();
                }
                Err(_) => {
                    if !out_buf.is_empty() {
                        emit_decoded_lines(&out_buf, StreamKind::Stdout, &mut on_line);
                        out_buf.clear();
                    }
                    out_open = false;
                }
            },
            item = stderr.read_until(b'\n', &mut err_buf), if err_open => match item {
                Ok(0) => {
                    if !err_buf.is_empty() {
                        emit_decoded_lines(&err_buf, StreamKind::Stderr, &mut on_line);
                        err_buf.clear();
                    }
                    err_open = false;
                }
                Ok(_) => {
                    emit_decoded_lines(&err_buf, StreamKind::Stderr, &mut on_line);
                    err_buf.clear();
                }
                Err(_) => {
                    if !err_buf.is_empty() {
                        emit_decoded_lines(&err_buf, StreamKind::Stderr, &mut on_line);
                        err_buf.clear();
                    }
                    err_open = false;
                }
            },
        }
    }
    tokio::select! {
        _ = stop.cancelled() => { terminate(&mut child).await; Err("Cancelled".into()) }
        status = child.wait() => Ok(status.map_err(|e| e.to_string())?.success()),
    }
}

pub async fn stream(
    cmd: &mut Command,
    stop: &CancellationToken,
    mut on_line: impl FnMut(&str),
) -> AppResult<bool> {
    stream_split(cmd, stop, |_, line| on_line(line)).await
}

pub fn ytdlp(root: &Path) -> AppResult<Command> {
    let bin = local(root, "yt-dlp");
    if !bin.is_file() {
        return Err("yt-dlp is not installed".into());
    }
    let mut cmd = command(bin);
    cmd.env("PYTHONIOENCODING", "utf-8").env("PYTHONUTF8", "1");
    cmd.args([
        "--ignore-config",
        "--no-color",
        "--encoding",
        "utf-8",
        "--js-runtimes",
        "node",
        "--remote-components",
        "ejs:github",
    ]);
    #[cfg(all(windows, target_arch = "x86_64"))]
    cmd.arg("--js-runtimes")
        .arg(format!("quickjs:{}", bundled_quickjs(root)?.display()));
    let ffmpeg = local(root, "ffmpeg");
    if ffmpeg.is_file() {
        cmd.arg("--ffmpeg-location").arg(root.join("bin"));
    }
    Ok(cmd)
}

#[cfg(all(windows, target_arch = "x86_64"))]
fn bundled_quickjs(root: &Path) -> AppResult<PathBuf> {
    use std::sync::Mutex;
    static INSTALL: Mutex<()> = Mutex::new(());
    const QUICKJS: &[u8] = include_bytes!("../../dist/tauri-runtime/qjs-windows-x86_64.exe");
    const LICENSE: &[u8] = include_bytes!("../../vendor/licenses/quickjs-ng-MIT.txt");
    let _guard = INSTALL.lock().map_err(|e| e.to_string())?;
    let binary = local(root, "frameport-qjs-0.17.0");
    if !binary.is_file() {
        crate::write_atomic(&binary.with_extension("LICENSE.txt"), LICENSE)?;
        crate::write_atomic(&binary, QUICKJS)?;
    }
    Ok(binary)
}

pub fn ffmpeg(root: &Path, name: &str) -> Command {
    let bin = local(root, name);
    if bin.is_file() {
        command(bin)
    } else {
        command(name)
    }
}

pub async fn ffmpeg_ready(root: &Path) -> bool {
    if local(root, "ffmpeg").is_file() && local(root, "ffprobe").is_file() {
        return true;
    }
    let mut ffmpeg_cmd = ffmpeg(root, "ffmpeg");
    let mut ffprobe_cmd = ffmpeg(root, "ffprobe");
    let stop = CancellationToken::new();
    let (ff, fp) = tokio::join!(
        capture(ffmpeg_cmd.arg("-version"), &stop),
        capture(ffprobe_cmd.arg("-version"), &stop)
    );
    ff.is_ok() && fp.is_ok()
}

fn ytdlp_version_cache(root: &Path) -> PathBuf {
    root.join("bin").join("tauri-ytdlp-version.json")
}

pub async fn ytdlp_version(root: &Path) -> Option<String> {
    let bin = local(root, "yt-dlp");
    let metadata = tokio::fs::metadata(&bin).await.ok()?;
    let modified = metadata
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs();
    let cache = ytdlp_version_cache(root);
    if let Ok(raw) = tokio::fs::read(&cache).await
        && let Ok(value) = serde_json::from_slice::<Value>(&raw)
        && value["size"].as_u64() == Some(metadata.len())
        && value["modified"].as_u64() == Some(modified)
        && let Some(version) = value["version"].as_str().filter(|v| !v.is_empty())
    {
        return Some(version.to_owned());
    }
    let version = capture(command(bin).arg("--version"), &CancellationToken::new())
        .await
        .ok()?
        .trim()
        .to_owned();
    if version.is_empty() {
        return None;
    }
    let _ = tokio::fs::write(
        cache,
        json!({"size":metadata.len(),"modified":modified,"version":version}).to_string(),
    )
    .await;
    Some(version)
}

pub async fn metadata(
    root: &Path,
    cookies: Option<&Path>,
    url: &str,
    options: &Value,
    stop: &CancellationToken,
) -> AppResult<Value> {
    let mut cmd = ytdlp(root)?;
    cmd.args([
        "--dump-single-json",
        "--skip-download",
        "--no-playlist",
        "--socket-timeout",
        "15",
    ]);
    match str_arg(options, "kind") {
        "audio" => {
            cmd.args(["-f", "ba/b"]);
        }
        "text" => {}
        _ => {
            cmd.args([
                "-f",
                "bv*+ba/b/bv*",
                "-S",
                &format!("{},fps,hdr:sdr,br", resolution(str_arg(options, "quality"))),
            ]);
        }
    }
    if let Some(cookies) = cookies {
        cmd.arg("--cookies").arg(cookies);
    }
    let cleaned = crate::downloads::single_video_url(url, false);
    cmd.args(["--", cleaned.as_ref()]);
    serde_json::from_str(&capture(&mut cmd, stop).await?).map_err(|e| e.to_string())
}

pub fn resolution(quality: &str) -> String {
    match quality {
        "4320" | "2160" | "1440" | "1080" | "720" | "480" => format!("res:{quality}"),
        _ => "res".into(),
    }
}

pub async fn fetch_to(app: &AppHandle, url: &str, path: &Path, tag: &str) -> AppResult<()> {
    use tokio::io::AsyncWriteExt;
    let mut response = reqwest::Client::builder()
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| e.to_string())?
        .get(url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?;
    let total = response.content_length().unwrap_or(0);
    let mut output = tokio::fs::File::create(path)
        .await
        .map_err(|e| e.to_string())?;
    let (mut count, mut last) = (0u64, 0u64);
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        output.write_all(&chunk).await.map_err(|e| e.to_string())?;
        count += chunk.len() as u64;
        if count > 1024 * 1024 * 1024 {
            return Err("Tool download is too large".into());
        }
        let pct = count.saturating_mul(100).checked_div(total).unwrap_or(0);
        if !tag.is_empty() && pct > last {
            last = pct;
            let _ = app.emit_to("main", "install-progress", json!({"tag":tag,"pct":pct}));
        }
    }
    output.flush().await.map_err(|e| e.to_string())
}

pub async fn install_ytdlp(app: &AppHandle, root: &Path) -> AppResult<()> {
    let folder = root.join("bin");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let temp = tempfile::tempdir_in(&folder).map_err(|e| e.to_string())?;
    let name = if cfg!(windows) {
        "yt-dlp.exe"
    } else if cfg!(target_os = "macos") {
        "yt-dlp_macos"
    } else {
        "yt-dlp_linux"
    };
    let url = format!("https://github.com/yt-dlp/yt-dlp/releases/latest/download/{name}");
    let binary = temp.path().join(executable("yt-dlp"));
    fetch_to(app, &url, &binary, "ytdlp").await?;
    let checksums = temp.path().join("SHA2-256SUMS");
    fetch_to(
        app,
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS",
        &checksums,
        "",
    )
    .await?;
    verify_checksum(&binary, &checksums, name)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| e.to_string())?;
    }
    std::fs::rename(binary, local(root, "yt-dlp")).map_err(|e| e.to_string())
}

fn verify_checksum(binary: &Path, checksums: &Path, name: &str) -> AppResult<()> {
    use sha2::{Digest, Sha256};
    let text = std::fs::read_to_string(checksums).map_err(|e| e.to_string())?;
    let expected = text
        .lines()
        .filter_map(|line| line.split_once(char::is_whitespace))
        .find(|(_, file)| file.trim_start().trim_start_matches('*') == name)
        .map(|(hash, _)| hash)
        .ok_or("yt-dlp checksum missing")?;
    let mut file = std::fs::File::open(binary).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    io::copy(&mut file, &mut hash).map_err(|e| e.to_string())?;
    if !format!("{:x}", hash.finalize()).eq_ignore_ascii_case(expected) {
        return Err("yt-dlp checksum mismatch".into());
    }
    Ok(())
}

pub async fn install_ffmpeg(app: &AppHandle, root: &Path) -> AppResult<()> {
    if !cfg!(windows) {
        return Err("Install FFmpeg and FFprobe using your package manager.".into());
    }
    let folder = root.join("bin");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let temp = tempfile::tempdir_in(&folder).map_err(|e| e.to_string())?;
    let archive = temp.path().join("ffmpeg.zip");
    fetch_to(app, "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip", &archive, "ffmpeg").await?;
    let _ = app.emit_to(
        "main",
        "install-progress",
        json!({"tag":"ffmpeg","pct":100,"extracting":true}),
    );
    tokio::task::spawn_blocking(move || {
        let mut zip =
            zip::ZipArchive::new(std::fs::File::open(archive).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
        for name in ["ffmpeg.exe", "ffprobe.exe"] {
            let index = zip
                .file_names()
                .position(|file| file.ends_with(&format!("/bin/{name}")))
                .ok_or("Missing tool in FFmpeg archive")?;
            let mut entry = zip.by_index(index).map_err(|e| e.to_string())?;
            let mut output =
                std::fs::File::create(temp.path().join(name)).map_err(|e| e.to_string())?;
            io::copy(&mut entry, &mut output).map_err(|e| e.to_string())?;
        }
        for name in ["ffmpeg.exe", "ffprobe.exe"] {
            std::fs::rename(temp.path().join(name), folder.join(name))
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_percent_in_ytdlp_output_dir() {
        let dir = Path::new(if cfg!(windows) {
            r"C:\Users\100% Real\Downloads"
        } else {
            "/tmp/100% Real/downloads"
        });
        let template = ytdlp_output_template(dir, "%(title).150B.%(ext)s");
        assert!(template.contains("100%% Real"));
        assert!(template.ends_with("%(title).150B.%(ext)s"));
    }

    #[test]
    fn strips_ansi_and_handles_invalid_utf8_lines() {
        assert_eq!(
            strip_ansi("\x1b[0;31mERROR:\x1b[0m failed"),
            "ERROR: failed"
        );
        let mut collected = Vec::new();
        emit_decoded_lines(
            b"progress 10%\r[F]\"ok.mp4\"\r\n",
            StreamKind::Stdout,
            &mut |kind, line| collected.push((kind, line.to_owned())),
        );
        assert_eq!(
            collected,
            vec![
                (StreamKind::Stdout, "progress 10%".to_owned()),
                (StreamKind::Stdout, "[F]\"ok.mp4\"".to_owned()),
            ]
        );
        let mut lossy = Vec::new();
        emit_decoded_lines(b"bad\xffbyte\n", StreamKind::Stderr, &mut |kind, line| {
            lossy.push((kind, line.to_owned()))
        });
        assert_eq!(lossy.len(), 1);
        assert_eq!(lossy[0].0, StreamKind::Stderr);
        assert!(lossy[0].1.starts_with("bad"));
    }
}
