# Visual search

Type what you are looking for, such as "cup" or "my keys", or tap a suggestion, and the demo finds it in the camera view. [CLIP](https://github.com/openai/CLIP) compares your words with overlapping crops of the frame in a module worker, running on the GPU through [LiteRT.js](https://www.npmjs.com/package/@litertjs/core) with WebGPU, so camera frames never leave the browser. The best region is outlined on a floating card, and a labeled ring is pinned on the object in the room, using the depth mesh when depth sensing is available. There is no cloud service and no API key, and searching keeps working with the network off once the model is loaded.

It differs from the SDK's object detection, which labels a fixed set of classes with MediaPipe or asks Gemini in the cloud: here the query is free text, and everything runs on this device.

## Run

Build the SDK with `npm run build:sdk`, start `npm run serve`, and open `http://127.0.0.1:8080/demos/visual_search/` in Chrome. The camera needs a secure context (HTTPS or localhost).

Press **Download search model (~306 MB)** on the 2D panel. Nothing downloads automatically. The page checks storage quota, asks the browser to persist the cache, shows progress, and verifies the size and SHA-256 digest of every file before saving it to the Cache API. Later visits offer **Load cached search model**, which only reads the cache; if files were evicted, it asks for another explicit Download. On desktop, XR Blocks starts the simulator behind the panel, so press **Continue in simulator**, or enter XR on a headset.

On the card, type a query and press Enter or **Search**, or tap one of the suggestions. All suggestions except "keys" are in the simulator's living room. The card shows the frame that was searched with the match outlined, the status says **Found**, **Maybe** or **No clear …**, and the metrics line shows the number of crops, the best score and the time taken. **Live view** returns the viewfinder to the live camera.

With `?debug=1`, `window.visualSearch.search(query)` runs a search and resolves with the match. It is a test hook only.

## How it works

1. `VisualSearchDemo.js` waits for a fresh camera frame, captures it as `ImageData`, and records the camera pose and a copy of the depth mesh at the same moment.
2. `search.js` covers the frame with square crops of 40% of the shorter side that overlap by half (25 crops for a 512 x 512 simulator frame, 32 for 1280 x 720). Squares match CLIP's input, so nothing is stretched.
3. `SearchRuntime.js` runs in `searchWorker.js`. It resizes every crop to 224 x 224 in plain JavaScript and embeds up to 32 crops in one call to the CLIP vision model, compiled for WebGPU when the device has it and for WASM otherwise. The query is embedded with the text model as the mean of five captions ("a photo of a cup.", "a cup in a room." and so on), the prompt ensembling trick from the CLIP paper, all five in one call. Query embeddings are cached, so repeating a query costs no text model call.
4. Each crop is also compared with eight fixed background captions ("a wall", "a floor", "furniture" and others). Their embeddings, and those of the eight suggestions, ship precomputed in `textEmbeddings.js`, so tapping a suggestion never runs the text model. Per crop, a softmax at CLIP's logit scale gives the probability that the query beats the background. That probability, not the raw score, decides where the object is, which stops plain crops that score high for any text from winning.
5. `locate()` takes the most query-like crop and refines it with its direct neighbors that score nearly as well: their weighted center is the marker point, and the region they share is the outline. Strong crops elsewhere are treated as a second instance and ignored, so the marker never lands between two objects.
6. Confidence comes from the best raw cosine similarity: 0.265 or more is **Found**, 0.255 or more is **Maybe**, and anything lower is **No clear …** with no marker.
7. The marker is placed by raycasting the match center through the captured camera pose onto the captured depth mesh, with the same helpers and depth geometry as the SDK's `ObjectDetector`. Without a usable depth hit it sits on the camera ray 1.5 m away.

## Model and runtime

| Pin       | Value                                                                                                                                                  |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Model     | [CLIP ViT-B/32](https://huggingface.co/openai/clip-vit-base-patch32) exported to LiteRT by `export_tflite.py`, float16 weights, static shapes          |
| Hosting   | `tflite_models/clip_vit_b32/` in [`xrblocks/proprietary-assets`](https://github.com/xrblocks/proprietary-assets), served by githack at a pinned commit |
| Runtime   | `@litertjs/core@2.5.3`, imported by URL in the worker (workers do not get import maps); WebGPU with a WASM fallback per model                          |
| Tokenizer | `CLIPTokenizer` from `@huggingface/transformers@4.3.0`, built from the pinned `Xenova/clip-vit-base-patch32` tokenizer files; it runs no model         |

| Cached asset                                |           Bytes |
| ------------------------------------------- | --------------: |
| `clip_vit_b32_vision_fp16.tflite` (4 parts) |     176,308,176 |
| `clip_vit_b32_text_fp16.tflite` (3 parts)   |     127,189,408 |
| `tokenizer.json`, `tokenizer_config.json`   |       2,224,894 |
| Total                                       | **305,722,478** |

The vision model takes `[32, 3, 224, 224]` pixels in [0, 1] and applies CLIP's normalization itself; unused slots are zero. The text model takes `[5, 77]` token ids and a one-hot mask at each caption's end-of-text token, and its encoder is written out layer by layer so the graph has no int64 casts or gathers by a computed index. Both return unit-length 512-dimensional embeddings. Weights are stored as float16 with float32 activations; against the float PyTorch model the minimum cosine similarity is 1.0000 for both. Each model is stored as parts under 50 MB, GitHub's recommended file size, and the worker joins them after reading the cache; every part has its own size and SHA-256 check.

Weight-only int8 would halve the download again, and it matches PyTorch on the CPU, but LiteRT.js 2.5.3 on WebGPU returns wrong image embeddings for it (cosine 0.36 against the CPU on the same input) and does not compile the int8 text model at all. With float16 or float32 weights both models match the CPU on WebGPU. Slices of the model (patch embedding, embeddings, one transformer layer, at batch 1 and 32) all match in float32, so the problem is specific to int8 weights on WebGPU.

To rebuild the models and `textEmbeddings.js`, in a Python 3.11 environment with `litert-torch` and `transformers`:

```bash
python3 export_tflite.py --output-dir ./models --fp16
python3 export_tflite.py --output-dir ./models --fp16 --only none --text-embeddings textEmbeddings.js
python3 export_tflite.py --output-dir ./models --fp16 --only none --split-to path/to/proprietary-assets/tflite_models/clip_vit_b32
npx prettier --write textEmbeddings.js modelConfig.js
```

The script checks every converted model against PyTorch and stops if they disagree. The LiteRT runtime and the Transformers.js script come from jsDelivr or the HTTP cache; during loading, `env.fetch` refuses every network request from Transformers.js, so the tokenizer is built from the pinned cached files or not at all.

CLIP ViT-B/32 was chosen because its 32 px patches make it about four times cheaper per crop than patch-16 models, and many crops are needed per search. [SigLIP base patch16](https://huggingface.co/google/siglip-base-patch16-224) (Apache-2.0) would be an alternative at roughly four times the compute. Apple's MobileCLIP is smaller and faster but its weights are under a research-only license.

## Accuracy

Thresholds and crop sizes were calibrated in Node with this demo's crops and `locate()`, on the earlier ONNX Runtime build of the same CLIP model, on 81 query and image pairs: 9 photos from the [Transformers.js docs dataset](https://huggingface.co/datasets/Xenova/transformers.js-docs) (cats, a city street, a football match, a corgi, an airport, a tiger, a savanna and a house) plus the simulator's living room frame, each with 1 to 7 objects that are present and 7 that are not (laptop, keys, potted plant, guitar, dog, toothbrush, umbrella).

- All 19 present objects were reported: 16 as **Found** and 3 (television, painting and cup in the simulator) as **Maybe**.
- Of 62 absent objects, 2 were reported as **Found** and 3 as **Maybe**, all at scores below 0.27. The rest were **No clear …**.
- Where the location was labeled, 8 of 9 outlines contained the object. The ninth outlined the other of two cats.
- In the simulator, the depth raycast pinned the cup marker at table height (0.81 m) next to the cup, the lamp marker on the lowest pendant lamp (2.68 m) and the television marker on the wall 3.25 m away.

Smaller crops (30% of the frame) found the cup more confidently but misplaced the lamp, and a single grid with less overlap missed the television entirely, because it sat between crop centers.

CLIP gives coarse locations: the outline is a region of the frame, not a tight box. Objects smaller than about a tenth of the frame width, like a cup across the room, score near the threshold, so move closer when the result is **Maybe**.

## Measured results

Measured on a Windows laptop (HP OMEN) in a Chromium browser with WebGPU, models loaded from the cache:

- Embedding 32 crops (one 1280 x 720 frame) took about 0.8 s on WebGPU after the first call, which compiles the GPU programs. The same model on single-threaded WASM took about 11 s, and the previous ONNX Runtime WASM version of this demo about 7.5 s.
- Embedding the five captions of a new typed query took about 70 ms on WebGPU. Suggestions and background captions are precomputed and typed queries are cached, so most searches only run the image model.

## Device note

LiteRT.js compiles each model for WebGPU when the browser exposes a GPU and falls back to WASM per model, so a device without WebGPU still works, just slower. On WASM it runs single-threaded, because the dev server does not send the cross-origin isolation headers that multithreaded WASM needs. A lost GPU device is treated as fatal: the worker is reset and the model can be loaded again.

## Credits

- [CLIP](https://github.com/openai/CLIP) by OpenAI (Radford et al., 2021), MIT license; the LiteRT export uses the [`openai/clip-vit-base-patch32`](https://huggingface.co/openai/clip-vit-base-patch32) weights. The tokenizer files are from [Xenova's conversion](https://huggingface.co/Xenova/clip-vit-base-patch32).
- [LiteRT.js](https://www.npmjs.com/package/@litertjs/core) and [LiteRT Torch](https://github.com/google-ai-edge/litert-torch) are Apache-2.0, and [Transformers.js](https://github.com/huggingface/transformers.js) is Apache-2.0.
- Loading LiteRT.js in a module worker follows the [EfficientSAM](../efficientsam/) demo, and `export_tflite.py` follows its export script. The explicit download, Cache API, worker lifecycle and preload panel patterns follow the [offline captions](../offline_captions/) demo and the on-device Gemma demos in [#634](https://github.com/google/xrblocks/pull/634) and [#642](https://github.com/google/xrblocks/pull/642). The model store is a copy of the captions one, so the two demos stay independent.
- Created for [#629](https://github.com/google/xrblocks/issues/629), the call for on-device machine learning demos.
