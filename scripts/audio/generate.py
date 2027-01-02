"""Makes Berkut's pronunciation clips. See docs/audio.md.

  python generate.py --models DIR --texts spoken.txt [--voice 0] [--redo]

Each text is spoken by the Kazakh voice several ways. Two speech recognisers
listen to every take; the first take both hear as written is kept, otherwise the clearest one.
Writes public/audio/<hash>.mp3, src/data/audioClips.json and clip-report.json.
"""

import argparse
import hashlib
import json
import pathlib
import re
import subprocess
from multiprocessing import Pool

import numpy as np
import onnx
import onnxruntime as ort
from piper_tts import PiperVoice, SynthesisConfig
from piper_tts.patch_voice_with_alignment import add_alignment_output

from clip_text import clip_key
from recognise import FastConformer, GigaAM, prepare

ROOT = pathlib.Path(__file__).resolve().parents[2]
CLIPS, MANIFEST = ROOT / "public/audio", ROOT / "src/data/audioClips.json"
REPORT = pathlib.Path(__file__).parent / "clip-report.json"

# Years and dates as they are said.
NUMBERS = {
    "1465 жылы": "мың төрт жүз алпыс бесінші жылы",
    "1991 жылы": "мың тоғыз жүз тоқсан бірінші жылы",
    "21 наурыз": "жиырма бірінші наурыз",
    "16 желтоқсан": "он алтыншы желтоқсан",
    "9 мамыр": "тоғызыншы мамыр",
}
# The voice learned from full sentences and swallows a lone short word, so words are also said at
# the end of a phrase ("This is the word, ...", "Here, ...") and cut out of it.
A, B = "Мынау сөз, ", "Міне, "
# (phrase to say it in, slowness, liveliness)
TAKES = [(A, 1.15, 0.4), ("", 1.15, 0.4), (B, 1.15, 0.4), ("", 1.25, 0.25), (A, 1.25, 0.25), (B, 1.25, 0.25),
         ("", 1.1, 0.55), (A, 1.1, 0.55), (B, 1.1, 0.55), ("", 1.3, 0.1), (A, 1.3, 0.4), (B, 1.3, 0.4)]
GOOD_ENOUGH = 0.25  # recogniser doubt per letter


def words(text):
    return re.sub(r"[^\w\s]|_", " ", text).split()


def setup(models, speaker):
    global voice, giga, conformer, sid
    path = next(pathlib.Path(models, "tts").glob("*.onnx"))
    voice = PiperVoice.load(str(path))
    net = onnx.load(str(path))
    add_alignment_output(net)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    voice.session = ort.InferenceSession(net.SerializeToString(), options)
    giga, conformer, sid = GigaAM(f"{models}/giga"), FastConformer(f"{models}/nemo"), speaker


def speak(text, slow, lively):
    """Samples plus (phoneme, sample count) for everything said."""
    how = SynthesisConfig(speaker_id=sid, length_scale=slow, noise_scale=lively, noise_w_scale=lively, normalize_audio=False)
    audio, timing = [], []
    for chunk in voice.synthesize(text, how, include_alignments=True):
        audio.append(chunk.audio_float_array)
        timing += [(a.phoneme, a.num_samples) for a in chunk.phoneme_alignments or []]
    return np.concatenate(audio), timing


def take(text, carrier, slow, lively):
    said = text if text.endswith("?") else text + "."
    if not carrier:
        return trim(speak(said, slow, lively)[0])
    audio, timing = speak(carrier + said, slow, lively)
    comma = [i for i, (p, _) in enumerate(timing) if p == ","]
    if not comma:
        return None
    i = comma[0] + 1
    while timing[i][0] == " ":
        i += 1
    start = sum(n for _, n in timing[:i])
    # The voice starts a sound a touch before its slot: cut at the quietest point just ahead.
    rate = voice.config.sample_rate
    a, b = max(0, start - int(0.09 * rate)), start + int(0.02 * rate)
    hop = rate // 200
    level = [np.abs(audio[j : j + hop]).mean() for j in range(a, b, hop)]
    return trim(audio[a + hop * int(np.argmin(level)) :])


def trim(audio):
    """Cut the silence, soften the ends, bring every clip to the same loudness."""
    rate = voice.config.sample_rate
    loud = np.flatnonzero(np.abs(audio) > np.abs(audio).max() * 0.02)
    audio = audio[max(0, loud[0] - rate // 50) : loud[-1] + rate // 12].copy()
    fade = rate // 100
    audio[:fade] *= np.linspace(0, 1, fade)
    audio[-fade:] *= np.linspace(1, 0, fade)
    rms = np.sqrt((audio**2).mean())
    audio *= min(0.12 / rms, 0.95 / np.abs(audio).max())
    return np.concatenate([np.zeros(rate // 20), audio, np.zeros(rate // 20)]).astype("float32")


def make(key):
    text = key
    for digits, spelled in NUMBERS.items():
        text = text.replace(digits, spelled)
    want = "".join(words(text))
    best = None
    short = len(words(text)) <= 2
    plan = TAKES if short else [t for t in TAKES if not t[0]] * 2
    for carrier, slow, lively in plan:
        audio = take(text, carrier, slow, lively)
        if audio is None or len(audio) < 0.2 * voice.config.sample_rate:
            continue
        x = prepare(audio, voice.config.sample_rate)
        logp = giga.listen(x)
        heard = [giga.text(logp), conformer.text(x)]
        agree = ("".join(words(heard[0])) == want) + conformer.matches(" ".join(words(heard[1])), want)
        doubt = giga.doubt(logp, " ".join(words(text)))
        rank = (-agree, doubt)
        if best is None or rank < best[0]:
            best = (rank, audio, heard)
        if agree == 2 and doubt < GOOD_ENOUGH:
            break
    (agree, doubt), audio, heard = best
    mp3 = subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(voice.config.sample_rate), "-ac", "1", "-i", "-",
         "-c:a", "libmp3lame", "-b:a", "48k", "-map_metadata", "-1", "-write_xing", "0", "-id3v2_version", "0", "-f", "mp3", "-"],
        input=audio.tobytes(), stdout=subprocess.PIPE, check=True).stdout
    return key, mp3, -agree, round(doubt, 2), heard


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--models", required=True)
    args.add_argument("--texts", required=True)
    args.add_argument("--voice", type=int, default=0)
    args.add_argument("--redo", action="store_true", help="make every clip again, not only the missing ones")
    args.add_argument("--jobs", type=int, default=4)
    args = args.parse_args()

    keys = sorted({k for line in open(args.texts, encoding="utf8") if (k := clip_key(line.strip()))})
    clips = {} if args.redo or not MANIFEST.exists() else json.loads(MANIFEST.read_text("utf8"))
    report = {} if args.redo or not REPORT.exists() else json.loads(REPORT.read_text("utf8"))
    todo = [k for k in keys if k not in clips]
    print(f"{len(keys)} texts, {len(todo)} to make", flush=True)
    CLIPS.mkdir(parents=True, exist_ok=True)
    with Pool(args.jobs, setup, (args.models, args.voice)) as pool:
        for n, (key, mp3, agree, doubt, heard) in enumerate(pool.imap_unordered(make, todo), 1):
            name = hashlib.sha256(mp3).hexdigest()[:12]
            (CLIPS / f"{name}.mp3").write_bytes(mp3)
            clips[key] = name
            report.pop(key, None)
            if agree < 2:
                report[key] = {"agree": agree, "doubt": doubt, "heard": heard}
            if n % 50 == 0 or n == len(todo):
                print(n, len(report), flush=True)
                save(clips, report, keys)
    save(clips, report, keys)
    wanted = {f"{clips[k]}.mp3" for k in keys}
    for old in CLIPS.glob("*.mp3"):
        if old.name not in wanted:
            old.unlink()


def save(clips, report, keys):
    for path, data in ((MANIFEST, clips), (REPORT, report)):
        path.write_text(json.dumps({k: data[k] for k in keys if k in data}, ensure_ascii=False, indent=0) + "\n", "utf8")


if __name__ == "__main__":
    main()
