use crate::{AppResult, State, downloads, str_arg, tools};
use regex::Regex;
use serde_json::{Value, json};
use std::{collections::HashSet, path::Path, sync::LazyLock, time::Duration};
use tauri::AppHandle;
use tokio_util::sync::CancellationToken;

pub struct Track {
    pub title: String,
    pub artist: String,
    pub youtube: String,
    pub thumbnail: String,
    pub duration: f64,
}

fn words(value: &str) -> HashSet<String> {
    static NON_WORD: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"[^\p{L}\p{M}\p{N}]+").unwrap());
    NON_WORD
        .split(&value.to_lowercase())
        .filter(|token| !token.is_empty())
        .map(str::to_owned)
        .collect()
}

async fn search(root: &Path, query: &str, stop: &CancellationToken) -> AppResult<Vec<Value>> {
    let output = tools::capture(
        tools::ytdlp(root)?.args([
            "--dump-single-json",
            "--flat-playlist",
            "--skip-download",
            "--socket-timeout",
            "12",
            "--",
            &format!("ytsearch8:{query}"),
        ]),
        stop,
    )
    .await?;
    let value: Value = serde_json::from_str(&output).map_err(|e| e.to_string())?;
    Ok(value["entries"].as_array().cloned().unwrap_or_default())
}

fn video_url(value: &Value) -> Option<String> {
    let id = str_arg(value, "id");
    if id.len() != 11
        || !id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-'))
    {
        return None;
    }
    Some(format!("https://www.youtube.com/watch?v={id}"))
}

fn duration(value: &Value) -> f64 {
    value["duration"].as_f64().unwrap_or(0.0)
}
fn live(value: &Value) -> bool {
    value["is_live"] == true || matches!(str_arg(value, "live_status"), "is_live" | "is_upcoming")
}

async fn get_spotify(id: &str, kind: &str, stop: &CancellationToken) -> AppResult<Track> {
    let request = async {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| e.to_string())?;
        let mut response = client
            .get(format!("https://open.spotify.com/embed/{kind}/{id}"))
            .header("User-Agent", "Mozilla/5.0 Chrome/124.0 Safari/537.36")
            .send()
            .await
            .map_err(|e| e.to_string())?
            .error_for_status()
            .map_err(|e| e.to_string())?;
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
            body.extend_from_slice(&chunk);
            if body.len() > 8 * 1024 * 1024 {
                return Err("Spotify page is too large".into());
            }
        }
        let text = String::from_utf8_lossy(&body);
        static SCRIPT: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(r#"(?is)<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>(.*?)</script\s*>"#)
                .unwrap()
        });
        let data = SCRIPT
            .captures(&text)
            .and_then(|x| x.get(1))
            .ok_or("Spotify embed metadata is unavailable")?;
        let data: Value = serde_json::from_str(data.as_str()).map_err(|e| e.to_string())?;
        let row = &data["props"]["pageProps"]["state"]["data"]["entity"];
        if row["uri"]
            .as_str()
            .is_some_and(|uri| uri != format!("spotify:{kind}:{id}"))
        {
            return Err("Spotify returned a different track".into());
        }
        let title = row["name"]
            .as_str()
            .or_else(|| row["title"].as_str())
            .unwrap_or("")
            .to_owned();
        let artists: Vec<_> = row["artists"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|artist| artist["name"].as_str())
            .collect();
        let artist = if artists.is_empty() {
            row["artist"]
                .as_str()
                .or_else(|| row["subtitle"].as_str())
                .unwrap_or("")
                .to_owned()
        } else {
            artists.join(", ")
        };
        if title.is_empty() || artist.is_empty() {
            return Err("Spotify title or artist is unavailable".into());
        }
        Ok(Track {
            title,
            artist,
            youtube: String::new(),
            thumbnail: row["coverArt"]["sources"][0]["url"]
                .as_str()
                .unwrap_or("")
                .to_owned(),
            duration: row["duration_ms"]
                .as_f64()
                .or_else(|| row["duration"]["totalMilliseconds"].as_f64())
                .unwrap_or(0.0)
                / 1000.0,
        })
    };
    tokio::select! {
        _ = stop.cancelled() => Err("Cancelled".into()),
        value = request => value,
    }
}

pub async fn resolve(
    _app: &AppHandle,
    state: &State,
    url: &str,
    options: &Value,
    stop: &CancellationToken,
) -> AppResult<Option<Track>> {
    let parsed = url::Url::parse(url).map_err(|e| e.to_string())?;
    if parsed.host_str() != Some("open.spotify.com") {
        return Ok(None);
    }
    if parsed.scheme() != "https" || parsed.port().is_some() {
        return Err("Use a public HTTPS Spotify track link".into());
    }
    let path: Vec<_> = parsed
        .path_segments()
        .into_iter()
        .flatten()
        .filter(|segment| !segment.is_empty() && !segment.starts_with("intl-"))
        .collect();
    let [kind, id] = path.as_slice() else {
        return Err("Use an individual Spotify track link".into());
    };
    if !matches!(*kind, "track" | "episode")
        || id.len() != 22
        || !id.chars().all(|c| c.is_ascii_alphanumeric())
    {
        return Err("Use an individual Spotify track link".into());
    }
    if !matches!(str_arg(options, "kind"), "" | "audio") {
        return Err("Choose Audio for Spotify links".into());
    }
    let mut track = get_spotify(id, kind, stop).await?;
    let candidates = search(
        &state.root,
        &format!("{} {} official audio", track.artist, track.title),
        stop,
    )
    .await?;
    let title = words(&track.title);
    let artist = words(&track.artist);
    let mut allowed = title.union(&artist).cloned().collect::<HashSet<_>>();
    allowed.extend(words(
        "official audio video music lyrics lyric visualizer hd hq 4k topic original",
    ));
    let variants = words(
        "cover remix karaoke instrumental slowed nightcore live piano guitar reverb extended remake",
    );
    let matched = candidates
        .iter()
        .filter_map(|hit| {
            if live(hit) {
                return None;
            }
            let name = words(str_arg(hit, "title"));
            let channel = words(
                hit["channel"]
                    .as_str()
                    .or_else(|| hit["uploader"].as_str())
                    .unwrap_or(""),
            );
            if !title.is_subset(&name)
                || !name.is_subset(&allowed)
                || !artist
                    .iter()
                    .all(|word| name.contains(word) || channel.contains(word))
                || variants.iter().any(|word| {
                    name.contains(word) && !title.contains(word) && !artist.contains(word)
                })
            {
                return None;
            }
            let difference = if track.duration > 0.0 {
                (duration(hit) - track.duration).abs()
            } else {
                0.0
            };
            if difference > (track.duration * 0.08).max(7.0) {
                return None;
            }
            let score = if name == title { 20.0 } else { 0.0 }
                + if hit["channel_is_verified"] == true {
                    10.0
                } else {
                    0.0
                }
                - difference;
            video_url(hit).map(|url| (score, url))
        })
        .max_by(|a, b| a.0.total_cmp(&b.0))
        .ok_or("No matching YouTube upload was found for this Spotify track")?;
    track.youtube = matched.1;
    Ok(Some(track))
}

pub async fn inspect(app: &AppHandle, state: &State, options: &Value) -> AppResult<Value> {
    let original = str_arg(options, "url");
    if !downloads::is_web_url(original) {
        return Err("Invalid video link".into());
    }
    let stop = state.shutdown.child_token();
    let source = resolve(app, state, original, options, &stop).await?;
    let root = tempfile::tempdir().map_err(|e| e.to_string())?;
    let cookies = state.snapshot_cookies(root.path())?;
    let info = tools::metadata(
        &state.root,
        cookies.as_deref(),
        source
            .as_ref()
            .map(|x| x.youtube.as_str())
            .unwrap_or(original),
        options,
        &stop,
    )
    .await?;
    let mut preview = downloads::preview(&info);
    preview["url"] = json!(original);
    if let Some(source) = source {
        preview["title"] = json!(source.title);
        preview["track"] = json!(source.title);
        preview["author"] = json!(source.artist);
        preview["artist"] = json!(source.artist);
        if downloads::is_web_url(&source.thumbnail) {
            preview["thumbnail"] = json!(source.thumbnail);
        }
        if source.duration > 0.0 {
            preview["duration"] = json!(source.duration);
        }
    }
    Ok(preview)
}

pub async fn instrumental(app: &AppHandle, state: &State, options: &Value) -> AppResult<Value> {
    let mut options = options.clone();
    options["kind"] = json!("audio");
    let source = inspect(app, state, &options).await?;
    let track = str_arg(&source, "track");
    let artist = str_arg(&source, "artist");
    let ignored =
        words("official music video audio lyric lyrics visualizer visualiser hd hq 4k 1080p");
    let artists = words(artist);
    let title: HashSet<_> = words(track)
        .into_iter()
        .filter(|word| !ignored.contains(word) && !artists.contains(word))
        .collect();
    if title.is_empty() {
        return Ok(Value::Null);
    }
    let entries = search(
        &state.root,
        &format!("{artist} {track} instrumental"),
        &state.shutdown.child_token(),
    )
    .await?;
    let exclude = words(
        "cover remake remix live mashup slowed reverb extended sped piano guitar violin sax ukulele orchestral",
    );
    let originals = duration(&source);
    let picked = entries
        .iter()
        .filter_map(|entry| {
            if live(entry) {
                return None;
            }
            let name = words(str_arg(entry, "title"));
            let identity = words(&format!(
                "{} {} {}",
                str_arg(entry, "title"),
                str_arg(entry, "channel"),
                str_arg(entry, "uploader")
            ));
            if !title.is_subset(&name)
                || !artists.is_subset(&identity)
                || !name.is_disjoint(&exclude)
                || !(name.contains("instrumental")
                    || name.contains("karaoke")
                    || (name.contains("vocals")
                        && (name.contains("no") || name.contains("without"))))
            {
                return None;
            }
            let difference = if originals > 0.0 {
                (duration(entry) - originals).abs()
            } else {
                0.0
            };
            if difference > (originals * 0.12).max(15.0) {
                return None;
            }
            let score = if name.contains("instrumental") {
                2.0
            } else {
                0.0
            } + if entry["channel_is_verified"] == true {
                4.0
            } else {
                0.0
            } - difference / 20.0;
            video_url(entry).map(|url| {
                (
                    score,
                    json!({"title":entry["title"],"url":url,"duration":duration(entry)}),
                )
            })
        })
        .max_by(|a, b| a.0.total_cmp(&b.0));
    Ok(picked.map(|x| x.1).unwrap_or(Value::Null))
}
