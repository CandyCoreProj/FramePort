use crate::{
    AppResult, State,
    downloads::{Job, safe_stem},
    tools,
};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;

fn python(root: &Path) -> PathBuf {
    root.join("speech").join("venv").join(if cfg!(windows) {
        "Scripts/python.exe"
    } else {
        "bin/python"
    })
}

pub async fn status(state: &State) -> Value {
    let binary = python(&state.root);
    let ready = binary.is_file()
        && tools::capture(
            tools::command(binary).args([
                "-c",
                "import av,faster_whisper; assert int(av.__version__.split('.')[0]) < 19",
            ]),
            &CancellationToken::new(),
        )
        .await
        .is_ok();
    json!({"ready":ready,"detail":if ready { "" } else { "Install local speech-to-text to transcribe media without captions." }})
}

pub async fn install(app: &AppHandle, state: &State) -> AppResult<Value> {
    let _guard = state.speech_lock.lock().await;
    let home = state.root.join("speech");
    let binary = python(&state.root);
    let venv = home.join("venv");
    fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    let stop = state.shutdown.child_token();
    let mut found = binary.is_file();
    for (name, prefix) in [("python", vec![]), ("python3", vec![]), ("py", vec!["-3"])] {
        if found {
            break;
        }
        let valid = tools::capture(
            tools::command(name).args(&prefix).args([
                "-c",
                "import sys,struct;assert sys.version_info >= (3,9) and struct.calcsize('P') == 8",
            ]),
            &stop,
        )
        .await
        .is_ok();
        if valid {
            found = tools::stream(
                tools::command(name)
                    .env("PYTHONIOENCODING", "utf-8")
                    .env("PYTHONUTF8", "1")
                    .args(prefix)
                    .args(["-m", "venv"])
                    .arg(&venv),
                &stop,
                |line| {
                    let _ = app.emit_to("main", "speech-progress", json!({"message":line}));
                },
            )
            .await
            .unwrap_or(false);
        }
    }
    if !found {
        return Err("Python 3.9 or newer (64-bit) is required.".into());
    }
    let installed = tools::stream(
        tools::command(binary)
            .env("PYTHONIOENCODING", "utf-8")
            .env("PYTHONUTF8", "1")
            .args([
                "-m",
                "pip",
                "install",
                "--disable-pip-version-check",
                "--no-input",
                "--only-binary=:all:",
                "faster-whisper==1.2.1",
                "av==18.1.0",
            ]),
        &stop,
        |line| {
            let _ = app.emit_to("main", "speech-progress", json!({"message":line}));
        },
    )
    .await?;
    if !installed {
        return Err("Whisper installation failed. See the installation details.".into());
    }
    Ok(status(state).await)
}

#[allow(clippy::too_many_arguments)]
pub async fn transcribe(
    app: &AppHandle,
    state: &State,
    job: &Job,
    media_url: &str,
    args: &Value,
    temp: &Path,
    language: &str,
    cookies: Option<&Path>,
) -> AppResult<(String, String)> {
    let binary = python(&state.root);
    if !binary.is_file() {
        return Err(if args["language"] == "en" {
            "No usable captions. Install Whisper in the Text tab to transcribe the audio."
        } else {
            "ไม่พบคำบรรยาย ติดตั้ง Whisper ในแท็บข้อความเพื่อถอดเสียง"
        }
        .into());
    }
    let mut cmd = tools::ytdlp(&state.root)?;
    cmd.args([
        "--no-playlist",
        "-f",
        "ba/b",
        "-x",
        "--audio-format",
        "wav",
        "-o",
    ])
    .arg(tools::ytdlp_output_template(temp, "%(title).150B.%(ext)s"));
    if let Some(path) = cookies {
        cmd.arg("--cookies").arg(path);
    }
    cmd.args(["--", media_url]);
    let ok = tools::stream(&mut cmd, &job.stop, |line| {
        let _ = app.emit_to("main", "log", line);
    })
    .await?;
    let audio = fs::read_dir(temp)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|row| row.path())
        .find(|file| {
            file.extension()
                .and_then(|ex| ex.to_str())
                .is_some_and(|ex| ex.eq_ignore_ascii_case("wav"))
        })
        .filter(|_| ok)
        .ok_or("Could not prepare audio for transcription")?;
    let runner = temp.join("speech-to-text.py");
    fs::write(&runner, include_str!("../../speech-to-text.py")).map_err(|e| e.to_string())?;
    let mut lines = Vec::new();
    let ok = tools::stream_split(
        tools::command(binary)
            .env("PYTHONIOENCODING", "utf-8")
            .env("PYTHONUTF8", "1")
            .args(["-u"])
            .arg(runner)
            .arg("--audio")
            .arg(&audio)
            .arg("--cache-root")
            .arg(state.root.join("speech").join("cache"))
            .args(["--language", language.split('-').next().unwrap_or("auto")]),
        &job.stop,
        |kind, line| match kind {
            tools::StreamKind::Stdout => {
                if !line.trim().is_empty() {
                    lines.push(line.to_owned());
                }
            }
            tools::StreamKind::Stderr => {
                if let Some(data) = line.strip_prefix("FRAMEPORT_SPEECH ") {
                    if let Ok(data) = serde_json::from_str::<Value>(data) {
                        job.progress(
                            app,
                            data["message"]
                                .as_str()
                                .filter(|x| !x.is_empty())
                                .unwrap_or("Whisper"),
                            data["percent"].as_f64().unwrap_or(0.0),
                            "",
                            "",
                            "",
                        );
                    }
                } else if !line.trim().is_empty() {
                    let _ = app.emit_to("main", "log", line);
                }
            }
        },
    )
    .await?;
    if !ok || lines.is_empty() {
        return Err("Speech-to-text failed. See activity details.".into());
    }
    Ok((safe_stem(&audio).to_owned(), lines.join("\n") + "\n"))
}
