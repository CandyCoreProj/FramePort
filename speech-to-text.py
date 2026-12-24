"""Optional CPU transcription runner. Stdout is transcript; stderr is progress/errors."""

import argparse
import json
import os
from pathlib import Path
import sys


def progress(stage, percent=0, message=""):
    print("FRAMEPORT_SPEECH " + json.dumps({
        "stage": stage, "percent": percent, "message": message,
    }), file=sys.stderr, flush=True)


def main():
    parser = argparse.ArgumentParser(description="Transcribe a local audio file with faster-whisper")
    parser.add_argument("--audio", type=Path, required=True)
    parser.add_argument("--cache-root", type=Path, required=True)
    parser.add_argument("--language", default="auto")
    args = parser.parse_args()
    if not args.audio.is_absolute() or not args.audio.is_file():
        parser.error("--audio must name an existing absolute file")
    if not args.cache_root.is_absolute():
        parser.error("--cache-root must be absolute")
    if args.language != "auto" and (not args.language.isalpha() or not 2 <= len(args.language) <= 3):
        parser.error("--language must be auto or a two/three-letter language code")
    args.cache_root.mkdir(parents=True, exist_ok=True)
    os.environ["HF_HOME"] = str(args.cache_root / "huggingface")
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["HF_HUB_DISABLE_PROGRESS_BARS"] = "1"
    os.environ["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1"
    os.environ["DO_NOT_TRACK"] = "1"
    try:
        from faster_whisper import WhisperModel
    except ImportError as error:
        raise RuntimeError("Local speech-to-text is incomplete. Install it again in FramePort.") from error
    progress("model", message="Loading base model; the first run downloads model files from Hugging Face")
    model = WhisperModel("base", device="cpu", compute_type="int8", download_root=str(args.cache_root / "models"))
    progress("transcribe", message="Transcribing audio on this computer")
    segments, info = model.transcribe(str(args.audio), language=None if args.language == "auto" else args.language,
                                      vad_filter=True)
    count = 0
    duration = max(float(info.duration), 0.001)
    for segment in segments:
        text = segment.text.strip()
        if text:
            print(text, flush=True)
            count += 1
        progress("transcribe", min(99, round(segment.end / duration * 100, 1)))
    if not count:
        raise RuntimeError("No speech was detected in this video.")
    progress("finished", 100)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"Speech-to-text failed: {error}", file=sys.stderr, flush=True)
        sys.exit(1)
