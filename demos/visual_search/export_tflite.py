#!/usr/bin/env python3
"""Export CLIP ViT-B/32 to LiteRT (.tflite) for the visual search demo.

Exports two static-shape models (<= 4D tensors) for LiteRT.js on WebGPU,
with the WASM fallback:
  1. clip_vit_b32_vision.tflite
     - Input:  pixels [VISION_BATCH, 3, 224, 224] (float32, RGB in [0, 1])
     - Output: embeddings [VISION_BATCH, 512] (float32, L2-normalized)
  2. clip_vit_b32_text.tflite
     - Inputs: input_ids [TEXT_BATCH, 77] (int32, padded with end-of-text)
               eos_mask  [TEXT_BATCH, 77] (float32, 1 at the first end-of-text)
     - Output: embeddings [TEXT_BATCH, 512] (float32, L2-normalized)

All crops of a frame are embedded in one call, so VISION_BATCH should be at
least the largest crop count (32 for 1280x720 frames); unused slots are
padded. A query's caption templates are embedded in one text call.

The text encoder is written out layer by layer, with an explicit causal mask
and pooling by a one-hot mask, so the graph has no int64 casts or gathers by
a computed index. With --fp16, weights are stored as float16 (half the size;
activations stay float32). Weight-only int8 would be half that again, but in
LiteRT.js 2.5.3 on WebGPU it gives wrong image embeddings and the text model
does not compile, so the demo ships float16.

With --text-embeddings, the shipped text model embeds the demo's fixed
captions (the background labels and presets in search.js) and writes them as
a JS module, so the page never runs the text model for them.

Usage:
  python3 export_tflite.py --output-dir ./models --fp16
  python3 export_tflite.py --output-dir ./models --fp16 --only none \\
      --text-embeddings textEmbeddings.js
  python3 export_tflite.py --output-dir ./models --fp16 --only none \\
      --split-to ../proprietary-assets/tflite_models/clip_vit_b32

With --split-to, each float16 model is cut into parts under 50 MB (GitHub's
recommended file size) in that folder, and the MODEL_PARTS block of
modelConfig.js is rewritten with each part's size and SHA-256.
"""

import argparse
import base64
import hashlib
import re
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn

MODEL_ID = "openai/clip-vit-base-patch32"
IMAGE_SIZE = 224
CONTEXT = 77
MEAN = (0.48145466, 0.4578275, 0.40821073)
STD = (0.26862954, 0.26130258, 0.27577711)
SAMPLE_CAPTIONS = (
    "a photo of a cup.",
    "a photo of the lamp.",
    "a blurry photo of a sofa.",
    "a close-up photo of my keys.",
    "a photo of a small book.",
)


# Mirrors TEMPLATES, BACKGROUND_LABELS, PRESETS and promptsFor() in search.js;
# search.test.ts checks that the generated prompts match.
TEMPLATES = (
    "a photo of {}.",
    "a photo of the {}.",
    "{} in a room.",
    "a close-up photo of {}.",
    "a cropped photo of {}.",
)
BACKGROUND_LABELS = (
    "a wall",
    "a floor",
    "a ceiling",
    "a room",
    "a window",
    "furniture",
    "an object",
    "a blurry photo",
)
PRESETS = ("lamp", "sofa", "table", "book", "cup", "painting", "television", "keys")
MAX_QUERY_LENGTH = 60
PART_BYTES = 48_000_000
DETERMINER = re.compile(
    r"^(a|an|the|my|your|our|his|her|their|this|that|these|those|some|any"
    r"|one|two|three|four|five|\d+)\b",
    re.IGNORECASE,
)


def l2_normalize(x: torch.Tensor) -> torch.Tensor:
    return x * torch.rsqrt((x * x).sum(dim=-1, keepdim=True))


def as_tensor(output) -> torch.Tensor:
    """get_*_features returns a tensor in transformers 4 and may return a
    ModelOutput in transformers 5."""
    if torch.is_tensor(output):
        return output
    return output.pooler_output


class VisionEncoder(nn.Module):
    """Pixels in [0, 1] -> normalized CLIP image embeddings."""

    def __init__(self, clip: nn.Module):
        super().__init__()
        self.vision = clip.vision_model
        self.projection = clip.visual_projection
        self.register_buffer("mean", torch.tensor(MEAN).view(1, 3, 1, 1))
        self.register_buffer("std", torch.tensor(STD).view(1, 3, 1, 1))

    def forward(self, pixels: torch.Tensor) -> torch.Tensor:
        x = (pixels - self.mean) / self.std
        pooled = self.vision(pixel_values=x).pooler_output
        return l2_normalize(self.projection(pooled))


class TextEncoder(nn.Module):
    """Token ids -> normalized CLIP text embeddings, using CLIP's weights."""

    def __init__(self, clip: nn.Module):
        super().__init__()
        text = clip.text_model
        self.token_embedding = text.embeddings.token_embedding
        position = text.embeddings.position_embedding.weight[:CONTEXT]
        self.register_buffer("position", position.detach().clone().unsqueeze(0))
        self.layers = text.encoder.layers
        self.final_layer_norm = text.final_layer_norm
        self.projection = clip.text_projection
        causal = torch.full((CONTEXT, CONTEXT), -1e9).triu(1)
        self.register_buffer("causal_mask", causal.view(1, 1, CONTEXT, CONTEXT))

    def attention(self, attn: nn.Module, x: torch.Tensor) -> torch.Tensor:
        b, n, c = x.shape
        heads = attn.num_heads
        d = c // heads
        q = attn.q_proj(x).reshape(b, n, heads, d).permute(0, 2, 1, 3) * attn.scale
        k = attn.k_proj(x).reshape(b, n, heads, d).permute(0, 2, 1, 3)
        v = attn.v_proj(x).reshape(b, n, heads, d).permute(0, 2, 1, 3)
        weights = ((q @ k.transpose(-2, -1)) + self.causal_mask).softmax(dim=-1)
        out = (weights @ v).permute(0, 2, 1, 3).reshape(b, n, c)
        return attn.out_proj(out)

    def forward(self, input_ids: torch.Tensor, eos_mask: torch.Tensor) -> torch.Tensor:
        x = self.token_embedding(input_ids) + self.position
        for layer in self.layers:
            x = x + self.attention(layer.self_attn, layer.layer_norm1(x))
            x = x + layer.mlp(layer.layer_norm2(x))
        x = self.final_layer_norm(x)
        pooled = (x * eos_mask.unsqueeze(-1)).sum(dim=1)
        return l2_normalize(self.projection(pooled))


def tokenize(tokenizer, texts):
    ids = tokenizer(
        list(texts), padding="max_length", max_length=CONTEXT, truncation=True
    )["input_ids"]
    ids = np.asarray(ids, dtype=np.int32)
    mask = np.zeros(ids.shape, dtype=np.float32)
    for row in range(ids.shape[0]):
        mask[row, int(np.argmax(ids[row] == tokenizer.eos_token_id))] = 1.0
    return ids, mask


def prompts_for(query: str) -> list:
    text = " ".join(query.split())[:MAX_QUERY_LENGTH].strip()
    if not DETERMINER.match(text):
        last = text.split(" ")[-1].lower()
        if not re.search(r"[^s]s$", last):
            text = f"{'an' if re.match(r'[aeiou]', text, re.IGNORECASE) else 'a'} {text}"
    return [template.replace("{}", text) for template in TEMPLATES]


def write_text_embeddings(tokenizer, text_model: Path, out_path: Path) -> None:
    """Mean template embedding per fixed caption, as base64 float32."""
    if not text_model.exists():
        raise SystemExit(f"{text_model} is missing: export the text model first.")
    lines = [
        "// Generated by export_tflite.py --text-embeddings. Do not edit by hand.",
        "// Unit-length CLIP text embeddings (the mean over the prompt templates)",
        f"// for the background captions and presets, from {text_model.name}.",
        "export const TEXT_EMBEDDINGS = Object.freeze({",
    ]
    for label in BACKGROUND_LABELS + PRESETS:
        prompts = prompts_for(label)
        ids, mask = tokenize(tokenizer, prompts)
        rows = run_tflite(text_model, [ids, mask]).astype(np.float64)
        rows /= np.linalg.norm(rows, axis=-1, keepdims=True)
        mean = rows.sum(axis=0)
        mean = (mean / np.linalg.norm(mean)).astype("<f4")
        encoded = base64.b64encode(mean.tobytes()).decode("ascii")
        quoted = ", ".join(repr(p) for p in prompts)
        lines.append(f"  {label!r}: {{prompts: [{quoted}], embedding: '{encoded}'}},")
    lines.append("});")
    out_path.write_text("\n".join(lines) + "\n")
    print(f"Wrote {out_path} ({len(BACKGROUND_LABELS) + len(PRESETS)} captions)")


def split_models(output_dir: Path, dest: Path, config: Path) -> None:
    """Writes each fp16 model as parts and lists them in modelConfig.js."""
    dest.mkdir(parents=True, exist_ok=True)
    lines = []
    for name in ("vision", "text"):
        source = model_path(output_dir, name, True)
        if not source.exists():
            raise SystemExit(f"{source} is missing: export it with --fp16 first.")
        data = source.read_bytes()
        lines.append(f"  '{source.name}': [")
        for index, start in enumerate(range(0, len(data), PART_BYTES)):
            chunk = data[start : start + PART_BYTES]
            part = f"{source.name}.part{index}"
            (dest / part).write_bytes(chunk)
            digest = hashlib.sha256(chunk).hexdigest()
            lines.append(f"    ['{part}', {len(chunk)}, '{digest}'],")
            print(f"  {part}: {len(chunk)} bytes")
        lines.append("  ],")
    begin = "  // BEGIN GENERATED MODEL PARTS\n"
    end = "  // END GENERATED MODEL PARTS\n"
    text = config.read_text()
    if text.count(begin) != 1 or text.count(end) != 1:
        raise SystemExit(f"{config} has no generated MODEL_PARTS block.")
    head, rest = text.split(begin)
    _, tail = rest.split(end)
    config.write_text(head + begin + "\n".join(lines) + "\n" + end + tail)
    print(f"Updated MODEL_PARTS in {config}")


def report(name: str, reference: np.ndarray, converted, minimum: float) -> None:
    converted = np.asarray(converted)
    cosine = np.sum(reference * converted, axis=-1) / (
        np.linalg.norm(reference, axis=-1) * np.linalg.norm(converted, axis=-1)
    )
    diff = float(np.max(np.abs(reference - converted)))
    print(f"{name}: max abs diff {diff:.2e}, min cosine {cosine.min():.6f}")
    if cosine.min() < minimum:
        raise SystemExit(f"{name}: does not match the PyTorch reference")


def run_tflite(path: Path, inputs: list) -> np.ndarray:
    from ai_edge_litert.interpreter import Interpreter

    interp = Interpreter(model_path=str(path))
    interp.allocate_tensors()
    remaining = list(inputs)
    for detail in interp.get_input_details():
        match = next(
            x
            for x in remaining
            if x.dtype == detail["dtype"]
            and tuple(x.shape) == tuple(detail["shape"])
        )
        remaining.remove(match)
        interp.set_tensor(detail["index"], match)
    interp.invoke()
    return interp.get_tensor(interp.get_output_details()[0]["index"])


def model_path(output_dir: Path, name: str, fp16: bool) -> Path:
    return output_dir / f"clip_vit_b32_{name}{'_fp16' if fp16 else ''}.tflite"


def export(name, module, sample_args, reference, path, fp16):
    import litert_torch
    from litert_torch.generative.quantize import quant_recipes

    options = {"quant_config": quant_recipes.full_fp16_recipe()} if fp16 else {}
    print(f"Converting {name} to {path}...")
    edge = litert_torch.convert(module, sample_args, **options)
    edge.export(str(path))
    inputs = [a.numpy() for a in sample_args]
    label = f"LiteRT {name} ({'fp16' if fp16 else 'float'})"
    report(label, reference, run_tflite(path, inputs), 0.998 if fp16 else 0.999)
    print(f"  {path.name}: {path.stat().st_size / 1e6:.1f} MB")


def main() -> None:
    parser = argparse.ArgumentParser(description="Export CLIP ViT-B/32 to LiteRT")
    parser.add_argument("--output-dir", default="./models")
    parser.add_argument("--vision-batch", type=int, default=32)
    parser.add_argument("--text-batch", type=int, default=5)
    parser.add_argument(
        "--only", choices=("vision", "text", "both", "none"), default="both"
    )
    parser.add_argument(
        "--fp16", action="store_true", help="store weights as float16"
    )
    parser.add_argument(
        "--text-embeddings",
        type=Path,
        help="write precomputed caption embeddings to this JS module",
    )
    parser.add_argument(
        "--split-to",
        type=Path,
        help="write the fp16 models as parts here and update modelConfig.js",
    )
    args = parser.parse_args()

    from transformers import CLIPModel, CLIPTokenizer

    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    clip = CLIPModel.from_pretrained(MODEL_ID, attn_implementation="eager").eval()
    tokenizer = CLIPTokenizer.from_pretrained(MODEL_ID)
    torch.manual_seed(0)

    if args.only in ("vision", "both"):
        vision = VisionEncoder(clip).eval()
        pixels = torch.rand(args.vision_batch, 3, IMAGE_SIZE, IMAGE_SIZE)
        with torch.no_grad():
            reference = l2_normalize(
                as_tensor(
                    clip.get_image_features(
                        pixel_values=(pixels - vision.mean) / vision.std
                    )
                )
            ).numpy()
            report("PyTorch vision wrapper", reference, vision(pixels).numpy(), 0.999)
        export(
            "vision",
            vision,
            (pixels,),
            reference,
            model_path(output_dir, "vision", args.fp16),
            args.fp16,
        )

    if args.only in ("text", "both"):
        text = TextEncoder(clip).eval()
        captions = [
            SAMPLE_CAPTIONS[i % len(SAMPLE_CAPTIONS)] for i in range(args.text_batch)
        ]
        ids_np, mask_np = tokenize(tokenizer, captions)
        ids, mask = torch.from_numpy(ids_np), torch.from_numpy(mask_np)
        with torch.no_grad():
            reference = l2_normalize(
                as_tensor(clip.get_text_features(input_ids=ids.to(torch.long)))
            ).numpy()
            report("PyTorch text wrapper", reference, text(ids, mask).numpy(), 0.999)
        export(
            "text",
            text,
            (ids, mask),
            reference,
            model_path(output_dir, "text", args.fp16),
            args.fp16,
        )

    if args.text_embeddings:
        write_text_embeddings(
            tokenizer,
            model_path(output_dir, "text", args.fp16),
            args.text_embeddings,
        )

    if args.split_to:
        split_models(
            output_dir, args.split_to, Path(__file__).with_name("modelConfig.js")
        )


if __name__ == "__main__":
    main()
