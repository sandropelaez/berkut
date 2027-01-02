"""Two Kazakh speech recognisers that listen to a clip and write down what they hear.

GigaAM Multilingual (Sber, MIT) and NVIDIA FastConformer kk-ru (CC BY 4.0), as the ONNX exports in
github.com/eq-devs/qazvoice-models. They were trained on different data, so a sound both get wrong
is almost always the clip's fault.
"""

import re
from math import gcd

import numpy as np
import onnxruntime as ort
from scipy.signal import resample_poly

SR = 16000
# GigaAM sometimes answers in the Latin script; same letters, other alphabet.
LATIN = str.maketrans("abdefghijklmnopqrstuvwxyz", "абдефғһижклмнопқрстууухйз")


def _options():
    o = ort.SessionOptions()
    o.intra_op_num_threads = 1
    return o


def _filters(points, n_fft):
    freqs = np.linspace(0, SR / 2, n_fft // 2 + 1)
    d, s = np.diff(points), points[None] - freqs[:, None]
    return np.maximum(0, np.minimum(-s[:, :-2] / d[:-1], s[:, 2:] / d[1:])).T


def _htk_mels(n, n_fft):
    top = 2595 * np.log10(1 + SR / 2 / 700)
    return _filters(700 * (10 ** (np.linspace(0, top, n + 2) / 2595) - 1), n_fft)


def _slaney_mels(n, n_fft):
    step = np.log(6.4) / 27
    m = np.linspace(0, 15 + np.log(SR / 2 / 1000) / step, n + 2)
    points = np.where(m >= 15, 1000 * np.exp(step * (m - 15)), m * 200 / 3)
    return _filters(points, n_fft) * (2 / (points[2:] - points[:-2]))[:, None]


def prepare(audio, rate):
    """16 kHz, even loudness, half a second of near-silence either side."""
    g = gcd(rate, SR)
    a = resample_poly(audio, SR // g, rate // g)
    a = np.pad(a / max(1e-6, np.abs(a).max()) * 0.6, SR // 2)
    return (a + np.random.default_rng(0).normal(0, 1e-4, len(a))).astype("float32")


class GigaAM:
    BLANK = 70

    def __init__(self, folder):
        self.net = ort.InferenceSession(f"{folder}/model.onnx", _options())
        lines = open(f"{folder}/tokens.txt", encoding="utf8").read().splitlines()
        self.tokens = [line.rsplit(" ", 1)[0] for line in lines]
        self.mels, self.window = _htk_mels(64, 320), np.hanning(321)[:320]

    def listen(self, x):
        frames = np.lib.stride_tricks.sliding_window_view(x, 320)[::160] * self.window
        power = np.abs(np.fft.rfft(frames, 320)) ** 2
        mel = np.log(np.clip(power @ self.mels.T, 1e-9, 1e9)).T[None].astype("float32")
        out, n = self.net.run(None, {"features": mel, "lengths": np.array([mel.shape[2]])})
        return out[0][: n[0]]

    def text(self, logp):
        out, last = [], -1
        for i in logp.argmax(1):
            if i != last and i != self.BLANK:
                out.append(self.tokens[i])
            last = i
        return "".join(out).replace("▁", " ").strip().translate(LATIN)

    def doubt(self, logp, text):
        """-log P(text | clip) per letter: near 0 when the clip plainly says the text."""
        ids = [self.tokens.index("▁" if c == " " else c) for c in text]
        path = [self.BLANK] + [x for i in ids for x in (i, self.BLANK)]
        a = np.full(len(path), -np.inf)
        a[:2] = logp[0, path[:2]]
        skip = np.array([j >= 2 and path[j] != self.BLANK and path[j] != path[j - 2] for j in range(len(path))])
        for frame in logp[1:]:
            b = a.copy()
            b[1:] = np.logaddexp(b[1:], a[:-1])
            b[2:] = np.where(skip[2:], np.logaddexp(b[2:], a[:-2]), b[2:])
            a = b + frame[path]
        return float(-np.logaddexp(a[-1], a[-2]) / len(ids))


class FastConformer:
    BLANK = 1024

    def __init__(self, folder):
        self.encoder = ort.InferenceSession(f"{folder}/encoder.onnx", _options())
        self.decoder = ort.InferenceSession(f"{folder}/decoder_joint.onnx", _options())
        lines = open(f"{folder}/tokens.txt", encoding="utf8").read().splitlines()
        # Its training text had abbreviations spelled out by mistake inside words: a word piece
        # starting with "б" reads "басқа" ("▁басқае" is "▁бе"), and т + any vowel + б "тағы б".
        self.tokens = [line.rsplit(" ", 1)[0].replace("▁басқа", "▁б") for line in lines]
        self.mels = _slaney_mels(80, 512)
        self.window = np.pad(np.hanning(400), 56)

    def text(self, x):
        x = np.pad(np.append(x[0], x[1:] - 0.97 * x[:-1]), 256)
        frames = np.lib.stride_tricks.sliding_window_view(x, 512)[::160] * self.window
        m = np.log(np.abs(np.fft.rfft(frames, 512)) ** 2 @ self.mels.T + 2**-24).T
        m = (m - m.mean(1, keepdims=True)) / (m.std(1, ddof=1, keepdims=True) + 1e-5)
        names = [i.name for i in self.encoder.get_inputs()]
        enc, n = self.encoder.run(None, {names[0]: m[None].astype("float32"), names[1]: np.array([m.shape[1]])})
        state = [np.zeros((1, 1, 640), "float32")] * 2
        last, out, t = self.BLANK, [], 0
        while t < n[0]:
            for _ in range(10):
                joint, _, *new = self.decoder.run(
                    None,
                    {
                        "encoder_outputs": enc[:, :, t : t + 1],
                        "targets": np.array([[last]], "int32"),
                        "target_length": np.array([1], "int32"),
                        "input_states_1": state[0],
                        "input_states_2": state[1],
                    },
                )
                scores = joint.reshape(-1)
                token, step = int(scores[:1025].argmax()), int(scores[1025:].argmax())
                if token == self.BLANK:
                    t += max(step, 1)
                    break
                out.append(self.tokens[token])
                last, state = token, new
                if step:
                    t += step
                    break
            else:
                t += 1
        return "".join(out).replace("▁", " ").strip().lower()

    def matches(self, heard, text):
        pattern = re.escape(heard).replace(re.escape("тағы б"), "т.б")
        return re.fullmatch(pattern.replace(r"\ ", ""), text.replace(" ", "")) is not None
