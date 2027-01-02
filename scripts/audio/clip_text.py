"""Which texts get a clip, and the key they are stored under.

clip_key() must match clipKey() in src/core/tts.ts: a shared table of cases in
clip-key-cases.json is checked by both (src/core/tts.test.ts and check below).
"""

import json
import pathlib
import re


def clip_key(text: str) -> str | None:
    """The text as it is read aloud, or None when it isn't something to say."""
    t = re.sub(r"[*«»“”\"]", "", text).lower()
    t = re.sub(r"([.?!])\s*→\s*", r"\1 ", t)
    t = re.sub(r"\s*→\s*", ", ", t)
    t = re.sub(r"\s+…\s+([^\s…])", r", \1", t.strip())
    t = re.sub(r"(^|[.?!,])\s*[—–]\s*", r"\1 ", t)
    t = re.sub(r"^[\s…]+|[\s….!,]+$", "", t)
    t = re.sub(r"\s+", " ", t)
    # Suffixes, formulas and English questions aren't Kazakh to read out;
    # nor is a lone letter, which has no sound of its own to check.
    if len(t) < 2 or re.search(r"[a-z+_/=()…]|^-", t):
        return None
    return t


if __name__ == "__main__":
    cases = json.loads((pathlib.Path(__file__).parent / "clip-key-cases.json").read_text("utf8"))
    for text, want in cases:
        assert clip_key(text) == want, (text, clip_key(text), want)
    print(f"{len(cases)} cases ok")
