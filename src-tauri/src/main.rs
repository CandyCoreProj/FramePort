#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod downloads;
mod search;
mod speech;
mod tools;

use downloads::{Job, Outcome};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use tokio::{sync::Mutex as AsyncMutex, task::JoinSet};
use tokio_util::sync::CancellationToken;

pub type AppResult<T> = Result<T, String>;

const LIGHT_BACKGROUND: Color = Color(244, 239, 233, 255);
const DARK_BACKGROUND: Color = Color(28, 25, 23, 255);

fn hidden_ui_test() -> bool {
    std::env::var_os("FRAMEPORT_DATA_DIR").is_some()
        && std::env::args_os().any(|arg| arg == "--hidden-ui-test")
}

pub struct State {
    root: PathBuf,
    history: Mutex<()>,
    cookies: Mutex<()>,
    active: Mutex<HashMap<String, CancellationToken>>,
    batch: AsyncMutex<()>,
    tools_lock: AsyncMutex<()>,
    speech_lock: AsyncMutex<()>,
    encoder_cache: AsyncMutex<Option<Value>>,
    shutdown: CancellationToken,
}

impl State {
    fn new(root: PathBuf) -> Self {
        Self {
            root,
            history: Mutex::new(()),
            cookies: Mutex::new(()),
            active: Mutex::new(HashMap::new()),
            batch: AsyncMutex::new(()),
            tools_lock: AsyncMutex::new(()),
            speech_lock: AsyncMutex::new(()),
            encoder_cache: AsyncMutex::new(None),
            shutdown: CancellationToken::new(),
        }
    }

    fn history_file(&self) -> PathBuf {
        self.root.join("download-history.json")
    }
    fn cookie_file(&self) -> PathBuf {
        self.root.join("youtube-cookies.txt")
    }

    fn read_history(&self) -> AppResult<Vec<Value>> {
        match fs::read(self.history_file()) {
            Ok(raw) => serde_json::from_slice(&raw).map_err(|e| e.to_string()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(error) => Err(error.to_string()),
        }
    }

    pub fn edit_history(&self, edit: impl FnOnce(&mut Vec<Value>)) -> AppResult<()> {
        let _guard = self.history.lock().map_err(|e| e.to_string())?;
        let mut rows = self.read_history()?;
        edit(&mut rows);
        write_atomic(
            &self.history_file(),
            &serde_json::to_vec(&rows).map_err(|e| e.to_string())?,
        )
    }

    pub fn snapshot_cookies(&self, directory: &Path) -> AppResult<Option<PathBuf>> {
        let _guard = self.cookies.lock().map_err(|e| e.to_string())?;
        let path = self.cookie_file();
        if !path.is_file() {
            return Ok(None);
        }
        let snapshot = directory.join("youtube-cookies.txt");
        fs::copy(path, &snapshot).map_err(|e| e.to_string())?;
        Ok(Some(snapshot))
    }
}

fn write_atomic(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let parent = path.parent().ok_or("Invalid destination")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    temp.write_all(bytes).map_err(|e| e.to_string())?;
    temp.flush().map_err(|e| e.to_string())?;
    temp.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn str_arg<'a>(args: &'a Value, key: &str) -> &'a str {
    args[key].as_str().unwrap_or("")
}

pub fn is_youtube(url: &str) -> bool {
    url::Url::parse(url)
        .ok()
        .and_then(|url| {
            url.host_str().map(|host| {
                host == "youtu.be" || host == "youtube.com" || host.ends_with(".youtube.com")
            })
        })
        .unwrap_or(false)
}

fn native_open(path: &Path, reveal: bool) -> AppResult<()> {
    if !path.exists() {
        return Err("not-found".into());
    }
    #[cfg(windows)]
    {
        let mut command = std::process::Command::new("explorer.exe");
        if reveal {
            use std::os::windows::process::CommandExt;
            command.raw_arg(format!("/select,\"{}\"", path.to_string_lossy()));
        } else {
            command.arg(path);
        }
        command.spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        let mut command = std::process::Command::new("open");
        if reveal {
            command.arg("-R");
        }
        command.arg(path).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let target = if reveal {
            path.parent().unwrap_or(path)
        } else {
            path
        };
        std::process::Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

async fn pick_folder(
    app: &AppHandle,
    window: &WebviewWindow,
    directory: PathBuf,
) -> AppResult<Value> {
    let (send, receive) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_parent(window)
        .set_directory(directory)
        .pick_folder(move |file| {
            let _ = send.send(file);
        });
    match receive.await.map_err(|e| e.to_string())? {
        Some(file) => file
            .into_path()
            .map(|path| json!(path))
            .map_err(|e| e.to_string()),
        None => Ok(Value::Null),
    }
}

async fn encoders(state: &State) -> Value {
    let mut cache = state.encoder_cache.lock().await;
    if let Some(value) = &*cache {
        return value.clone();
    }
    if !tools::ffmpeg_ready(&state.root).await {
        return json!({});
    }
    let candidates = if cfg!(target_os = "macos") {
        vec![("vt", "h264_videotoolbox", "yuv420p")]
    } else if cfg!(windows) {
        vec![
            ("nvenc", "h264_nvenc", "yuv420p"),
            ("qsv", "h264_qsv", "nv12"),
            ("amf", "h264_amf", "yuv420p"),
        ]
    } else {
        vec![]
    };
    let mut available = json!({});
    let mut probes = JoinSet::new();
    for (name, codec, pix_fmt) in candidates {
        let mut cmd = tools::ffmpeg(&state.root, "ffmpeg");
        let stop = state.shutdown.child_token();
        probes.spawn(async move {
            let ok = tools::capture(
                cmd.args([
                    "-hide_banner",
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=black:s=640x360:r=30:d=0.1",
                    "-c:v",
                    codec,
                    "-pix_fmt",
                    pix_fmt,
                    "-f",
                    "null",
                    "-",
                ]),
                &stop,
            )
            .await
            .is_ok();
            (name, ok)
        });
    }
    while let Some(result) = probes.join_next().await {
        if let Ok((name, ok)) = result {
            available[name] = json!(ok);
        }
    }
    *cache = Some(available.clone());
    available
}

async fn batch(
    app: &AppHandle,
    state: &State,
    args: Value,
    downloads: PathBuf,
) -> AppResult<Value> {
    let _guard = state
        .batch
        .try_lock()
        .map_err(|_| "A download batch is already running")?;
    if !matches!(str_arg(&args, "kind"), "video" | "audio" | "text") {
        return Err("Invalid output type".into());
    }
    downloads::section(&args)?;
    let mut seen = HashSet::new();
    let urls: Vec<_> = args["urls"]
        .as_array()
        .filter(|list| !list.is_empty())
        .map(|list| list.iter().filter_map(Value::as_str).collect())
        .unwrap_or_else(|| vec![str_arg(&args, "url")])
        .into_iter()
        .map(str::trim)
        .filter(|url| seen.insert(*url))
        .collect();
    if urls.is_empty() || urls.len() > 200 || !urls.iter().all(|url| downloads::is_web_url(url)) {
        return Err("Enter 1–200 valid media links".into());
    }
    let concurrency = args["concurrency"].as_u64().unwrap_or(3);
    if !(1..=3).contains(&concurrency) {
        return Err("Invalid concurrency".into());
    }
    let folder = if str_arg(&args, "folder").is_empty() {
        downloads
    } else {
        PathBuf::from(str_arg(&args, "folder"))
    };
    if !folder.is_absolute() {
        return Err("Choose an absolute download folder".into());
    }
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let total = urls.len();
    let group = uuid::Uuid::new_v4().to_string();
    let mut tasks = JoinSet::new();
    let mut queued = Vec::new();
    {
        let mut active = state.active.lock().map_err(|e| e.to_string())?;
        for (index, url) in urls.iter().enumerate() {
            let id = uuid::Uuid::new_v4().to_string();
            let stop = state.shutdown.child_token();
            active.insert(id.clone(), stop.clone());
            queued.push(Job {
                id,
                url: (*url).to_owned(),
                index,
                total,
                stop,
            });
        }
    }
    let _ = app.emit_to(
        "main",
        "queue-changed",
        queued
            .iter()
            .map(|job| json!({"id":job.id,"url":job.url,"state":"queued","group":group}))
            .collect::<Vec<_>>(),
    );
    let mut jobs = queued.into_iter();
    let mut results = Vec::new();
    loop {
        while tasks.len() < concurrency as usize {
            let Some(job) = jobs.next() else {
                break;
            };
            let app = app.clone();
            let group = group.clone();
            let args = args.clone();
            let folder = folder.clone();
            tasks.spawn(async move {
                let state = app.state::<State>();
                let emit_state = |status| {
                    let _ = app.emit_to(
                        "main",
                        "queue-changed",
                        [json!({
                            "id":job.id,"url":job.url,"state":status,"group":group
                        })],
                    );
                };
                let outcome = if job.stop.is_cancelled() {
                    Outcome {
                        cancelled: true,
                        ..Default::default()
                    }
                } else {
                    emit_state("running");
                    match downloads::download(&app, &state, &job, &args, &folder).await {
                        Ok(value) => value,
                        Err(error) => {
                            let cancelled = job.stop.is_cancelled();
                            if !cancelled {
                                let _ = app.emit_to("main", "log", &error);
                            }
                            Outcome {
                                error,
                                cancelled,
                                ..Default::default()
                            }
                        }
                    }
                };
                emit_state(if outcome.cancelled {
                    "cancelled"
                } else if !outcome.error.is_empty() || outcome.degraded {
                    "failed"
                } else {
                    "finished"
                });
                if let Ok(mut active) = state.active.lock() {
                    active.remove(&job.id);
                }
                (job.index, outcome)
            });
        }
        let Some(item) = tasks.join_next().await else {
            break;
        };
        match item {
            Ok(row) => results.push(row),
            Err(error) => results.push((
                usize::MAX,
                Outcome {
                    error: error.to_string(),
                    ..Default::default()
                },
            )),
        }
    }
    if let Ok(mut active) = state.active.lock() {
        active.clear();
    }
    results.sort_by_key(|(index, _)| *index);
    let mut files = Vec::new();
    let mut failures = Vec::new();
    let mut cancelled = 0;
    let mut degraded = false;
    let mut failed = 0;
    for (_, result) in results {
        files.extend(result.files);
        degraded |= result.degraded;
        if result.cancelled {
            cancelled += 1;
        } else if !result.error.is_empty() {
            failed += 1;
            failures.push(result.error);
        }
    }
    let code = if cancelled == total {
        -1
    } else if files.is_empty() || degraded {
        1
    } else {
        0
    };
    Ok(
        json!({"code":code,"files":files,"degraded":degraded,"error":failures.join("\n"),
        "partial":!files.is_empty() && (failed>0 || cancelled>0),"failedCount":failed,"cancelledCount":cancelled,"total":total}),
    )
}

fn youtube_navigation(url: &url::Url) -> bool {
    url.scheme() == "https"
        && url.host_str().is_some_and(|host| {
            host == "google.com"
                || host.ends_with(".google.com")
                || host == "youtube.com"
                || host.ends_with(".youtube.com")
        })
}

async fn youtube_sign_in(
    app: &AppHandle,
    parent: &WebviewWindow,
    state: &State,
) -> AppResult<Value> {
    if let Some(existing) = app.get_webview_window("youtube-login") {
        let _ = existing.set_focus();
        return Ok(Value::Null);
    }
    let youtube = url::Url::parse("https://www.youtube.com/").unwrap();
    let login_url = url::Url::parse(
        "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26next%3D%252F",
    )
    .unwrap();
    let callback =
        WebviewWindowBuilder::new(app, "youtube-login", WebviewUrl::External(login_url))
            .title("FramePort · YouTube")
            .parent(parent)
            .map_err(|e| e.to_string())?
            .inner_size(500.0, 680.0)
            .on_navigation(youtube_navigation)
            .build()
            .map_err(|e| e.to_string())?;
    for _ in 0..600 {
        tokio::select! {
            _ = state.shutdown.cancelled() => {
                let _ = callback.close();
                return Ok(json!(false));
            }
            _ = tokio::time::sleep(Duration::from_millis(750)) => {}
        }
        if app.get_webview_window("youtube-login").is_none() {
            return Ok(json!(false));
        }
        let on_youtube = callback.url().ok().is_some_and(|current| {
            current.scheme() == "https"
                && matches!(
                    current.host_str(),
                    Some("www.youtube.com" | "m.youtube.com")
                )
        });
        if !on_youtube {
            continue;
        }
        let get_cookies = callback.clone();
        let origin = youtube.clone();
        let cookies = tokio::task::spawn_blocking(move || get_cookies.cookies_for_url(origin))
            .await
            .map_err(|e| e.to_string())?;
        let Ok(cookies) = cookies else {
            continue;
        };
        if !cookies.iter().any(|cookie| cookie.name() == "LOGIN_INFO") {
            continue;
        }
        let mut jar = String::from("# Netscape HTTP Cookie File\n");
        for cookie in cookies {
            let domain = cookie.domain().unwrap_or("www.youtube.com");
            let domain = if cookie.http_only() == Some(true) {
                format!("#HttpOnly_{domain}")
            } else {
                domain.to_owned()
            };
            let path = cookie.path().unwrap_or("/");
            let values = [domain.as_str(), path, cookie.name(), cookie.value()];
            if values
                .iter()
                .any(|value| value.contains(['\t', '\r', '\n']))
            {
                continue;
            }
            let expiry = cookie
                .expires_datetime()
                .map(|date| date.unix_timestamp())
                .unwrap_or(0);
            jar.push_str(&format!(
                "{}\t{}\t{}\t{}\t{}\t{}\t{}\n",
                domain,
                if cookie.domain().is_some_and(|x| x.starts_with('.')) {
                    "TRUE"
                } else {
                    "FALSE"
                },
                path,
                if cookie.secure() == Some(true) {
                    "TRUE"
                } else {
                    "FALSE"
                },
                expiry,
                cookie.name(),
                cookie.value()
            ));
        }
        {
            let _guard = state.cookies.lock().map_err(|e| e.to_string())?;
            write_atomic(&state.cookie_file(), jar.as_bytes())?;
        }
        let _ = callback.close();
        return Ok(json!(true));
    }
    let _ = callback.close();
    Ok(json!(false))
}

fn default_downloads_dir(app: &AppHandle) -> AppResult<PathBuf> {
    app.path()
        .download_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn frameport(
    app: AppHandle,
    window: WebviewWindow,
    state: tauri::State<'_, State>,
    action: String,
    args: Value,
) -> AppResult<Value> {
    if window.label() != "main" {
        return Err("Command is restricted to the main window".into());
    }
    match action.as_str() {
        "resize-test-window" if hidden_ui_test() => {
            let width = args["width"].as_f64().ok_or("Missing test width")?;
            let height = args["height"].as_f64().ok_or("Missing test height")?;
            window.hide().map_err(|e| e.to_string())?;
            window
                .set_size(tauri::LogicalSize::new(width, height))
                .map_err(|e| e.to_string())?;
            Ok(json!({"visible":window.is_visible().map_err(|e|e.to_string())?}))
        }
        "status" => {
            let downloads = default_downloads_dir(&app)?;
            let (version, ffmpeg) = tokio::join!(
                tools::ytdlp_version(&state.root),
                tools::ffmpeg_ready(&state.root)
            );
            Ok(
                json!({"version":version,"ffmpeg":ffmpeg,"downloads":downloads,
                "canInstallFfmpeg":cfg!(windows),"appVersion":app.package_info().version.to_string(),"youtubeSignedIn":state.cookie_file().is_file()}),
            )
        }
        "encoders" => Ok(encoders(&state).await),
        "set-theme" => {
            let (theme, background) = match str_arg(&args, "theme") {
                "light" => (Theme::Light, LIGHT_BACKGROUND),
                _ => (Theme::Dark, DARK_BACKGROUND),
            };
            let _ = window.set_theme(Some(theme));
            let _ = window.set_background_color(Some(background));
            Ok(Value::Null)
        }
        "clipboard" => app
            .clipboard()
            .read_text()
            .map(|text| json!(text))
            .map_err(|e| e.to_string()),
        "pick-folder" => pick_folder(&app, &window, default_downloads_dir(&app)?).await,
        "open-folder" => {
            let dir = PathBuf::from(str_arg(&args, "dir"));
            if !dir.is_absolute() || !dir.is_dir() {
                return Ok(json!("not-found"));
            }
            native_open(&dir, false)?;
            Ok(Value::Null)
        }
        "show-file" => {
            let file = PathBuf::from(str_arg(&args, "file"));
            if !file.is_absolute() || !file.is_file() {
                return Err("File not found".into());
            }
            native_open(&file, true)?;
            Ok(Value::Null)
        }
        "download" => {
            let downloads = if str_arg(&args, "folder").is_empty() {
                default_downloads_dir(&app)?
            } else {
                PathBuf::new()
            };
            batch(&app, &state, args, downloads).await
        }
        "inspect-link" => search::inspect(&app, &state, &args).await,
        "find-instrumental" => search::instrumental(&app, &state, &args).await,
        "speech-status" => Ok(speech::status(&state).await),
        "install-speech" => speech::install(&app, &state).await,
        "history" => {
            let mut rows = state.read_history()?;
            for row in &mut rows {
                if row.is_object() {
                    row["exists"] = json!(Path::new(str_arg(row, "file")).is_file());
                }
            }
            Ok(json!(rows))
        }
        "forget-history" => {
            let id = str_arg(&args, "id");
            if id.is_empty() {
                return Err("Missing history ID".into());
            }
            state.edit_history(|rows| rows.retain(|row| row["id"] != id))?;
            Ok(Value::Null)
        }
        "cancel" | "cancel-job" => {
            let active = state.active.lock().map_err(|e| e.to_string())?;
            if action == "cancel" {
                for stop in active.values() {
                    stop.cancel();
                }
                Ok(json!(active.len()))
            } else {
                Ok(json!(active.get(str_arg(&args, "id")).is_some_and(
                    |stop| {
                        stop.cancel();
                        true
                    }
                )))
            }
        }
        "install-ytdlp" | "update-ytdlp" | "install-ffmpeg" => {
            let _guard = state.tools_lock.lock().await;
            let _batch = state
                .batch
                .try_lock()
                .map_err(|_| "Wait for the download batch to finish")?;
            match action.as_str() {
                "install-ytdlp" => {
                    tools::install_ytdlp(&app, &state.root).await?;
                    Ok(Value::Null)
                }
                "install-ffmpeg" => {
                    tools::install_ffmpeg(&app, &state.root).await?;
                    *state.encoder_cache.lock().await = None;
                    Ok(Value::Null)
                }
                _ => {
                    let bin = tools::local(&state.root, "yt-dlp");
                    if !bin.is_file() {
                        return Err("yt-dlp is not installed".into());
                    }
                    match tools::capture(tools::command(bin).arg("--update"), &state.shutdown).await
                    {
                        Ok(message) => Ok(json!(message.trim())),
                        Err(err)
                            if err
                                .to_ascii_lowercase()
                                .contains("http error 403")
                                && err.to_ascii_lowercase().contains("rate limit exceeded") =>
                        {
                            tools::install_ytdlp(&app, &state.root).await?;
                            let english = str_arg(&args, "language") == "en";
                            Ok(json!(if english {
                                "Updated yt-dlp directly after the GitHub API rate limit."
                            } else {
                                "อัปเดต yt-dlp ผ่านลิงก์ดาวน์โหลดโดยตรง เนื่องจาก GitHub API เต็มโควตา"
                            }))
                        }
                        Err(err) => Err(err),
                    }
                }
            }
        }
        "youtube-sign-in" => youtube_sign_in(&app, &window, &state).await,
        "youtube-sign-out" => {
            let _batch = state
                .batch
                .try_lock()
                .map_err(|_| "Wait for the download batch to finish")?;
            let _guard = state.cookies.lock().map_err(|e| e.to_string())?;
            if state.cookie_file().exists() {
                fs::remove_file(state.cookie_file()).map_err(|e| e.to_string())?;
            }
            if let Some(login) = app.get_webview_window("youtube-login") {
                let _ = login.close();
            }
            Ok(Value::Null)
        }
        _ => Err("Unknown FramePort command".into()),
    }
}

fn fit_window(width: f64, height: f64) -> (f64, f64, f64, f64) {
    let width = (width - 36.0).clamp(240.0, 880.0);
    let height = (height - 58.0).clamp(240.0, 760.0);
    (width, height, width.min(350.0), height.min(330.0))
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let isolated_data = std::env::var_os("FRAMEPORT_DATA_DIR");
            let hidden_test = hidden_ui_test();
            let root = isolated_data
                .map(PathBuf::from)
                .unwrap_or(app.path().data_dir()?.join("FramePort"));
            app.manage(State::new(root));
            let (width, height) = app
                .primary_monitor()?
                .map(|monitor| {
                    let area = monitor.work_area().size;
                    (
                        f64::from(area.width) / monitor.scale_factor(),
                        f64::from(area.height) / monitor.scale_factor(),
                    )
                })
                .unwrap_or((920.0, 760.0));
            let (w, h, min_w, min_h) = fit_window(width, height);
            let window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("FramePort")
                    .inner_size(w, h)
                    .min_inner_size(min_w, min_h)
                    .background_color(DARK_BACKGROUND)
                    .visible(!hidden_test)
                    .center()
                    .disable_drag_drop_handler()
                    .on_navigation(|url| {
                        let local = matches!(url.scheme(), "tauri" | "http" | "https")
                            && matches!(url.host_str(), Some("localhost" | "tauri.localhost"));
                        local && matches!(url.path(), "/" | "/index.html")
                    })
                    .build()?;
            if hidden_test {
                window.hide()?;
            }
            let app = app.handle().clone();
            window.on_window_event(move |event| {
                if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                    app.state::<State>().shutdown.cancel();
                    if let Some(login) = app.get_webview_window("youtube-login") {
                        let _ = login.close();
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![frameport])
        .run(tauri::generate_context!())
        .expect("Failed to start FramePort");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fits_scaled_work_area() {
        let (width, height, min_w, min_h) = fit_window(640.0, 440.0);
        assert!(width < 640.0 && height < 440.0 && min_w <= width && min_h <= height);
        assert_eq!(fit_window(1600.0, 1080.0), (880.0, 760.0, 350.0, 330.0));
    }
    #[test]
    fn reads_existing_history_without_overwriting() {
        let folder = tempfile::tempdir().unwrap();
        let state = State::new(folder.path().to_owned());
        fs::write(state.history_file(), r#"[{"id":"legacy","title":"Song"}]"#).unwrap();
        state
            .edit_history(|rows| rows.push(json!({"id":"rust"})))
            .unwrap();
        assert_eq!(state.read_history().unwrap()[0]["id"], "legacy");
    }
    #[test]
    fn allows_youtube_and_google_https_signin_hosts() {
        assert!(youtube_navigation(&url::Url::parse("https://accounts.google.com/ServiceLogin").unwrap()));
        assert!(youtube_navigation(&url::Url::parse("https://accounts.youtube.com/accounts/SetSID").unwrap()));
        assert!(youtube_navigation(&url::Url::parse("https://www.youtube.com/").unwrap()));
        assert!(!youtube_navigation(&url::Url::parse("http://www.youtube.com/").unwrap()));
        assert!(!youtube_navigation(&url::Url::parse("https://evil.example.com/").unwrap()));
    }
}
