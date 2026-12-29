"""Turns Kyutai's Pocket TTS (one language) into the two files that the llama.cpp server reads, without any part for voice cloning.

  python -I pocket_tts_gguf.py <folder> <out> --name german --voices juergen alba

<folder> holds the files of https://huggingface.co/kyutai/pocket-tts-without-voice-cloning (CC-BY-4.0), revision
0fc18535ef60b43603130f82832a2b6dbbe6b04b, languages/<name>: model.safetensors, tokenizer.model, embeddings/<voice>.safetensors.
Written: pocket-tts-<name>.gguf (the language part) and pocket-tts-<name>-sound.gguf (the sound part with the voices).
The voices can differ in the last digit between computers, everything else is the same byte for byte. Needs Python 3.10 and numpy, nothing else, and no network.

The layout and the way a voice is turned back into its input vectors follow conversion/pockettts.py of llama.cpp (MIT, b13638),
which does the same with PyTorch. The encoder that would copy a voice from a recording is not in Kyutai's file (its weights are
zero); this script refuses a file that has it.
"""

import argparse
import json
import math
import re
import struct
from pathlib import Path

import numpy as np

F32, F16, BF16 = 0, 1, 30
HEAD, THETA, EPS = 64, 10000.0, 1e-5


def safetensors(path):
    raw = path.read_bytes()
    n = struct.unpack("<Q", raw[:8])[0]
    out = {}
    for name, v in json.loads(raw[8 : 8 + n]).items():
        if name == "__metadata__":
            continue
        a, b = v["data_offsets"]
        part = raw[8 + n + a : 8 + n + b]
        if v["dtype"] == "BF16":
            t = (np.frombuffer(part, "<u2").astype("<u4") << 16).view("<f4")
        else:
            t = np.frombuffer(part, {"F32": "<f4", "F16": "<f2", "I64": "<i8", "BOOL": "?"}[v["dtype"]])
        out[name] = t.reshape(v["shape"])
    return out


def pieces(raw):
    """The parts of a sentencepiece model that matter here: pieces, scores, kinds and the two switches of the normalizer."""

    def fields(b):
        o = 0

        def number():
            nonlocal o
            r = s = 0
            while True:
                c = b[o]
                o += 1
                r |= (c & 127) << s
                s += 7
                if c < 128:
                    return r

        while o < len(b):
            key = number()
            kind = key & 7
            if kind == 0:
                yield key >> 3, number()
            else:
                n = number() if kind == 2 else {5: 4, 1: 8}[kind]
                yield key >> 3, b[o : o + n]
                o += n

    out, prefix, squeeze = [], True, True
    for field, v in fields(raw):
        if field == 1:
            p = dict(fields(v))
            out.append((p[1], struct.unpack("<f", p[2])[0] if 2 in p else 0.0, p.get(3, 1)))
        elif field == 2 and dict(fields(v)).get(3, 1) != 1:
            raise SystemExit("expected a unigram tokenizer")
        elif field == 3:
            p = dict(fields(v))
            if p.get(2):
                raise SystemExit("this tokenizer has a table for characters, which is not written yet")
            prefix, squeeze = bool(p.get(3, 1)), bool(p.get(4, 1))
    return out, prefix, squeeze


def voice_input(w, state):
    """Kyutai ships a voice as the memory of the model after it heard the voice. This finds the input that leads to it."""
    kv = []
    while f"transformer.layers.{len(kv)}.self_attn/cache" in state:
        at = f"transformer.layers.{len(kv)}.self_attn/"
        n = int(state[at + "offset"].reshape(-1)[0])
        kv.append(state[at + "cache"][:, 0, :n].astype(np.float64).reshape(2, n, -1))
    n, width = kv[0][0].shape
    heads = width // HEAD
    at = "flow_lm.transformer.layers."
    exact = {k: v.astype(np.float64) for k, v in w.items() if k.startswith(at)}
    p = lambda i, name: exact[f"{at}{i}.{name}"]  # noqa: E731
    qkv = [np.split(p(i, "self_attn.in_proj.weight"), 3) for i in range(len(kv))]
    grid = np.linspace(-12, 12, 200001)
    curve = np.array([0.5 * x * (1 + math.erf(x / 2**0.5)) for x in grid])
    gelu = lambda x: np.where(x > 12, x, np.where(x < -12, 0, np.interp(x, grid, curve)))  # noqa: E731
    turn = np.arange(n)[:, None, None] * THETA ** (-np.arange(0, HEAD, 2) / HEAD)

    def norm(x, i, name):
        return (x - x.mean(-1, keepdims=True)) / np.sqrt(x.var(-1, keepdims=True) + EPS) * p(i, name + ".weight") + p(i, name + ".bias")

    def rope(x):
        x = x.reshape(n, heads, HEAD // 2, 2)
        a, b, c, s = x[..., 0], x[..., 1], np.cos(turn), np.sin(turn)
        return np.stack([a * c - b * s, a * s + b * c], -1).reshape(n, width)

    def attention(i, h, k, v):
        split = lambda t: t.reshape(n, heads, HEAD).transpose(1, 0, 2)  # noqa: E731
        s = split(rope(h @ qkv[i][0].T)) @ split(k).transpose(0, 2, 1) / HEAD**0.5 + np.triu(np.full((n, n), -np.inf), 1)
        s = np.exp(s - s.max(-1, keepdims=True))
        s /= s.sum(-1, keepdims=True)
        return (s @ split(v)).transpose(1, 0, 2).reshape(n, width) @ p(i, "self_attn.out_proj.weight").T

    def forward(i, x):
        return gelu(norm(x, i, "norm2") @ p(i, "linear1.weight").T) @ p(i, "linear2.weight").T

    (k0, v0), v1 = kv[0], kv[1][1]
    h = np.linalg.solve(qkv[0][2], v0.T).T
    z = (h - p(0, "norm1.bias")) / p(0, "norm1.weight")
    proj = w["flow_lm.speaker_proj_weight"].astype(np.float64)
    fit = np.linalg.lstsq(np.hstack([proj, np.ones((width, 1))]), z[1:].T, rcond=None)[0]
    frames = (proj @ fit[:-1]).T
    first = attention(0, h, k0, v0)[1:]

    def error(scale):
        x = scale[:, None] * frames + first
        x = x + forward(0, x)
        return np.linalg.norm(norm(x, 1, "norm1") @ qkv[1][2].T - v1[1:], axis=1) / np.linalg.norm(v1[1:], axis=1)

    steps = np.logspace(-3, 3, 49)
    best = np.stack([error(np.full(n - 1, s)) for s in steps]).argmin(0)
    lo, hi = steps[np.maximum(best - 1, 0)], steps[np.minimum(best + 1, 48)]
    for _ in range(40):
        a, b = hi - 0.618 * (hi - lo), lo + 0.618 * (hi - lo)
        left = error(a) < error(b)
        lo, hi = np.where(left, lo, a), np.where(left, b, hi)
    frames = (lo + hi)[:, None] / 2 * frames
    # the way back must lead to the shipped memory
    x, drift = np.vstack([w["flow_lm.bos_before_voice"].reshape(1, width), frames]), 0.0
    for i, (k_ref, v_ref) in enumerate(kv):
        h = norm(x, i, "norm1")
        k, v = rope(h @ qkv[i][1].T), h @ qkv[i][2].T
        for a, b in ((k, k_ref), (v, v_ref)):
            drift = max(drift, float(np.median(np.linalg.norm(a - b, axis=1) / np.linalg.norm(b, axis=1))))
        x = x + attention(i, h, k, v)
        x = x + forward(i, x)
    if drift > 0.05:
        raise SystemExit(f"this voice does not belong to these weights (error {drift:.1e})")
    return frames.astype("<f4"), drift


LAYER = {"norm1": "attn_norm", "norm2": "ffn_norm", "self_attn.out_proj": "attn_output", "linear1": "ffn_up", "linear2": "ffn_down"}
SOUND_LAYER = {"norm1": "ln1", "norm2": "ln2", "self_attn.out_proj": "attn_out", "linear1": "ffn_up", "linear2": "ffn_down"}
FLOW = {"cond_embed": "cond_embd", "input_proj": "input_proj", "final_layer.linear": "final.proj", "final_layer.adaLN_modulation.1": "final.ada"}
FLOW_BLOCK = {"adaLN_modulation.1": "ada", "in_ln": "norm", "mlp.0": "up", "mlp.2": "down"}


def split_qkv(name, t):
    return [(f"{name}_{c}.weight", part) for c, part in zip("qkv", np.split(t, 3))]


def language_part(w):
    embed = w["flow_lm.conditioner.embed.weight"]
    start = w["flow_lm.input_linear.weight"] @ w["flow_lm.bos_emb"]
    out = [("token_embd.weight", np.vstack([embed, w["flow_lm.bos_before_voice"].reshape(1, -1), start.reshape(1, -1)]))]
    out += [(f"output_norm.{s}", w[f"flow_lm.out_norm.{s}"]) for s in ("weight", "bias")]
    for name, t in w.items():
        m = re.fullmatch(r"flow_lm\.transformer\.layers\.(\d+)\.(.+)\.(weight|bias)", name)
        if m and m[2] == "self_attn.in_proj":
            out += split_qkv(f"blk.{m[1]}.attn", t)
        elif m:
            out.append((f"blk.{m[1]}.{LAYER[m[2]]}.{m[3]}", t))
    return out


def sound_part(w):
    out = []
    for name, t in w.items():
        base, _, s = name.rpartition(".")
        if name.startswith(("flow_lm.transformer.", "flow_lm.out_norm.", "flow_lm.bos_", "flow_lm.conditioner.")):
            continue  # language part
        if name.startswith(("mimi.encoder", "mimi.downsample.")) or name == "flow_lm.speaker_proj_weight":
            continue  # only needed to copy a voice from a recording
        if name in ("flow_lm.emb_mean", "flow_lm.emb_std"):
            out.append(("a.gen." + s, t))
        elif base in ("flow_lm.input_linear", "flow_lm.out_eos"):
            out.append((f"a.gen.{base[8:]}.{s}", t))
        elif m := re.fullmatch(r"flow_lm\.flow_net\.time_embed\.(\d)\.(freqs|mlp\.0\.\w+|mlp\.2\.\w+|mlp\.3\.alpha)", name):
            to = m[2].replace("mlp.0", "up").replace("mlp.2", "down").replace("mlp.3.alpha", "norm")
            out.append((f"a.gen.flow.time.{m[1]}.{to}", t))
        elif m := re.fullmatch(r"flow_lm\.flow_net\.res_blocks\.(\d+)\.(.+)", base):
            out.append((f"a.gen.flow.blk.{m[1]}.{FLOW_BLOCK[m[2]]}.{s}", t))
        elif base.startswith("flow_lm.flow_net."):
            out.append((f"a.gen.flow.{FLOW[base[17:]]}.{s}", t))
        elif name == "mimi.upsample.convtr.convtr.weight":
            out.append(("a.gen.wav.upsample.weight", t))
        elif name == "mimi.quantizer.output_proj.weight":
            out.append(("a.gen.wav.quant_out.weight", t[..., 0]))
        elif m := re.fullmatch(r"mimi\.decoder_transformer\.transformer\.layers\.(\d+)\.(.+)", base):
            to = f"a.gen.wav.tfm.blk.{m[1]}."
            if m[2] == "self_attn.in_proj":
                out += split_qkv(to + "attn", t)
            elif s == "scale":
                out.append((f"{to}ls{m[2][-1]}.weight", t))
            else:
                out.append((f"{to}{SOUND_LAYER[m[2]]}.{s}", t))
        elif m := re.fullmatch(r"mimi\.decoder\.model\.(\d+)\.(?:block\.(\d)\.)?(?:conv|convtr)", base):
            at = int(m[1])
            to = {0: "conv_in", 11: "conv_out"}.get(at) or (f"blk.{at // 3 - 1}.res_conv{1 if m[2] == '1' else 2}" if m[2] else f"blk.{(at - 2) // 3}.scale_conv")
            out.append((f"a.gen.wav.seanet.{to}.{s}", t))
        else:
            raise SystemExit(f"unknown part: {name}")
    return out


def kind_of(name, t):
    if name.startswith("voice.") or t.ndim < 2:
        return F32
    return F16 if ".seanet." in name or name.endswith("upsample.weight") else BF16


def write(path, meta, tensors):
    text = lambda s: struct.pack("<Q", len(s)) + s  # noqa: E731

    def value(v):
        if isinstance(v, bool):
            return struct.pack("<I?", 7, v)
        if isinstance(v, int):
            return struct.pack("<II", 4, v)
        if isinstance(v, float):
            return struct.pack("<If", 6, v)
        if isinstance(v, str):
            return struct.pack("<I", 8) + text(v.encode())
        if isinstance(v[0], bytes):
            return struct.pack("<IIQ", 9, 8, len(v)) + b"".join(map(text, v))
        whole = isinstance(v[0], int)
        return struct.pack("<IIQ", 9, 5 if whole else 6, len(v)) + struct.pack(f"<{len(v)}{'i' if whole else 'f'}", *v)

    info, data = b"", bytearray()
    for name, t in tensors:
        kind = kind_of(name, t)
        if kind == BF16:
            bits = np.ascontiguousarray(t, "<f4").view("<u4")
            raw = ((bits + 0x7FFF + ((bits >> 16) & 1)) >> 16).astype("<u2").tobytes()
        else:
            raw = t.astype("<f4" if kind == F32 else "<f2").tobytes()
        info += text(name.encode()) + struct.pack(f"<I{t.ndim}QIQ", t.ndim, *t.shape[::-1], kind, len(data))
        data += raw + b"\0" * (-len(raw) % 32)
    head = b"GGUF" + struct.pack("<IQQ", 3, len(tensors), len(meta)) + b"".join(text(k.encode()) + value(v) for k, v in meta.items()) + info
    path.write_bytes(head + b"\0" * (-len(head) % 32) + data)


def main():
    a = argparse.ArgumentParser()
    a.add_argument("folder", type=Path)
    a.add_argument("out", type=Path)
    a.add_argument("--name", required=True)
    a.add_argument("--voices", nargs="+", required=True)
    a = a.parse_args()
    w = {k: v.astype(np.float32) for k, v in safetensors(a.folder / "model.safetensors").items()}
    if any(v.any() for k, v in w.items() if k.startswith("mimi.encoder")):
        raise SystemExit("This file can copy voices from recordings. Use the edition without voice cloning.")
    words, prefix, squeeze = pieces((a.folder / "tokenizer.model").read_bytes())
    width = w["flow_lm.conditioner.embed.weight"].shape[1]
    layers = sum(bool(re.fullmatch(r"flow_lm\.transformer\.layers\.\d+\.norm1\.weight", k)) for k in w)
    sound = w["mimi.decoder_transformer.transformer.layers.0.norm1.weight"].shape[0]
    sound_layers = sum(bool(re.fullmatch(r"mimi\.decoder_transformer\.transformer\.layers\.\d+\.norm1\.weight", k)) for k in w)
    extra = [b"<|pad|>", b"<|bos_before_voice|>", b"<|audio_bos|>"]
    if len(words) + 1 != len(w["flow_lm.conditioner.embed.weight"]):
        raise SystemExit("the tokenizer does not belong to these weights")
    voices = []
    for v in a.voices:
        frames, drift = voice_input(w, safetensors(a.folder / "embeddings" / f"{v}.safetensors"))
        print(f"voice {v}: {len(frames)} frames, error {drift:.1e}")
        voices.append((f"voice.{v}", frames))
    about = {
        "general.name": f"Pocket TTS {a.name}",
        "general.author": "Kyutai",
        "general.license": "cc-by-4.0",
        "general.source.url": "https://huggingface.co/kyutai/pocket-tts-without-voice-cloning",
        "general.description": "Pocket TTS by Kyutai, converted for llama.cpp by the OpenFini project. No voice cloning.",
        "general.file_type": 32,
        "general.quantization_version": 2,
    }
    p = "pockettts."
    a.out.mkdir(parents=True, exist_ok=True)
    write(a.out / f"pocket-tts-{a.name}.gguf", {
        "general.architecture": "pockettts", "general.type": "model", **about,
        p + "block_count": layers, p + "context_length": 4096, p + "embedding_length": width,
        p + "feed_forward_length": w["flow_lm.transformer.layers.0.linear1.weight"].shape[0],
        p + "attention.head_count": width // HEAD, p + "rope.freq_base": THETA, p + "attention.layer_norm_epsilon": EPS,
        "tokenizer.ggml.model": "t5", "tokenizer.ggml.pre": "default",
        "tokenizer.ggml.tokens": [x[0] for x in words] + extra,
        "tokenizer.ggml.scores": [x[1] for x in words] + [-1000.0] * 3,
        "tokenizer.ggml.token_type": [x[2] for x in words] + [3] * 3,
        "tokenizer.ggml.add_space_prefix": prefix, "tokenizer.ggml.remove_extra_whitespaces": squeeze,
        "tokenizer.ggml.add_bos_token": False, "tokenizer.ggml.add_eos_token": False,
    }, language_part(w))
    g = "clip.gen.audio."
    write(a.out / f"pocket-tts-{a.name}-sound.gguf", {
        "general.architecture": "clip", "general.type": "mmproj", **about,
        "clip.has_gen_audio_encoder": True, g + "projector_type": "pockettts_gen", g + "projection_dim": width,
        g + "embedding_length": sound, g + "feed_forward_length": w["mimi.decoder_transformer.transformer.layers.0.linear1.weight"].shape[0],
        g + "block_count": sound_layers, g + "attention.head_count": sound // HEAD, g + "attention.layer_norm_epsilon": EPS,
        g + "model_variant": a.name,
    }, sound_part(w) + voices)


if __name__ == "__main__":
    main()
