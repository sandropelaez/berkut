# Pronunciation audio

Every text Berkut reads aloud is a small MP3 made ahead of time, so it sounds the same on every phone.
Before this, the app used whatever voice the phone had, and a Russian one when it had no Kazakh.

- `public/audio/<hash>.mp3`: the clips. The name is a hash of the sound, so they are cached forever.
- `src/data/audioClips.json`: which text plays which clip.
- `src/core/tts.ts`: plays them. A text with no clip uses the device's own Kazakh voice if it has one.
  Otherwise its speaker button is hidden; a Russian voice is never used.
- `scripts/audio/`: makes them. `clip-report.json` lists the clips the check wasn't sure about.

## The voice

ISSAI's KazakhTTS2 (Nazarbayev University, recorded by professional Kazakh speakers),
<https://github.com/IS2AI/Kazakh_TTS>, as the Piper voice `kk_KZ-issai-high`. Licence CC BY 4.0: commercial
use is allowed with credit, which is at the bottom of Settings. Keep that credit. The voice has six speakers
(`--voice 0` to `5`); Berkut uses 0 (`M2`). Running cost: none, the clips are static files.

## The check

Two speech recognisers trained on different data (GigaAM Multilingual and NVIDIA FastConformer) write down
what they hear in each clip. A clip both hear as written is kept; otherwise it is made again in up to twelve
ways and the clearest one wins. Clips they still disagree on are listed in `clip-report.json`. Many of those
are wrong on purpose (`баладар` in a right-or-wrong exercise); the rest are worth a listen. Lone very short
words are said at the end of a phrase and cut out, because the voice swallows them on their own.

The check catches wrong or missing sounds. It can't judge how natural a clip sounds.

## After lesson content changes

New texts need clips. On a Linux machine with ffmpeg, Postgres and Python 3.11+:

```bash
pip install -r scripts/audio/requirements.txt

# The voice and the two recognisers (about 650 MB)
mkdir -p models/tts models/giga models/nemo
curl -L https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-kk_KZ-issai-high.tar.bz2 \
  | tar xj --strip-components=1 -C models/tts
Q=https://github.com/eq-devs/qazvoice-models/releases/download
for f in model.onnx tokens.txt; do curl -L -o models/giga/$f $Q/stt-kk-giga-v1/$f; done
for f in encoder.onnx decoder_joint.onnx tokens.txt; do curl -L -o models/nemo/$f $Q/stt-kk-v1/$f; done

# Every text the app reads, from a scratch database built from the migrations
DATABASE_URL=postgres://... supabase/tests/run.sh
psql "$DATABASE_URL" -At -f scripts/audio/spoken-texts.sql > spoken.txt

OMP_NUM_THREADS=1 python scripts/audio/generate.py --models models --texts spoken.txt
```

It only makes the missing clips and deletes ones no lesson uses any more. `--redo` makes them all again,
for example with another `--voice`. Commit `public/audio`, `src/data/audioClips.json` and `clip-report.json`.
To redo one bad clip, delete its line from `audioClips.json` and run it again.
