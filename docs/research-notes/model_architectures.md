# Physical-AI model architectures for an edge patrol robot fleet (UBR / FSP), as of December 2026

Legend and caveats
- Every claim carries a source link. Links marked **†** point to well-known primary sources (arXiv papers or vendor pages) that were **not re-fetched in this research session**; the facts come from the paper abstract or announcement as remembered, so spot-check numbers before publishing. Unmarked links were fetched and read in this session (Dec 2026).
- Older sources (pre-2025) are flagged "(2023)" or "(2024)" inline.
- UBR context check: the UB Robotics website describes the "UBR Brain" as onboard AI that "runs entirely on the edge, no cloud", keeps operating under GPS and RF jamming, and runs on ground, air and humanoid platforms. It also describes a "UBR Simulator" (a site digital twin built from customer maps, plans and sensor data that runs red-team simulations) and a "UBR Station" (multi-vendor fleet coordination). The page does **not** state the Jetson model, the Cosmos-based ~4B VLM, the "map of normal", or the UBR-001 / "Jorge" names. Those details come from the brief only and could not be confirmed — [ubrobotics.com](https://ubrobotics.com)

---

## 1. Edge compute: Jetson AGX Thor (T5000/T4000) vs AGX Orin / Orin NX, and achievable model sizes and token rates

### Takeaway
Jetson Thor (Blackwell) is the 2026 platform for on-robot VLMs and VLAs. The T5000 has 2,070 FP4 TFLOPS (sparse), 128 GB, 40–130 W; the cheaper T4000 has 1,200 FP4 TFLOPS, 64 GB, 40–70 W. **Both have the same 273 GB/s memory bandwidth**, so token generation (decode), which is limited by bandwidth, is only about 8–34% slower on the T4000. A 2–4B VLM quantised to NVFP4/INT4 decodes at about 73–151 tok/s on Thor and 55–99 tok/s on AGX Orin. An 8B model decodes at about 44–49 tok/s on Thor and 32 tok/s on AGX Orin. A ~1 s "describe this event" call is realistic on Thor for a 2–4B model.

### Cited Findings
**Thor specs (NVIDIA product page and JetPack 7.1 / T4000 blog, 2025–2026)**
- AGX Thor Dev Kit / T5000: 2,070 FP4 TFLOPS (sparse); 2,560-core Blackwell GPU with 5th-gen Tensor Cores, MIG with 10 TPCs, max 1.57 GHz; 14-core Arm Neoverse-V3AE CPU at up to 2.6 GHz; 1x PVA v3; 128 GB 256-bit LPDDR5X at **273 GB/s**; 40–130 W; 4x 25GbE; up to 20 cameras via Holoscan Sensor Bridge (HSB), up to 6 cameras via 16-lane MIPI CSI-2, up to 32 cameras with virtual channels — [NVIDIA Jetson Thor page](https://www.nvidia.com/en-us/autonomous-machines/embedded-systems/jetson-thor/)
- T4000: 1,200 FP4 TFLOPS (sparse); 1,536-core Blackwell GPU, MIG with 6 TPCs, max 1.53 GHz; 12-core Neoverse-V3AE CPU; 64 GB 256-bit LPDDR5X at **273 GB/s**; **40–70 W**; 1x NVENC / 1x NVDEC (the T5000 has 2+2); 3x 25GbE. The T4000 is form-factor and pin compatible with the T5000, so one carrier board can take either module — [NVIDIA T4000 / JetPack 7.1 blog](https://developer.nvidia.com/blog/accelerate-ai-inference-for-edge-and-robotics-with-nvidia-jetson-t4000-and-nvidia-jetpack-7-1); [Thor page](https://www.nvidia.com/en-us/autonomous-machines/embedded-systems/jetson-thor/)
- NVIDIA claims Thor delivers "7.5× the performance and 3.5× the energy efficiency" of AGX Orin. The baseline and workload are not stated — [Thor page](https://www.nvidia.com/en-us/autonomous-machines/embedded-systems/jetson-thor/). For the T4000, NVIDIA claims "up to 2x" over AGX Orin — [T4000 blog](https://developer.nvidia.com/blog/accelerate-ai-inference-for-edge-and-robotics-with-nvidia-jetson-t4000-and-nvidia-jetpack-7-1)
- FP8 TFLOPS and INT8 TOPS are **not listed** on NVIDIA's current Thor product page — [Thor page](https://www.nvidia.com/en-us/autonomous-machines/embedded-systems/jetson-thor/)
- AGX Thor Developer Kit price was US$3,499 and general availability began in August 2025 — [NVIDIA Thor launch blog †](https://developer.nvidia.com/blog/introducing-nvidia-jetson-thor-the-ultimate-platform-for-physical-ai/)
- **Orin (2023–2024 platform):** AGX Orin 64GB: 275 INT8 TOPS (sparse), 204.8 GB/s, 15–60 W. Orin NX 16GB: 157 TOPS in JetPack 6.2 "Super" mode, 102.4 GB/s. Orin Nano Super 8GB: 67 TOPS at US$249 — [NVIDIA JetPack 6.2 Super Mode blog †](https://developer.nvidia.com/blog/nvidia-jetpack-6-2-brings-super-mode-to-nvidia-jetson-orin-nano-and-jetson-orin-nx-modules/); [Jetson AGX Orin page †](https://www.nvidia.com/en-us/autonomous-machines/embedded-systems/jetson-orin/)

**Software stack**
- JetPack 7.1 introduced **TensorRT Edge-LLM**, an open-source C++ SDK for LLMs and VLMs on edge devices. The workflow is PyTorch → ONNX → TensorRT engine, with FP8, NVFP4 and INT4 quantisation. Video Codec SDK 13.0 (NVENC/NVDEC APIs, PyNvVideoCodec) is now supported on Thor — [T4000 / JetPack 7.1 blog](https://developer.nvidia.com/blog/accelerate-ai-inference-for-edge-and-robotics-with-nvidia-jetson-t4000-and-nvidia-jetpack-7-1)
- The TensorRT Edge-LLM v0.10.0 benchmarks use JetPack 7.2, CUDA 13.2 and TensorRT 10.16 on Jetson. Platforms listed: AGX Thor, AGX Orin 64GB, Orin NX 16GB, Orin Nano 8GB and DGX Spark — [TensorRT Edge-LLM performance benchmarks](https://nvidia.github.io/TensorRT-Edge-LLM/latest/user_guide/performance/performance-benchmarks.html)

**Measured VLM throughput (TensorRT Edge-LLM v0.10.0, batch 1 unless noted)** — [TensorRT Edge-LLM benchmarks](https://nvidia.github.io/TensorRT-Edge-LLM/latest/user_guide/performance/performance-benchmarks.html)

| Platform | Model | Precision | ViT ms | Prefill | Decode tok/s |
|---|---|---|---|---|---|
| AGX Thor | Qwen3-VL-2B-Instruct | NVFP4 W / FP16 A | – | 28.0 ms @2,048 in (73,083 tok/s) | **136.0** (564 aggregate at batch 8) |
| AGX Thor | Qwen3-VL-4B-Instruct | NVFP4 | – | 62.2 ms @2,048 (32,916 tok/s) | **72.9** (358 at batch 8) |
| AGX Thor | Qwen3-VL-8B-Instruct | NVFP4 | – | 104.5 ms @2,048 (19,605 tok/s) | **44.4** (254 at batch 8) |
| AGX Thor | Qwen2.5-VL-7B-Instruct | NVFP4 | – | 83.1 ms @2,048 | 59.2 (382 at batch 8) |
| AGX Thor | Qwen3-VL-2B / 4B / 8B | INT4 AWQ / FP16 ViT | 11.7 / 11.8 / 15.7 | 29.3 / 64.5 / 115.1 ms (~295-token prompt) | **151.1 / 82.8 / 48.5** |
| AGX Thor | Qwen3.5-2B / Qwen3.5-9B (VLM) | INT4 AWQ | 10.9 / 14.4 | 33.8 / 124.4 ms | 124.5 / 41.9 |
| AGX Thor | gemma-4-12B-it | FP16 | – | 622.8 ms @2,048 | 10.1 |
| AGX Thor | gemma-4-31B-it | FP8 W / FP16 A | – | 1,036 ms @2,048 | 7.4 |
| AGX Orin 64GB | Qwen3-VL-2B / 4B / 8B | INT4 AWQ / FP16 ViT | 36.2 / 36.5 / 53.0 | 45.7 / 105.7 / 178.3 ms | **98.9 / 54.7 / 32.1** |
| AGX Orin 64GB | Qwen3.5-0.8B / 2B / 4B / 9B / 27B (VLM) | INT4 AWQ | 12.2 / 34.3 / 34.3 / 49.7 / 49.7 | 83.5 / 106.7 / 197.5 / 275.3 / 843.8 ms | 157.8 / 83.2 / 47.3 / 27.9 / 10.6 |
| Orin NX 16GB | Qwen3-VL-2B / 4B / 8B | INT4 AWQ | 77.1 / 77.4 / 110.5 | 93.5 / 217.2 / 400.5 ms | **58.5 / 31.7 / 18.4** |
| Orin Nano 8GB | Qwen3-VL-2B | INT4 AWQ | 141.3 | 167.2 ms | 36.1 |
| Orin Nano 8GB | Qwen3.5-0.8B / 2B (VLM) | INT4 AWQ | 45.4 / 133.4 | 215.6 / 306.8 ms | 59.0 / 29.6 |

- Prefill lengths in the v0.10.0 dashboard are about 57–62 tokens for LLMs and 292–296 tokens for VLMs. The NVFP4 Thor rows use 2,048 input tokens — [TensorRT Edge-LLM benchmarks](https://nvidia.github.io/TensorRT-Edge-LLM/latest/user_guide/performance/performance-benchmarks.html)
- T4000 vs T5000 tokens/s (NVIDIA): Qwen3-30B-A3B 218 vs 258; Qwen3-32B 68 vs 83; Nemotron 12B 40 vs 61; Mistral 3 14B 100 vs 109; Kokoro TTS 82M 1,100 vs 900; GR00T N1.5 376 vs 410 (units given only as "tokens/sec"). Ratios are 0.66–0.92. The blog does not state per-model quantisation — [T4000 blog](https://developer.nvidia.com/blog/accelerate-ai-inference-for-edge-and-robotics-with-nvidia-jetson-t4000-and-nvidia-jetpack-7-1)
- Model availability in this benchmark suite shows that **Qwen3.5** (0.8B–27B, with VLM variants) and **Gemma 4** (12B, 31B) existed and were Jetson-supported by late 2026 — [TensorRT Edge-LLM benchmarks](https://nvidia.github.io/TensorRT-Edge-LLM/latest/user_guide/performance/performance-benchmarks.html)

### Inferences
- **Decode is bandwidth-bound.** Thor has 273 GB/s and AGX Orin 204.8 GB/s (†), so Qwen3-VL-4B INT4 decodes only about 1.5x faster on Thor (82.8 vs 54.7 tok/s), despite the "7.5x" compute claim. Thor's large gain is in **prefill and ViT** (ViT 11.8 vs 36.5 ms; NVFP4 prefill ~33k tok/s), which matters most for multi-frame video input. Design implication: keep VLM *outputs* short and structured (JSON event records of ~40–80 tokens), and let *inputs* be rich (multi-frame clips).
- Rough end-to-end latency for one event caption (single image, ~60 output tokens), from the rows above: Thor + Qwen3-VL-4B INT4 ≈ 12 + 65 + 725 ms ≈ **0.8 s**; AGX Orin ≈ 37 + 106 + 1,097 ms ≈ **1.2 s**; Orin NX ≈ 77 + 217 + 1,893 ms ≈ **2.2 s**; Orin NX with the 2B model ≈ **1.2 s**. Batch-8 aggregate on Thor (358 tok/s for the 4B model) allows about 6 captions/s across cameras or robots.
- Because the T4000 has the same bandwidth at ≤70 W with 64 GB, it is the natural module for the **rover** (UBR-001). The T5000's extra GPU/TPC and 128 GB suit the **humanoid** ("Jorge"), which must run VLA + VLM + perception at once. Orin NX or Orin Nano Super fit drones and fixed sensor nodes, using ≤2B VLMs or detectors only.
- NVFP4 and FP8 tensor-core paths are Blackwell (Thor) features. Orin (Ampere) relies on INT4 AWQ weight-only / INT8 — † (architecture knowledge, not re-verified). Quantisation recipes and accuracy validation therefore have to be done per platform.

### Gaps
- No official Cosmos-Reason2 tokens/s on Jetson was found. The HF cards say latency "will be published shortly" and that only BF16 was tested — [Cosmos-Reason2-2B card](https://huggingface.co/nvidia/Cosmos-Reason2-2B). Because Cosmos-Reason2-2B/8B share the Qwen3-VL-2B/8B architecture, the Qwen3-VL rows above are a good proxy (inference).
- I did not retrieve Jetson AI Lab (jetson-ai-lab.com) vLLM / llama.cpp numbers, Holoscan or DeepStream throughput figures, or Thor FP8 dense TFLOPS.
- The T4000 price and exact ship date were not found in the fetched sources.

---

## 2. Reasoning VLMs for physical AI (event description, video QA, temporal reasoning)

### Takeaway
For on-robot event description, the strongest open, commercially usable family is **NVIDIA Cosmos-Reason2** (2B / 8B / 32B, post-trained from Qwen3-VL, released 19 Dec 2025, updated 10 Mar 2026, NVIDIA Open Model License). It beats its Qwen3-VL base most clearly on physical-AI tasks such as collision prediction, warehouse/"smart spaces" understanding and physics plausibility. **No official ~4B Cosmos-Reason checkpoint exists**, so UBR's "~4B Cosmos-based" model is probably a Qwen3-VL-4B / Qwen3.5-4B derivative, a quantised Cosmos-Reason2-2B (2.4B) or 8B, or a custom distillation. NVIDIA's mid-2026 **Cosmos 3** (omnimodal MoT, OpenMDW licence) is the next-generation option.

### Cited Findings
**Cosmos Reason 1 (2025)**
- Cosmos-Reason1-7B and -56B were trained in two stages: Physical AI SFT, then Physical AI RL. They use ontologies for "physical common sense" (space, time, physics) and "embodied reasoning". arXiv 2503.15558 was submitted 18 Mar 2025. Code and models are under the NVIDIA Open Model License — [Cosmos-Reason1 arXiv](https://arxiv.org/abs/2503.15558)
- Cosmos-Reason1 is the text encoder of Cosmos-Predict2.5 — [Cosmos-Predict2.5 page](https://research.nvidia.com/labs/cosmos-lab/cosmos-predict2.5)

**Cosmos Reason 2 (Dec 2025; update Mar 2026)**
- Sizes: 2B (2,438,696,960 params, minimum 24 GB GPU for BF16), 8B (8,767,123,696 params, minimum 32 GB) and 32B. Each is post-trained from Qwen3-VL-{2B,8B,32B}-Instruct with the same architecture (ViT encoder + dense LLM). Context is up to 256K input tokens. Recommended video input is **4 fps** mp4. The 10 Mar 2026 update "improved benchmark performance and reduced hallucinations" — [Cosmos-Reason2-8B card](https://huggingface.co/nvidia/Cosmos-Reason2-8B); [Cosmos-Reason2-2B card](https://huggingface.co/nvidia/Cosmos-Reason2-2B)
- Capabilities: chain-of-thought (recommended ≥4,096 max tokens to avoid truncation); reads timestamps overlaid on video frames for temporal localisation; 2D/3D point localisation and bounding boxes with labels and reasoning. Use cases: video analytics agents (NVIDIA VSS blueprint), data curation (Cosmos Curator), and robot planning as a VLA "brain" — [Cosmos-Reason2-8B card](https://huggingface.co/nvidia/Cosmos-Reason2-8B)
- Training data adds EgoExo4D, PerceptionTest, Language Table, IntPhys, InfLevel, CLEVRER, VideoPhy2, NVIDIA Physical AI AV, **NVIDIA Physical AI Metropolis** (smart-space / CCTV-style data), Hypersim and EgoExOR on top of the Cosmos-Reason1 data — [Cosmos-Reason2-8B card](https://huggingface.co/nvidia/Cosmos-Reason2-8B)
- Benchmarks (Cosmos-Reason2 vs its Qwen3-VL base):
  - 8B: General overall 73.73 vs 71.98; VideoPhy2 36.80 vs 28.24; Robotics overall 56.90 vs 53.08; CR Embodied 69.34 vs 56.89; Where2Place 50.00 vs 53.00 (base wins); Self-driving overall 67.85 vs 46.38; AV Collision 74.00 vs 34.00; Warehouse AI 69.96 vs 42.66 — [8B card](https://huggingface.co/nvidia/Cosmos-Reason2-8B)
  - 2B: General 62.21 vs 59.60; BlinkDepth 82.26 vs 74.19; BlinkSpatial 75.52 vs 77.62 (base wins); ERQA 37.75 vs 37.75; Robotics overall 45.52 vs 42.07; AV Collision 74.33 vs 36.33; AV Stop 38.78 vs 32.65; LingoQA 59.00 vs 59.20; Warehouse AI 64.14 vs 36.63 — [2B card](https://huggingface.co/nvidia/Cosmos-Reason2-2B)
  - 32B: General 75.85 / Robotics 60.60 / Self-driving 70.15 / Smart spaces 77.79, vs Qwen3-VL-32B at 73.07 / 55.06 / 48.08 / 47.55 — [2B card (lists 32B)](https://huggingface.co/nvidia/Cosmos-Reason2-2B)
- Licence: NVIDIA Open Model License. "Models are commercially usable"; derivatives are allowed; NVIDIA claims no ownership of outputs. Redistribution must include the licence, the notice "Licensed by NVIDIA Corporation under the NVIDIA Open Model License", and "Built on NVIDIA Cosmos". **Bypassing or disabling safety guardrails without a substantially similar replacement terminates the licence** — [8B card](https://huggingface.co/nvidia/Cosmos-Reason2-8B)
- Only BF16 has been officially tested. Community quantisations (13 listed) exist for llama.cpp, Ollama and LM Studio — [8B card](https://huggingface.co/nvidia/Cosmos-Reason2-8B)

**Cosmos 3 (June 2026)**
- "Cosmos 3: Omnimodal World Models for Physical AI" (arXiv 2606.02800, v1 1 Jun 2026, v4 23 Jun 2026) is a family that jointly processes and generates language, image, video, audio and **action**. It uses a unified mixture-of-transformers architecture intended to subsume VLMs, video generators, world simulators and world-action models. NVIDIA reports its post-trained models ranked best open-source text-to-image and image-to-video on Artificial Analysis, and **best policy model on RoboArena** at the time of writing. Code, checkpoints, synthetic datasets and the benchmark are released under the Linux Foundation **OpenMDW-1.1** licence. Model sizes were not stated on the abstract page — [Cosmos 3 arXiv](https://arxiv.org/abs/2606.02800)

**Other small VLM candidates**
- **Qwen3-VL** 2B/4B/8B (dense) are the reference edge VLMs in NVIDIA's TensorRT Edge-LLM benchmarks (numbers in §1). **Qwen3.5** 0.8B/2B/4B/9B/27B VLM variants are also benchmarked on Orin and Thor — [TensorRT Edge-LLM benchmarks](https://nvidia.github.io/TensorRT-Edge-LLM/latest/user_guide/performance/performance-benchmarks.html). The Qwen3-VL dense models are Apache-2.0 — [Qwen3-VL GitHub †](https://github.com/QwenLM/Qwen3-VL)
- **Gemma 4** 12B and 31B run on Thor at 10.1 tok/s (FP16) and 7.4 tok/s (FP8), so they are too slow for reflexive use but usable for off-line summaries — [TensorRT Edge-LLM benchmarks](https://nvidia.github.io/TensorRT-Edge-LLM/latest/user_guide/performance/performance-benchmarks.html)
- **Eagle 2.5** (NVIDIA, 2025): long-context VLM; the 8B model reports 72.4% on Video-MME with 512 frames. It is the VLM family behind GR00T N1.5 — [Eagle 2.5 arXiv †](https://arxiv.org/abs/2504.15271)
- **Gemma 3n** (E2B/E4B "effective" parameter sizes, MatFormer, audio+vision+text, mobile-first; Gemma Terms of Use) — [Google Developers blog †](https://developers.googleblog.com/en/introducing-gemma-3n-developer-guide/)
- **SmolVLM** (Hugging Face; 256M / 500M / 2.2B; Apache-2.0; the 256M model needs <1 GB GPU memory) — [SmolVLM arXiv †](https://arxiv.org/abs/2504.05299)
- **Phi-4-multimodal** (Microsoft; 5.6B; speech + vision + text; MIT licence) — [Phi-4-mini/multimodal arXiv †](https://arxiv.org/abs/2503.01743)
- **Molmo** (Ai2, 2024; 1B/7B/72B; Apache-2.0; native 2D pointing output, useful for "point to the open gate") — [Molmo arXiv †](https://arxiv.org/abs/2409.17146)
- **PaliGemma 2** (Google, Dec 2024; 3B/10B/28B at 224/448/896 px; Gemma licence) — [PaliGemma 2 arXiv †](https://arxiv.org/abs/2412.03555)
- **InternVL3** (Shanghai AI Lab, Apr 2025; 1B–78B) — [InternVL3 arXiv †](https://arxiv.org/abs/2504.10479)

### Inferences
- For the **rover**, the best fit is Cosmos-Reason2-2B (or Qwen3-VL-4B / Qwen3.5-4B fine-tuned on UBR data), quantised NVFP4 on T4000/T5000 or INT4 AWQ on Orin. For the **humanoid** (T5000), Cosmos-Reason2-8B NVFP4 (~44 tok/s by the Qwen3-VL-8B proxy) is affordable as an event-triggered reasoner. Cosmos-Reason2-32B belongs on the Station or in FSP for labelling and teacher distillation.
- Cosmos-Reason2's largest gains over its base are on "Smart spaces / Warehouse AI" (+27 to +33 points) and AV collision (+38 to +40 points). Those are closest to security-camera and collision-risk reasoning, so they are the most relevant evidence for patrol event description. No published benchmark measures *patrol/intrusion* event description directly, which leaves room for FSP to define one.
- The licence clause on removing guardrails matters for a security product. Any fine-tune must keep (or substitute) an equivalent safety filter to stay licensed.

### Gaps
- No published Cosmos-Reason2 scores were found on Video-MME, MVBench, TempCompass or VAD benchmarks, and no official ~4B Cosmos-Reason exists. UBR's exact model could not be identified from public sources ([ubrobotics.com](https://ubrobotics.com) is silent).
- Cosmos 3 model sizes, edge-deployability and Jetson latency are not yet known from the sources reviewed.
- The licence terms of Qwen3.5 and Gemma 4 were not verified.

---

## 3. Vision-language-action (VLA) and navigation foundation models — relevance to rover vs humanoid

### Takeaway
Manipulation-centric VLAs (GR00T N1.6, π0.5/π0.7, Gemini Robotics 2, OpenVLA-OFT, SmolVLA) are relevant to the **humanoid**: doors, gates, handles, picking up objects. They still need a separate locomotion or whole-body controller, and most are not cleared for commercial use. For the **wheeled rover**, the relevant learned components are navigation foundation models (NavFoM, NaVILA-style "language → mid-level action → RL locomotion", NoMaD/ViNT/GNM, CityWalker, NWM), or zero-shot agentic VLM navigation (Uni-LaViRA). These should sit *on top of* a classical, verifiable planner and costmap stack, not replace it.

### Cited Findings
**NVIDIA GR00T**
- **GR00T N1** (Mar 2025): dual-system design. System 2 is a VLM (Eagle-2) running at about 10 Hz; System 1 is a diffusion-transformer action head at about 120 Hz. 2.2B parameters; sampling a 16-action chunk takes about 64 ms on an L40 in BF16 — [GR00T N1 arXiv †](https://arxiv.org/abs/2503.14734)
- **GR00T N1.6** (15 Dec 2025): uses an internal NVIDIA Cosmos-2B VLM variant that encodes images at native aspect ratio. The DiT has **32 layers vs 16 in N1.5**. N1.6 removes N1.5's post-VLM 4-layer adapter and unfreezes the top 4 VLM layers. It predicts **state-relative action chunks**. Pretraining ran 300K steps at global batch 16,384; post-training typically takes 10K–30K steps. Added data includes "several thousand hours" of teleop on bimanual YAM, AgiBot Genie-1, simulated Galaxea R1 Pro (BEHAVIOR) and **Unitree G1 whole-body loco-manipulation** — [GR00T N1.6 research page](https://research.nvidia.com/labs/gear/gr00t-n1_6/index.html)
- GR00T-N1.6-3B model card: SigLIP2 vision, flow-matching DiT with AdaLN, per-embodiment MLP action decoders and proprioception encoders, trained jointly with flow-matching and world-modelling objectives. The **licence file is named "NVIDIA-OneWay-Noncommercial-License"**, so commercial use needs checking or a separate agreement — [GR00T-N1.6-3B HF card](https://huggingface.co/nvidia/GR00T-N1.6-3B)
- GR00T N1.5 benchmark on Jetson: 410 (T5000) and 376 (T4000) "tokens/sec" in NVIDIA's table — [T4000 blog](https://developer.nvidia.com/blog/accelerate-ai-inference-for-edge-and-robotics-with-nvidia-jetson-t4000-and-nvidia-jetpack-7-1)

**Physical Intelligence**
- **π0** (Oct 2024): a PaliGemma-3B VLM plus a ~300M flow-matching "action expert" (≈3.3B total), producing action chunks at up to 50 Hz. **π0-FAST** (Jan 2025) replaces flow matching with autoregressive DCT/BPE "FAST" action tokens. **π0.5** (Apr 2025) co-trains on heterogeneous data for open-world generalisation in unseen homes and predicts high-level subtasks before low-level actions. Weights for π0, π0-FAST and π0.5 are in **openpi (Apache-2.0)** — [π0 arXiv †](https://arxiv.org/abs/2410.24164); [FAST arXiv †](https://arxiv.org/abs/2501.09747); [π0.5 arXiv †](https://arxiv.org/abs/2504.16054); [openpi GitHub †](https://github.com/Physical-Intelligence/openpi)
- **π0.7** (16 Apr 2026): a "steerable generalist" with an action expert, a high-level policy and a **world model that generates visual subgoals at inference time**. It is trained with multimodal prompts (language, metadata such as speed and quality, control-modality labels, visual subgoals), which lets it use autonomous and suboptimal episodes. It distils Recap-RL experience (the method behind π*0.6) and matches or exceeds π*0.6 specialists on laundry, espresso and box building. It shows cross-embodiment transfer: laundry folding on a UR5e with no UR5e data, matching first-time expert teleoperators. **No open weights, licence, parameter count or inference speed is stated** — [π0.7 page](https://pi.website/pi07)

**Google DeepMind**
- **Gemini Robotics 2** (30 Jul 2026) is a set of three models: **Gemini Robotics 2** (VLA; whole-body humanoid control on Apptronik Apollo 2; dexterity with the 22-DoF SharpaWave hand), **Gemini Robotics ER 2** (VLM "brain" that plans multi-minute tasks, tracks progress, self-corrects, recognises task start and end, and coordinates multiple robots) and **Gemini Robotics On-Device 2** (local VLA). Reported success rates: Apollo pick from table / floor / shelf 68.4% / 45.7% / 76.3%; Franka Duo pick-and-place 74.2%, precise insertion 89.6%. **ER 2 is available in Google AI Studio**; the VLA and On-Device 2 are early-access / trusted-tester only. Safety: the new **ASIMOV-Agentic** benchmark (refusing unsafe VLA tool calls, predicting feasibility, asking for help); ER 2 can detect nearby humans and bring the robot to a safe stop — [DeepMind blog](https://deepmind.google/blog/gemini-robotics-2-brings-whole-body-intelligence-to-robots/)
- **On-Device 2 model card**: VLA built on on-device Gemma models and Gemini Robotics 1.5 technology. It is evaluated mainly on standing bi-arm manipulation; "mobile or whole-body control is outside its current scope". Data-scaling results: SO101 6.7% → 53.3% (v1: 0 → 6.7%); Dexmate 24.4% → 75.6%. No parameter count or latency is given. The card recommends pairing the VLA with Embodied Reasoning models for high-level safety, plus low-level controllers and hardware functional-safety mechanisms — [On-Device 2 model card](https://deepmind.google/models/model-cards/gemini-robotics-on-device-2/)

**Figure Helix (Feb 2025)**
- System 2 is a 7B VLM at 7–9 Hz; System 1 is an 80M-parameter transformer at 200 Hz. Both run on embedded low-power GPUs onboard. Proprietary — [Figure Helix announcement †](https://www.figure.ai/news/helix)

**Open VLAs**
- **OpenVLA** (2024): 7B (Llama 2 + DINOv2/SigLIP), trained on 970k Open X-Embodiment episodes, +16.5 points absolute over RT-2-X (55B), MIT licence — [OpenVLA arXiv †](https://arxiv.org/abs/2406.09246). **OpenVLA-OFT** (2025): parallel decoding + action chunking + continuous actions; 97.1% average on LIBERO and about 26x higher action throughput — [OpenVLA-OFT arXiv †](https://arxiv.org/abs/2502.19645)
- **SmolVLA** (Hugging Face, Jun 2025): ~450M parameters, trained on community LeRobot datasets, asynchronous inference, Apache-2.0 — [SmolVLA arXiv †](https://arxiv.org/abs/2506.01844)

**Navigation foundation models**
- **NavFoM** — "Embodied Navigation Foundation Model" (arXiv 2509.12129, Sep 2025; listed at ICLR 2026). Cross-embodiment, cross-task, trained on about **8M navigation samples** across **quadrupeds, drones, wheeled robots and vehicles**. Tasks: VLN, object search, target tracking, driving. Uses camera-view and temporal-task identifier tokens and a dynamic token budget. Reports SOTA or competitive results without task-specific fine-tuning, plus real-robot tests. No size or latency on the abstract page — [NavFoM arXiv](https://arxiv.org/abs/2509.12129); [ICLR 2026 proceedings](https://proceedings.iclr.cc/paper_files/paper/2026/hash/ceb45c48e29e7f49b0b47edb98e43691-Abstract-Conference.html)
- **Uni-LaViRA** (arXiv 2605.27582, 26 May 2026): **zero-shot, training-free agentic** navigation. A multimodal LLM outputs a language-level direction plus a pixel-level visual target. It keeps a "TODO-list memory" and uses "second-chance backtrack" error recovery. Tested on wheeled, quadruped, humanoid and UAV platforms. Success rates: R2R-CE 60.7%, RxR-CE 51.3%, HM3D-v2 ObjectNav 77.7%, HM3D-OVON 60.0%, MP3D-EQA 54.7%, OpenUAV 40.0%. It claims to match trained navigation foundation models — [Uni-LaViRA arXiv](https://arxiv.org/abs/2605.27582)
- **NaVILA** (Dec 2024): a legged-robot VLA in which the VLA emits mid-level *language* actions ("move forward 75 cm") executed by an RL visual-locomotion policy — [NaVILA arXiv](https://arxiv.org/html/2412.04453v2) (abstract only seen in search results)
- **Uni-NaVid** (Dec 2024), a video-based VLA unifying several navigation tasks — [Uni-NaVid arXiv †](https://arxiv.org/abs/2412.06224). **NoMaD** (2023; goal-masked diffusion policy for goal-conditioned navigation and exploration) / **ViNT** (2023) / **GNM** (2022) are general visual-navigation models from Berkeley — [NoMaD †](https://arxiv.org/abs/2310.07896); [ViNT †](https://arxiv.org/abs/2306.14846); [GNM †](https://arxiv.org/abs/2210.03370). **CityWalker** (CVPR 2025) learns urban navigation from thousands of hours of web walking videos — [CityWalker †](https://arxiv.org/abs/2411.17820). **NWM** — Navigation World Models (Meta, CVPR 2025) is a ~1B-parameter Conditional Diffusion Transformer that plans by imagining trajectories — [NWM †](https://arxiv.org/abs/2412.03572)
- A late-2026 survey on VLA design, training and deployment exists ("Vision-Language-Action Models: A Life-Cycle Survey…", arXiv 2611.18372); not read — [arXiv](https://arxiv.org/pdf/2611.18372)

### Inferences
- **Wheeled rover (UBR-001):** a manipulation VLA is unnecessary. Keep Nav2-style global and local planning on LiDAR/depth costmaps as the authority. Add (a) VLM-chosen *goals* ("go inspect the gap at fence post 14") resolved to map coordinates, and (b) optionally a NavFoM/NoMaD-style learned local policy for unstructured terrain, run as a proposal that the safety layer filters. Uni-LaViRA shows that a zero-shot "VLM emits direction + pixel target" loop is competitive, so the existing ~4B VLM can serve as a semantic goal selector without training a navigation VLA.
- **Humanoid (Jorge):** GR00T N1.6 (DiT action head, state-relative chunks, G1 loco-manipulation data) is the most Jetson-native option, but the non-commercial licence must be resolved. openpi π0/π0.5 (Apache-2.0) is the commercially cleanest open VLA. Gemini Robotics On-Device 2 is trusted-tester only and explicitly not for whole-body or mobile use. Locomotion should remain a separate RL whole-body controller (as in NaVILA and GR00T's G1 work).
- **Drones:** NavFoM is the only reviewed foundation model trained explicitly across drones and ground robots, which makes it a candidate for a shared fleet navigation backbone (inference).
- The System 1 / System 2 pattern is now universal (GR00T 10/120 Hz; Helix 7–9/200 Hz; Gemini ER 2 + VLA; π0.7 high-level policy + action expert). For patrol, System 2 rates of 0.2–1 Hz are adequate because patrol semantics change slowly.

### Gaps
- No Jetson latency numbers were found for π0.5/π0.7, OpenVLA-OFT, SmolVLA or NavFoM. NavFoM's parameter count and licence were not found.
- No VLA was found that is trained specifically for security patrol behaviours (inspection poses, approach-and-challenge).

---

## 4. World models — anomaly/novelty detection, prediction, planning, data generation

### Takeaway
Generative world models (Cosmos Predict 2.5, Cosmos 3, Genie 3, GAIA-2) are mainly **data-generation and evaluation engines for FSP**, too heavy for on-robot use. Latent predictive models (**V-JEPA 2 / 2-AC**) are the most plausible **on-robot novelty signal**: prediction error in embedding space, without pixel generation. Model-based RL (DreamerV3) is relevant for learning patrol policies in simulation.

### Cited Findings
- **Cosmos-Predict2.5**: 2B and 14B, flow-based. It unifies Text2World, Image2World and Video2World and uses Cosmos-Reason1 as its text encoder. Variants include a 7-camera driving model, 3-camera robotics multiview models and an **action-conditioned robot model**. Trained on ~200M curated clips. PAI-Bench Text2World 0.768 (2B post-trained) and Image2World 0.810. Action-conditioned: 24.95 PSNR / 146 FVD vs 21.14 / 190 for Predict1-7B. NVIDIA Open Model License — [Cosmos-Predict2.5 page](https://research.nvidia.com/labs/cosmos-lab/cosmos-predict2.5)
- **Cosmos 3** (Jun 2026): omnimodal (language/image/video/audio/action) generation and understanding, intended as world simulator plus world-action model; OpenMDW-1.1 — [Cosmos 3 arXiv](https://arxiv.org/abs/2606.02800)
- **V-JEPA 2** (Meta, Jun 2025): self-supervised on >1M hours of internet video. Something-Something v2 77.3 top-1; Epic-Kitchens-100 anticipation 39.7 R@5 (SOTA); aligned with an 8B LLM it reaches PerceptionTest 84.0 and TempCompass 76.9. **V-JEPA 2-AC** is post-trained on <62 h of unlabelled DROID robot video and plans pick-and-place zero-shot on Franka arms in two new labs using image goals, with no task-specific data or reward — [V-JEPA 2 arXiv](https://arxiv.org/abs/2506.09985)
- **Genie 3** (DeepMind, Aug 2025): real-time interactive world model, 720p at 24 fps, consistent for a few minutes; limited research preview, not released — [DeepMind Genie 3 blog †](https://deepmind.google/discover/blog/genie-3-a-new-frontier-for-world-models/)
- **GAIA-2** (Wayve, Mar 2025): controllable multi-camera generative world model for driving — [GAIA-2 arXiv †](https://arxiv.org/abs/2503.20523)
- **DreamerV3** (published in Nature 2025): one fixed hyperparameter set across 150+ tasks; first to collect diamonds in Minecraft from scratch — [DreamerV3 arXiv †](https://arxiv.org/abs/2301.04104)
- π0.7 uses a world model at inference to generate visual subgoals, an example of world models moving into the control loop — [π0.7 page](https://pi.website/pi07)
- GR00T N1.6 is trained jointly with flow-matching and **world-modelling** objectives — [GR00T-N1.6-3B card](https://huggingface.co/nvidia/GR00T-N1.6-3B)

### Inferences
- **On-robot anomaly signal:** run a V-JEPA-2-class encoder/predictor at low rate (e.g. 1–2 Hz per camera on pre-defined viewpoints). Store per-viewpoint, per-time-of-day statistics of embeddings and prediction residuals as the **"map of normal"**. Trigger the VLM only when the residual is out-of-distribution. This avoids pixel generation, which is far beyond the Jetson power budget.
- **FSP data engine:** Cosmos-Predict2.5 (Video2World, multiview, action-conditioned) and Cosmos-Transfer-style conditioning can generate rare security events (fence cutting, climbing, loitering at night, smoke) with physical plausibility, plus long "normal" footage to calibrate false-alarm rates. Cosmos 3 may unify generation and policy evaluation once its edge story is known.
- **Policy learning:** DreamerV3-style latent RL in the FSP simulator suits high-level patrol scheduling (where and when to look). Low-level motion stays classical.

### Gaps
- No published evaluation was found of V-JEPA 2 (or any world model) as a video anomaly detector on UCF-Crime or XD-Violence. No V-JEPA 2 Jetson latency or licence detail was confirmed (the paper page shows CC BY 4.0 for the paper only).
- Cosmos-Predict2.5 generation speed and hardware needs were not stated on the page.

---

## 5. Perception for security (open-vocabulary detection and segmentation, Re-ID and privacy, thermal, VAD, map-of-normal, audio, fusion)

### Takeaway
A 2026 security perception stack is a **cascade**. Fast closed-set real-time detectors (RF-DETR, D-FINE, YOLO family) run on every frame. Open-vocabulary detectors and segmenters (YOLOE / YOLO-World / Grounding DINO 1.5 Edge / NanoOWL; SAM 3 via DART) run on demand. Training-free VLM/CLIP-based VAD with explicit **normal-side modelling** (NOVA: UCF-Crime 89.86 AUC, XD-Violence 95.07 AUC) is now competitive with trained methods and maps directly onto UBR's "map of normal".

### Cited Findings
**Detection and segmentation**
- **RF-DETR** (Roboflow; ICLR 2026; arXiv Nov 2025, revised Feb 2026): NAS-designed real-time DETR. The nano model reaches 48.0 COCO AP, beating D-FINE-nano by 5.3 AP at similar latency. 2x-large is "the first real-time detector to surpass 60 AP on COCO" and beats Grounding DINO-tiny by 1.2 AP on Roboflow100-VL while running 20x faster. Code at github.com/roboflow/rf-detr — [RF-DETR arXiv](https://arxiv.org/abs/2511.09554)
- **D-FINE** (2024): D-FINE-L 54.0 AP at 124 FPS and D-FINE-X 55.8 AP at 78 FPS on a T4; Apache-2.0 — [D-FINE arXiv †](https://arxiv.org/abs/2410.13842)
- **SAM 3** (Meta, Nov 2025): "promptable concept segmentation" from text or exemplars — [SAM 3 arXiv †](https://arxiv.org/abs/2511.16719). **DART** (arXiv 2603.11441, Mar 2026) makes SAM 3 a real-time multi-class detector without retraining. Because SAM 3's ViT-H/14 backbone (439M) is prompt-independent, one backbone pass is shared across classes. It adds batched decoding and TensorRT FP16. Results: 15.8 FPS with 4 classes at 1008x1008 on an RTX 4080 (5.6x to 25x faster than per-class SAM 3 as classes grow from 3 to 80); 55.8 COCO AP; a distilled adapter reaches a 13.9 ms backbone time at 38.7 AP — [DART arXiv](https://arxiv.org/abs/2603.11441)
- **SAM 2** (2024): streaming-memory video segmentation, Apache-2.0 — [SAM 2 arXiv †](https://arxiv.org/abs/2408.00714)
- **Grounding DINO 1.5** (2024): Pro reaches 54.3 AP COCO zero-shot. Edge runs at 75.2 FPS with TensorRT and 36.2 AP on LVIS-minival. Available through IDEA's API only, not open weights — [Grounding DINO 1.5 arXiv †](https://arxiv.org/abs/2405.10300). **YOLO-World** (2024): 35.4 AP on LVIS at 52 FPS on a V100 — [YOLO-World arXiv †](https://arxiv.org/abs/2401.17270). **YOLOE** (2025): text, visual or prompt-free open-set detection and segmentation; YOLOE-v8-S is +3.5 AP over YOLO-Worldv2-S on LVIS with 3x less training cost and 1.4x faster inference — [YOLOE arXiv †](https://arxiv.org/abs/2503.07465). **OWLv2** (2023) / NVIDIA **NanoOWL** (TensorRT OWL-ViT for Jetson) — [OWLv2 arXiv †](https://arxiv.org/abs/2306.09683); [NanoOWL GitHub †](https://github.com/NVIDIA-AI-IOT/nanoowl)
- A 2025 systematic study of the accuracy/latency trade-off of real-time open-vocabulary perception for mobile robots on edge devices exists (Frontiers in Robotics and AI), but it was **blocked by a CAPTCHA** and not read — [Frontiers article](https://www.frontiersin.org/journals/robotics-and-ai/articles/10.3389/frobt.2025.1693988/full)

**Video anomaly detection (VAD)**
- **NOVA** (arXiv 2609.06360, 6 Sep 2026): training-free zero-shot VAD that strengthens the *normal side*. "Normality-aware prompts" remove anomaly-adjacent verbs and bias toward static scenes. A "Visual Normality Anchor" is built from the first frames of each video as a scene-specific normal reference. Results: **UCF-Crime 89.86% AUC; XD-Violence 95.07% AUC / 84.82% AP**, SOTA among training-free zero-shot methods — [NOVA arXiv](https://arxiv.org/abs/2609.06360)
- The training-free VLM-VAD line in 2025–2026 includes: LAVAD (CVPR 2024, LLM-based, training-free) — [arXiv](https://arxiv.org/html/2404.01014v1); EventVAD (Apr 2025) — [arXiv](https://arxiv.org/pdf/2504.13092); fine-grained prompting of VLMs for VAD (Oct 2025) — [arXiv](https://arxiv.org/pdf/2510.02155); Geometry-Aware Semantic Reasoning (Mar 2026) — [arXiv](https://arxiv.org/pdf/2603.13374); CoReVAD contextual reasoning (May 2026) — [arXiv](https://arxiv.org/pdf/2605.23116); MoG-VLM, motion-guided **efficient** VLM VAD (Oct 2026) — [arXiv](https://arxiv.org/pdf/2610.31478); anomaly-guided observation with two-level semantic feedback (Oct 2026) — [arXiv](https://arxiv.org/pdf/2610.16324); VIDE, visual intrinsic distribution estimation (Nov 2026) — [arXiv](https://arxiv.org/pdf/2611.32138). (Titles and dates from search results only; their numbers were not read.)
- Holmes-VAD (2024; multimodal-LLM VAD with the VAD-Instruct50k dataset, explainable outputs) — [Holmes-VAD arXiv †](https://arxiv.org/abs/2406.12235); VERA (2024/25; verbalised learning that adapts a frozen VLM to VAD) — [VERA arXiv †](https://arxiv.org/abs/2412.01095)

**Memory, map-of-normal and 3D**
- NVIDIA's **VSS (Video Search and Summarization) blueprint** is the referenced pipeline for Cosmos-Reason2 video-analytics agents, including root-cause analysis — [Cosmos-Reason2-8B card](https://huggingface.co/nvidia/Cosmos-Reason2-8B)
- **ReMEmbR** (NVIDIA, 2024): long-horizon robot memory that stores timestamped, positioned VLM captions in a vector DB and answers spatial and temporal questions — [ReMEmbR arXiv †](https://arxiv.org/abs/2409.13682). **ConceptGraphs** (2023): open-vocabulary 3D scene graphs — [ConceptGraphs arXiv †](https://arxiv.org/abs/2309.16650)
- **BEVFusion** (MIT, 2022): camera+LiDAR fusion in bird's-eye view; +1.3 mAP/NDS on nuScenes detection and +13.6 mIoU on BEV map segmentation at 1.9x lower compute — [BEVFusion arXiv †](https://arxiv.org/abs/2205.13542)

**Audio**
- **PANNs** (2019; CNN14 AudioSet mAP 0.431) — [PANNs arXiv †](https://arxiv.org/abs/1912.10211); **BEATs** (Microsoft, 2022; audio tokeniser pretraining, SOTA on AudioSet at release) — [BEATs arXiv †](https://arxiv.org/abs/2212.09058); **CLAP** (LAION, 2022; zero-shot text-audio classification, useful for open-vocabulary sounds like "glass breaking" or "angle grinder") — [LAION-CLAP arXiv †](https://arxiv.org/abs/2211.06687). Phi-4-multimodal and Gemma 3n take audio natively (see §2).

**Speech**
- Kokoro 82M TTS runs at 1,100 tok/s on T4000 and 900 on T5000 — [T4000 blog](https://developer.nvidia.com/blog/accelerate-ai-inference-for-edge-and-robotics-with-nvidia-jetson-t4000-and-nvidia-jetpack-7-1)

### Inferences
- NOVA's "visual normality anchor" is per-video, built from initial frames. UBR's "map of normal" generalises this to **per-location, per-time-of-day anchors accumulated across patrols**, which should be strictly stronger. FSP should test it on repeated passes of the same waypoints under changing lighting and weather.
- SAM 3 is too heavy for continuous use on Jetson (a 439M backbone at 1008 px). Use DART-style shared-backbone batching on Thor for *verification* crops only, and RF-DETR-nano/small or YOLOE for continuous detection.
- Licences are a real constraint. Grounding DINO 1.5/1.6 is API-only, which conflicts with UBR's "no cloud" stance. Ultralytics-based YOLO/YOLOE builds are AGPL-3.0 (†) and need a commercial licence. RF-DETR and D-FINE (Apache-2.0 †) and SAM 2 (Apache-2.0 †) are the safer bases.
- Privacy: run face and licence-plate blurring on device *before* storage or uplink. A small closed-set detector (person-head and plate classes) on every saved frame is cheap compared with the VLM.

### Gaps
- I did not find 2026 primary numbers for person or vehicle re-identification on edge hardware, thermal-specific detectors (FLIR ADAS / LLVIP / KAIST-trained models), 3D scene change detection, or 3D occupancy networks on Jetson. These need a separate search.
- No Jetson FPS for RF-DETR, YOLOE or DART was found. The open-vocabulary-on-edge study was not accessible.
- The SAM 3 licence terms were not verified.

---

## 6. System architecture patterns (fast/slow split, event-triggered VLM, cascades, memory, multi-robot, power, safety)

### Takeaway
The converged 2025–2026 pattern is hierarchical. A fast reflexive layer (detectors and controllers at 10–200 Hz) is gated by cheap novelty signals. It triggers a slow reasoning VLM (0.1–10 Hz) that writes structured events into a long-term spatio-temporal memory. All of this is wrapped by non-learned safety layers, and vendors now explicitly recommend hardware functional safety plus an embodied-reasoning supervisor around VLAs.

### Cited Findings
- Dual-system rates in production-class robot models: GR00T N1 10 Hz VLM / 120 Hz DiT — [GR00T N1 †](https://arxiv.org/abs/2503.14734); Helix 7–9 Hz / 200 Hz — [Helix †](https://www.figure.ai/news/helix); Gemini Robotics ER 2 as high-level "brain" coordinating a VLA and multiple robots — [DeepMind blog](https://deepmind.google/blog/gemini-robotics-2-brings-whole-body-intelligence-to-robots/); π0.7 high-level policy + world-model subgoals + action expert — [π0.7 page](https://pi.website/pi07)
- Safety around learned policies: the Gemini Robotics On-Device 2 card recommends pairing the VLA with an Embodied Reasoning model for high-level safety, plus "low-level controllers and hardware functional safety mechanisms". It tracked collision rates, motion quality and OOD robustness in red-teaming — [On-Device 2 card](https://deepmind.google/models/model-cards/gemini-robotics-on-device-2/). The ASIMOV-Agentic benchmark tests whether the reasoner refuses unsafe VLA tool calls and asks for help when uncertain; ER 2 can detect nearby humans and command a safe stop — [DeepMind blog](https://deepmind.google/blog/gemini-robotics-2-brings-whole-body-intelligence-to-robots/)
- Agentic memory and recovery patterns for navigation (TODO-list memory, second-chance backtracking) — [Uni-LaViRA](https://arxiv.org/abs/2605.27582)
- Multi-robot: Gemini Robotics 2 demonstrates different robot types communicating and cooperating — [DeepMind blog](https://deepmind.google/blog/gemini-robotics-2-brings-whole-body-intelligence-to-robots/). UBR Station coordinates multi-vendor ground, air and humanoid robots under one operator, and UBR reports fleet coordination without GPS or networks (first place, Tekever track, EUDIS Defence Hackathon 2026) — [ubrobotics.com](https://ubrobotics.com)
- Multi-camera hardware: Thor ingests up to 20 cameras via HSB — [Thor page](https://www.nvidia.com/en-us/autonomous-machines/embedded-systems/jetson-thor/); MIG partitions (10 TPCs on T5000, 6 on T4000) allow hard GPU isolation between workloads — [T4000 blog](https://developer.nvidia.com/blog/accelerate-ai-inference-for-edge-and-robotics-with-nvidia-jetson-t4000-and-nvidia-jetpack-7-1)
- Memory for video agents: ReMEmbR's caption + vector-DB design — [ReMEmbR †](https://arxiv.org/abs/2409.13682); NVIDIA VSS blueprint — [Cosmos-Reason2-8B card](https://huggingface.co/nvidia/Cosmos-Reason2-8B)

### Inferences
- **Use MIG on Thor** to isolate the safety-relevant perception slice (e.g. 2–4 TPCs reserved for detection and obstacle perception) from the VLM slice. A VLM spike then cannot starve obstacle detection. This is a design proposal, not a vendor-documented patrol practice.
- **Event-triggered VLM calls beat continuous captioning.** At ~0.8 s per 60-token caption on Thor (§1), continuous captioning of even 4 cameras would saturate the decoder. Triggering on detector events, map-of-normal residuals, audio events or operator queries keeps the VLM at <20–30% duty.
- Safety must be **outside** the learned stack. Use a certified safety-rated LiDAR with protective fields, an e-stop chain, speed and separation monitoring, geofences on an independent MCU, and a watchdog that brakes if the Brain's heartbeat or the VLA output stream stalls. Relevant standards to check (not verified here): ISO 13482, ISO 3691-4, ISO 13849 / IEC 61508.

### Gaps
- No published patrol-robot power-budget breakdown (W per module) was found. No primary source was found on multi-robot shared "map of normal" fusion or on certified-stop architectures specifically for VLA-driven mobile robots.

---

## Implications for FSP and UBR

### A. Reference autonomy architecture (proposal; numbers are design targets derived from the cited benchmarks)

| Layer | Runs on | Model(s) | Rate | Budget / notes |
|---|---|---|---|---|
| **L0 Safety (non-learned)** | Safety MCU / safety PLC + safety LiDAR | Protective fields, e-stop, speed & separation, geofence polygons, heartbeat watchdog, comms-loss behaviour | 100 Hz–1 kHz | Independent of the Jetson. Always wins arbitration. Logs every intervention. |
| **L1 Reflex perception** | Jetson GPU (MIG slice A) + PVA/NVENC | RF-DETR-nano/small or D-FINE-S (person, vehicle, animal, drone, bag, ladder); thermal detector (fine-tuned on FLIR/LLVIP-style data); tracker; LiDAR clustering / occupancy; on-device face and plate blur | 10–30 Hz per camera | Target <30 ms per frame. Apache-licensed detectors preferred. |
| **L1 Audio** | CPU/GPU | PANNs/BEATs classifier + CLAP for open-vocabulary sounds | 1–2 Hz windows | Triggers for glass break, grinder, shouting, engines, drone rotors. |
| **L1 Map-of-normal** | GPU | Per-waypoint, per-time-bin embedding statistics (SigLIP/CLIP or V-JEPA-2-class features), LiDAR/occupancy diff vs reference map, NOVA-style normality anchors | 0.5–2 Hz at waypoints | Outputs a novelty score and diff masks. Its main job is to gate L2/L3. |
| **L2 Open-vocab verify** | GPU (on demand) | YOLOE / NanoOWL; SAM 3 via DART-style batching on Thor only | On trigger, ≤2 Hz | Confirms "cut fence", "open gate", "person on roof" before escalation. |
| **L3 Reasoning VLM (System 2)** | GPU (MIG slice B) | Rover: Cosmos-Reason2-2B or Qwen3-VL/3.5-4B (NVFP4 on T4000/T5000; INT4 AWQ on Orin). Humanoid: Cosmos-Reason2-8B NVFP4 | Event-triggered, typically 0.1–1 Hz | Input: 4 fps clip (2–4 s) + detector boxes + map-of-normal context + zone rules. Output: JSON {event_type, description ≤60 tokens, confidence, evidence boxes, recommended_action}. Expected ≈0.6–1.0 s on Thor, ≈1.2 s on AGX Orin, ≈2 s on Orin NX (from §1). |
| **L3 Speech** | CPU/GPU | Kokoro-82M TTS (≈1,000 tok/s on Thor); ASR model to be chosen | On demand | Challenge and announce scripts are templated and checked by rules before they are spoken. |
| **L4 Navigation** | CPU + GPU | Classical global/local planner on costmaps (authority). VLM chooses semantic goals (Uni-LaViRA pattern). Optional NavFoM/NoMaD local policy as a proposal | Planner 10–20 Hz; goal selection on event | Learned proposals pass through the L0 envelope. |
| **L4 Humanoid action** | T5000 | GR00T N1.6 (licence permitting) or openpi π0/π0.5 (Apache-2.0) for manipulation; separate RL whole-body locomotion controller | VLA chunks at ~10 Hz planning, ≥100 Hz execution | Action outputs pass through joint, force and workspace limits. |
| **L5 Station / off-robot** | Station GPU or DGX | Cosmos-Reason2-32B for re-analysis, shift summaries and teacher labels; fleet map-of-normal aggregation; ReMEmbR/VSS-style searchable memory; scene graph | Minutes | Distils improvements back into the L3 edge model. |

Hardware mapping:
- **T4000 (40–70 W, 64 GB)** for the rover. Decode is ≥82% of T5000 speed for most models because bandwidth is identical.
- **T5000 (≤130 W, 128 GB)** for the humanoid, which runs VLA + 8B VLM + perception concurrently.
- **Orin NX / Orin Nano Super** for drones and fence nodes, running only L1 detectors and a ≤2B VLM (~1.2 s per caption on Orin NX).

Budget rule of thumb:
- Keep L3 VLM duty below ~25% of GPU time and short outputs (≤60 tokens).
- Use batch-8 inference on Thor to serve multi-camera or queued triggers (Qwen3-VL-4B NVFP4: 358 tok/s aggregate).
- Measure power per layer on hardware, since no published patrol breakdown exists.

Licence checklist:
- Cosmos-Reason2: commercial OK, but guardrail-removal clause and attribution required.
- Cosmos 3: OpenMDW-1.1.
- Qwen3-VL: Apache-2.0 †.
- GR00T N1.6: non-commercial licence file name, so verify.
- openpi: Apache-2.0 †.
- Gemini Robotics On-Device 2: trusted testers only.
- Grounding DINO 1.5: API only.
- Ultralytics YOLO/YOLOE: AGPL †.
- RF-DETR / D-FINE: Apache †.

### B. What the FSP simulator must emit

1. **Time-synchronised multi-sensor streams** with calibration: RGB (several cameras), depth, **thermal** (with realistic NETD noise and day/night contrast inversion), LiDAR point clouds, multichannel audio, RF/radio events, IMU/odometry/GNSS. It also needs **GNSS and RF denial modes**, because UBR claims operation under jamming ([ubrobotics.com](https://ubrobotics.com)).
2. **Repeated "normal" patrols** of the same routes across time of day, weather, season, lighting and benign activity (staff, deliveries, animals, wind-blown debris, vegetation). These build and stress the map-of-normal and measure false-alarm rates.
3. **Ground-truth event annotations**: class, onset and offset timestamps, actors, 2D/3D boxes, segmentation masks, and the *reference natural-language description*. These let FSP score caption faithfulness and hallucination.
4. **Rare and adversarial events**: intrusion, fence cutting or climbing, tailgating, loitering, unattended objects, vehicle at a closed gate, drone overflight, smoke or fire, sensor tampering (covered or blinded camera, spoofed RF), plus near-miss distractors. Video world models (Cosmos-Predict2.5 Video2World / action-conditioned; Cosmos 3) can scale photoreal variants.
5. **Training-ready exports**: LeRobot or MCAP/ROS 2 bag episodes with actions for VLA fine-tuning; 4 fps clip + JSON event pairs for VLM SFT and RL (the Cosmos-Reason recipe is SFT then RL — [Cosmos-Reason1](https://arxiv.org/abs/2503.15558)); and "normal-only" sets for NOVA-style normal-side calibration.

### C. What the FSP simulator must measure

1. **Detection:** precision and recall per event class; **time-to-detect** (event onset → alert); **false alarms per patrol-hour and per km**.
2. **VLM quality:** caption faithfulness (entity, attribute and time accuracy vs GT), hallucination rate, and **confidence calibration** (ECE / reliability diagrams on the emitted confidence). Track the Cosmos-Reason2 March-2026 "reduced hallucinations" claim on UBR data.
3. **Compute in the loop:** HIL on real T4000/T5000/Orin. Log every VLM call (trigger reason, input tokens, output tokens, ViT, prefill and decode ms), GPU duty per MIG slice, power (W) and energy per km. Verify that L1 latency SLOs hold while L3 runs.
4. **Map-of-normal robustness:** novelty-score drift over days, lighting and weather; AUC of the novelty score vs GT anomalies. Benchmark against published VAD numbers (NOVA UCF-Crime 89.86 / XD-Violence 95.07 AUC) as a sanity anchor.
5. **Navigation and coverage:** revisit interval per zone, coverage %, path efficiency, recovery after blocked routes or GNSS loss, and behaviour on comms loss.
6. **Safety:** minimum human separation, geofence breaches (must be 0), count and reason of L0 overrides, VLA command rejections, and ASIMOV-style tests that unsafe or impossible instructions are refused or escalated ([DeepMind blog](https://deepmind.google/blog/gemini-robotics-2-brings-whole-body-intelligence-to-robots/)).
7. **Fleet:** handoff of a tracked intruder between rover, drone and humanoid; consistency of the shared map of normal; operator workload (alerts per operator-hour).
