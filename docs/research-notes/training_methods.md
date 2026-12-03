# Training methods and data flywheels for physical-AI patrol robots (state as of Dec 2026)

Scope note: covers the FSP <-> UBR loop: patrol events, operator labels, twin rebuild plus domain randomisation, teacher labelling, on-site post-training of a ~4B VLM student, closed-loop regression in the twin, signed staged rollout, optional federation. Sources are 2025–2026 unless flagged. About 55 search/fetch calls were made. Most vendor figures (NVIDIA, Physical Intelligence) are self-reported and not independently replicated.

Context on the UBR model: I found no public source on UB Robotics (ubrobotics.com) models or hardware. Searches returned only generic Jetson/VLM material, so the "~4B Cosmos-based VLM" claim is unverified. Relevant reference points:
- The Cosmos Reason 2 family is 2B, 8B and 32B, post-trained from Qwen3-VL. No 4B variant is listed — [Cosmos-Reason2-8B card](https://huggingface.co/nvidia/Cosmos-Reason2-8B).
- Cosmos 3 (May 31 2026) comes as Nano (16B, workstation GPUs such as RTX PRO 6000) and Super (64B, datacentre) — [NVIDIA Cosmos 3 blog](https://developer.nvidia.com/blog/develop-physical-ai-reasoning-world-and-action-models-with-nvidia-cosmos-3).
- GR00T N1.6 is ~3B and uses an "internal NVIDIA Cosmos-2B VLM variant" — [GR00T N1.6](https://research.nvidia.com/labs/gear/gr00t-n1_6/index.html).
- GR00T N1.7 is described as 3.1B with a Cosmos-Reason2 backbone and a DiT action head — [DECENT-VLA, arXiv 2609.22973](https://arxiv.org/pdf/2609.22973).

A "~4B Cosmos-based" model is therefore most plausibly a Cosmos-Reason2-2B/GR00T-style derivative or a custom quantised model. Confirm this with UBR before choosing the training stack.

---

## 1. Post-training small VLMs for embodied/physical reasoning (SFT, DPO, RLVR; data sizes; compute; what fits on-site)

### Takeaway
The dominant 2025–26 recipe for physical-reasoning VLMs is large-scale SFT followed by a small RL stage. The RL stage uses GRPO-family algorithms with rule-checkable rewards (multiple-choice answers, point-in-mask, sim success). NVIDIA reports roughly +10% from physical-AI SFT and about +5% more from RL on Cosmos Reason. RL needs far fewer samples than SFT (tens of thousands vs millions) and forgets less. For a single site, SFT/LoRA of a 2–8B model on a few thousand labelled clips takes hours on one 8-GPU node. GRPO is about an order of magnitude more expensive, at hundreds of GPU-hours for a 3B model.

### Cited Findings
**Cosmos Reason (NVIDIA)**
- Cosmos-Reason1-7B is post-trained from Qwen2.5-VL. Cosmos-Reason1-56B uses an InternViT-300M encoder and a Nemotron-H hybrid Mamba-Transformer LLM — [Cosmos-Reason1 paper](https://arxiv.org/html/2503.15558).
- Cosmos-Reason1 SFT data: about 1.81M "understanding" plus 1.93M "reasoning" samples, which the paper calls "around 4M annotations". Sources span common-sense VQA (1.2M MCQ understanding, 605K MCQ reasoning), embodied data (BridgeData V2, RoboVQA 218.5K/920K, AgiBot, HoloAssist, AV) and intuitive physics (spatial puzzles, arrow-of-time, object permanence). The 7B SFT ran 12.5K iterations with cosine LR from 1e-5 to 1e-6 — [Cosmos-Reason1](https://arxiv.org/html/2503.15558).
- Cosmos-Reason1 RL used GRPO with rule-based, verifiable MCQ rewards on only 30,304 samples. Of these, 24,079 are intuitive-physics items that can be generated automatically (puzzles 3,998, arrow-of-time 9,994, object permanence 10,087), and only about 200–250 per embodied source. NVIDIA's asynchronous RL framework claims ~160% training-efficiency gain over colocated frameworks — [Cosmos-Reason1](https://arxiv.org/html/2503.15558).
- NVIDIA reports that physical-AI fine-tuning lifts the base model by over 10%, RL adds about another 5%, and the average across robotics/AV benchmarks is 65.7. The same post lists DGX Spark, RTX PRO 6000, H100 and GB200 as post-training targets, and the `cosmos-curate` tool for filtering, critiquing and annotating training data — [NVIDIA blog, post-training Cosmos Reason](https://developer.nvidia.com/blog/maximize-robotics-performance-by-post-training-nvidia-cosmos-reason).
- Cosmos-Reason2-8B (released Dec 19 2025, updated Mar 10 2026) is post-trained from Qwen3-VL-8B-Instruct. Vendor-reported scores against the base model: Smart Spaces 69.96 vs 42.66, Self-Driving 67.85 vs 46.38, Robotics 56.90 vs 53.08. The base still wins on BlinkSpatial and Where2Place. Inference needs at least 32 GB of GPU memory, only BF16 was tested, and video should be fed at fps=4 with a think/answer format — [Cosmos-Reason2-8B card](https://huggingface.co/nvidia/Cosmos-Reason2-8B).
- **Cosmos Cookbook recipe (Reason 2, intelligent transportation)**:
  - Data: SFT only on 341 videos / 5.6k MCQ pairs, validated on 171 videos / 2.6k MCQs.
  - Settings: LR 2e-5, cosine schedule, 3 epochs, batch 32.
  - Compute: one node of 8×A100, taking 1h16m at 8 frames (~3k vision tokens) or ~4h at ~8k tokens.
  - Result: 93.65% validation accuracy, already above 92% after 1 epoch.
  - Caveats: the 8k-token variant overfit; the sample config points to Cosmos-Reason2-2B although the text says 8B.
  - Deployment: the LLM part can be quantised to FP8, with a re-check of accuracy advised after quantisation — [Cosmos Cookbook ITS recipe](https://nvidia-cosmos.github.io/cosmos-cookbook/recipes/post_training/reason2/intelligent-transportation/post_training.html).

**Robotics VLMs trained with RL-from-verifiable-rewards**
- **Embodied-R1** (ICLR 2026):
  - Model: Qwen2.5-VL-3B.
  - Training: two-stage GRPO reinforcement fine-tuning. Stage 1 is Embodied-Spatial-84K plus a ViRL 18K subset for 2 epochs. Stage 2 is Embodied-Points-200K for 1 epoch.
  - Rewards: weighted sums of format, MCQ accuracy, point-in-mask, a dense distance term, trace RMSE and an Isaac Gym environment reward.
  - GRPO settings: 8 samples per prompt, KL 1e-2, global batch 128, LR 1e-6.
  - Compute: 8×A100-40GB at roughly 48 h per phase.
  - Results: 56.2% on SimplerEnv WidowX, 87.5% zero-shot real xArm success over 8 tasks, and 83% under combined visual disturbances.
  - RL vs SFT ablation: RL-with-thinking scored 65.50 (Where2Place) and 65.39 (VABench-P), against 41.25 and 47.67 for SFT-with-thinking — [Embodied-R1](https://arxiv.org/html/2508.13998v1).
- RoboBrain 2.0 (BAAI, Jul–Sep 2025) ships 7B and 32B models with "multi-stage training strategies". Stage and data details were not on the abstract page — [RoboBrain 2.0](https://arxiv.org/abs/2507.02029).

**Algorithms and tooling**
- Hugging Face TRL's GRPOTrainer offers these loss types:
  - default GRPO with per-sequence normalisation;
  - `dapo` (token-level normalisation across the group, which reduces length bias);
  - `dr_grpo` (constant normaliser that removes length bias);
  - `sapo` (soft gating).
- Other TRL GRPO details: the default KL `beta` is 0.0; vLLM runs either colocated (shared GPU) or as a separate server; `vllm_enable_sleep_mode` offloads weights during the optimiser step. TRL also has RLOO and DPO trainers. ZeRO-3 is advised for models of 70B and up — [TRL GRPO docs](https://huggingface.co/docs/trl/main/en/grpo_trainer).
- SimpleVLA-RL's GRPO modifications for long-horizon robot rollouts: no KL term (so no reference model), dynamic sampling that drops all-success and all-fail groups, clip-higher [0.8, 1.28], rollout temperature 1.6, group size 8, LR 5e-6 — [SimpleVLA-RL](https://arxiv.org/html/2509.09674v1).

**On-site hardware data points**
- DGX Spark, as reported by NVIDIA (Oct 2025), using sequence length 2048 and text only:
  - Llama 3.2 3B full fine-tune at 13,520 tok/s.
  - Llama 3.1 8B LoRA at 6,970 tok/s.
  - Llama 3.3 70B QLoRA at 760 tok/s.
  - The prose quotes much higher figures (82,739, 53,658 and 5,079 tok/s) that contradict the table; no VLM fine-tuning benchmark is given — [NVIDIA DGX Spark blog](https://developer.nvidia.com/blog/how-nvidia-dgx-sparks-performance-enables-intensive-ai-tasks).
- Cosmos 3 Nano (16B) targets RTX PRO 6000-class workstation GPUs. NVFP4 checkpoints give up to 2× speed-up — [Cosmos 3 blog](https://developer.nvidia.com/blog/develop-physical-ai-reasoning-world-and-action-models-with-nvidia-cosmos-3).

### Inferences
- A site's confirm/dismiss labels are natively verifiable rewards. "Is this a real intrusion? A/B" and "which category?" are MCQ-style, exactly the reward type Cosmos-Reason1 used for GRPO. A few thousand labelled events per site is in the same range as the Cosmos-Reason1 RL set (30k total, about 200–250 per embodied source) and the ITS SFT set (5.6k MCQs). Sizes beyond that need evidence.
- Compute estimate for SFT at ITS-recipe scale: 5.6k clips × 3 epochs ≈ 10 A100-GPU-hours, the same order as a single RTX PRO 6000 or DGX Spark overnight run. The DGX Spark estimate is an extrapolation from text-only throughput: ~50M tokens at 3k vision tokens/sample and ~7k tok/s for 8B LoRA gives about 2 h. VLM data loading and vision-encoder cost will make the real figure higher; treat it as a lower bound.
- Compute estimate for GRPO: about 8 rollouts per prompt and long reasoning traces put a 3B model at hundreds of A100-hours (Embodied-R1: ~2 × 48 h × 8 GPUs ≈ 770 GPU-h). That exceeds a nightly budget on a 1–2 GPU site server. Run GRPO weekly or centrally on non-raw derived data, or restrict it to short answers with a reasoning budget.
- LoRA vs full fine-tune: none of the fetched VLM recipes reports a head-to-head. Cosmos and Embodied-R1 used full-parameter training on 8 GPUs. LoRA is the practical on-site choice for memory and because per-site adapters make continual learning, rollback and federation simpler (see Q5 and Q6).
- DPO fits naturally where operators prefer one VLM explanation over another, for example when hallucinated objects are dismissed. I found no 2025–26 patrol or robotics paper quantifying DPO against GRPO for this, so for binary-verifiable labels GRPO/DAPO is better supported by the evidence gathered.

### Gaps
- No public evidence that UBR's model is Cosmos-derived, or of its exact size.
- No GPU-hour figures for Cosmos-Reason1/2 full training, and no Cosmos Reason RL algorithm hyperparameters (group size, KL).
- VLM-R1 and RoboBrain 2.0 stage details were not retrieved.
- No measured LoRA vs full-fine-tune comparison for physical-reasoning VLMs, and no DGX Spark VLM fine-tuning benchmark.

---

## 2. Teacher–student distillation and auto-labelling

### Takeaway
In practice VLM distillation is mostly sequence-level: the teacher writes labels, answers or rationales, and the student is fine-tuned with SFT, optionally plus RL. NVIDIA's flywheel blueprint got a 1B student to 98% of a 70B teacher on a narrow task using only teacher outputs. Two cautions apply. A bigger teacher does not reliably give a better student in multimodal settings. And alert-verification pipelines that pair an open-vocabulary detector with a VLM verifier (NVIDIA VSS) provide the auto-labelling scaffold but do not ship a feedback/fine-tune loop.

### Cited Findings
- **NVIDIA Data Flywheel Blueprint**:
  - Pipeline: teacher (70B NIM) logs, then Elasticsearch, then tagging by `workload_id`, deduplication, train/eval splits "without external ground-truth labels", LoRA SFT via NeMo Customizer, then base, in-context and customised evaluations scored by LLM-as-judge (NeMo Evaluator).
  - Promotion: developers review results before promoting a model.
  - Result: a Llama-3.2-1B LoRA reached 98% of Llama-3.3-70B tool-calling accuracy and needs 1 GPU to serve instead of 2.
  - Data: the traffic was synthetic, and data volumes are not stated — [NVIDIA blog, data flywheel blueprint](https://developer.nvidia.com/blog/build-efficient-ai-agents-through-model-distillation-with-nvidias-data-flywheel-blueprint).
- **NVIDIA VSS 3.1 alert verification**:
  - Upstream, real-time CV runs Grounding DINO, and Behavior Analytics raises candidate alerts.
  - A VLM (default "Cosmos3 Nano Reasoner"; Super has been tested on RTX PRO 6000/H100) reviews each alert clip and maps raw A/B or Yes/No outputs to `confirmed` / `rejected`. Outputs that fail schema validation are stored as `verification-failed`.
  - Customisation is limited to prompts and parsers; no fine-tuning feedback loop is described for verification.
  - Adaptive EVS cut VLM latency by about 20% for about 1% accuracy loss on a warehouse set — [NVIDIA VSS alert verification docs](https://docs.nvidia.com/vss/3.1.0/agent-workflow-alert-verification.html).
- "When better teachers don't make better students" (Nov 2025) distilled CLIP-style encoders into tiny ViTs used inside TinyLLaVA/Bunny:
  - Student multimodal averages were flat across teachers: 30.95 from CLIP-ViT-B, 30.29 from CLIP-ViT-L, 30.41 from SigLIP.
  - Student–teacher representation alignment (CKA) was lower for larger teachers (0.793 vs 0.702 on CV-Bench 2D).
  - Longer KD raised ImageNet accuracy but not VQA scores.
  - Scope: feature-level encoder KD, not sequence-level VLM distillation — [arXiv 2511.17886](https://arxiv.org/html/2511.17886v1).
- The SimpleVLA-RL sim-to-real result came from simulation demos alone: 1,000 sim trajectories per task and no real demos, then RL. Real-world success rose from 17.5% to 38.5% over 4 tasks × 50 trials — [SimpleVLA-RL](https://arxiv.org/html/2509.09674v1).
- Auto-labelling tooling exists in open source. Autodistill chains foundation models (Grounding DINO, SAM) to label data for small target models such as YOLO; found via search, results not verified — [autodistill GitHub](https://github.com/autodistill/autodistill).

### Inferences
- For FSP, the "teacher" should be a verifier plus rationale generator: for example Cosmos 3 Super/Nano, or Cosmos-Reason2-32B, run on the site server. It should produce (a) a verdict, (b) a structured rationale, (c) a calibrated confidence, and (d) grounding (boxes/points). The student is then trained on the operator label as ground truth, with teacher rationales used only where they agree with the operator. Training on teacher rationales that contradict the operator teaches the student to hallucinate justifications.
- Logit-level KD needs teacher and student to share a tokenizer and vision tokenisation. That holds only if both are from the same family (e.g., Qwen3-VL-based Cosmos-Reason2-2B/8B/32B). It is a concrete argument for choosing a same-family teacher.
- Teacher-only labels (as in the flywheel blueprint) are acceptable for unlabelled bulk footage such as routine patrol frames. Operator labels must override teacher labels, and teacher–operator disagreement rates should be logged as a teacher-quality metric.
- Bigger is not automatically better as a teacher. Pick the teacher by measured student gain on the site validation set, not by teacher benchmark score.

### Gaps
- No 2025–26 paper found that directly compares logit vs sequence-level vs rationale distillation for VLMs in the 2–8B range on embodied tasks.
- No published false-positive-reduction figures for VSS alert verification or comparable security VLM verifiers.
- No numbers on auto-label precision for security classes (person/vehicle/intrusion at night).

---

## 3. Imitation learning and RL for navigation/locomotion/manipulation in sim; wheeled rover vs humanoid

### Takeaway
Current practice for locomotion and navigation is: imitation or teleop pre-training, then RL in parallel sim (Isaac Lab), with residual or delta-action corrections for sim-to-real, then distillation into a deployable policy. For VLAs, outcome-reward RL (SimpleVLA-RL, π*0.6 RECAP) recovers large gains from few demos, and RECAP folds human corrections into training. For a wheeled patrol rover, the learnable parts are mostly perception, alert reasoning and possibly a navigation policy. A humanoid adds a separate locomotion/whole-body RL stack that the VLM alert loop does not train.

### Cited Findings
- **COMPASS (NVIDIA, 2025)**:
  - Stages: X-Mobility imitation learning on a wheeled Carter dataset (frozen), then per-embodiment residual RL with PPO in Isaac Lab, then distillation of the specialists into one embodiment-conditioned generalist.
  - Compute: residual RL used 1,000 episodes, 64 parallel envs and 2×L40 GPUs (Carter only 300 episodes to avoid overfitting). Distillation used 320 trajectories (~40k frames) per embodiment on 4×H100.
  - Results: specialists improved success 5–40× over the IL baseline and travel time about 3×. On G1 combined scenes, 10.0% became 90.6%.
  - Real robots: Carter and G1 ran zero-shot on Jetson Orin at about 30 ms/step with TensorRT, reaching about 80% success over 20 trials with cuVSLAM — [COMPASS](https://arxiv.org/html/2502.16372v3).
- **ASAP (CMU/NVIDIA, Feb–Apr 2025)**: tracking policies are pre-trained in IsaacGym on retargeted human motion and deployed on a Unitree G1. Real rollouts train a delta (residual) action model that is inserted into the sim to fine-tune the policy. The authors claim lower tracking error than SysID, domain randomisation and delta-dynamics baselines; the abstract gives no numbers — [ASAP](https://arxiv.org/abs/2502.01143).
- **GR00T N1.6 (Dec 15 2025)**:
  - Model: about 3B, with a Cosmos-2B VLM variant and a 32-layer DiT action head that predicts state-relative action chunks.
  - Pretraining: 300K steps at global batch 16,384. It adds "several thousand hours" of teleop data, including Unitree G1 whole-body loco-manipulation.
  - Post-training: typically 10K–30K steps at batch ≤1K. Recommended practices are co-training with pretraining data, DAgger, stronger state regularisation, augmentation and RTC (real-time chunking) — [GR00T N1.6](https://research.nvidia.com/labs/gear/gr00t-n1_6/index.html).
- **SimpleVLA-RL (Sep 2025)**:
  - Setup: OpenVLA-OFT (7B) with GRPO and binary success reward, on 8×A800 with full-parameter training.
  - LIBERO average went from 91.0% to 99.1%. With only one demonstration per task, it went from 48.9% to 96.9%; LIBERO-Long went from 17.3% to 91.7%.
  - RoboTwin 2.0 went from 38.3% to 68.8%.
  - RL discovered a "pushcut" shortcut that was not in the demos — [SimpleVLA-RL](https://arxiv.org/html/2509.09674v1).
- **π*0.6 / RECAP (Physical Intelligence, Nov 2025; RSS 2026)**:
  - Pipeline: offline-RL pretraining, demo fine-tuning, teleoperator corrections during autonomous runs, then RL on own rollouts via an advantage-conditioned policy with a learned value function.
  - Reported gains: more than double the throughput on the hardest tasks and roughly half the failure rate.
  - Deployments: espresso from 5:30am to 11:30pm, and 59 boxes assembled in a real factory without interruption.
  - Data volumes not disclosed — [PI blog](https://pi.website/blog/pistar06); [arXiv 2511.14759](https://arxiv.org/abs/2511.14759).
- **Certis/AWS quadruped patrol (Jun 2026)**:
  - Hardware: Jetson Orin 64GB and monocular RGB.
  - Policy: Rectified-Flow single-step waypoint policy, fine-tuned on Certis trajectory data in SageMaker, with offline evaluation and regression testing in SageMaker Inference.
  - Trials: 15 trials, daytime only, 100% navigation and mission success. Detection range was about 7 m.
  - Not covered: night operation (listed as future work) and false-alarm metrics — [AWS Physical AI blog](https://aws.amazon.com/blogs/physical-ai/how-certis-achieved-autonomous-robot-security-patrols-with-aws/).

### Inferences
- **Wheeled rover.** Locomotion is solved classically, so navigation can stay on a classical stack (SLAM plus planner) or a COMPASS-style learned policy with residual RL in Isaac Lab. The patrol-specific learning burden is perception, alert verification and patrol decisions (where and when to look, when to escalate). The FSP loop as proposed targets exactly this, which is appropriate.
- **Humanoid or quadruped patrol robot.**
  - Locomotion and whole-body control require their own sim-to-real RL pipeline: Isaac Lab PPO with domain randomisation, ASAP-style delta-action correction from real logs, and HOVER/GR00T-style whole-body controllers.
  - That pipeline is not trained from operator alert labels and should be versioned and gated separately. Changing it changes the camera viewpoint and motion blur seen by the VLM, so VLM regression must re-run after any locomotion update.
- **RECAP fit.** Operator take-overs (teleop interventions) on a patrol robot are the RECAP "corrections" signal. If UBR robots ever do manipulation or interactive tasks, such as opening doors or checking locks, log interventions as a distinct label type.
- **Shortcut risk.** RL with outcome rewards finds shortcuts ("pushcut"). For alerts, the analogue is a student learning site-specific shortcuts, for example "dismiss anything near the loading dock at 02:00". Regression sets must contain counter-examples.

### Gaps
- No quantitative ASAP tracking-error figures retrieved.
- HOVER details were not fetched.
- No published RL-trained patrol-behaviour policy (where to look, route choice) with metrics.
- No public data on how much real data ASAP-style correction needs.

---

## 4. Data flywheels (blueprints, fleet triggers/shadow mode, active learning, hard negatives, curriculum, synthetic:real mixing, dedup, label noise)

### Takeaway
Working flywheels share one shape: (1) log everything cheaply, (2) trigger uploads on disagreement or failure, (3) curate and deduplicate, (4) label with a teacher plus humans, (5) fine-tune, (6) evaluate, (7) gate promotion. Targeted selection beats random: SEAD matched full-data driving performance with 30% of nuScenes. Synthetic data helps most when real data is scarce. Randomised synthetic data helps out-of-distribution (OOD) cases, but synthetic data does not replace real data.

### Cited Findings
- **Tesla shadow mode** (reported 2022; practice since 2016 — older source): when Autopilot is not driving, it runs in parallel and records a "snapshot" when its prediction disagrees with the driver, or on crashes. Engineers then:
  1. find a failure (e.g., occluded signs);
  2. train a detector for it;
  3. push the detector to the fleet as a trigger;
  4. receive thousands of matching images;
  5. iterate and roll out.

  More than 900 campaigns were counted before Tesla stopped numbering them in 2019 — [IEEE Spectrum, Aug 2022](https://spectrum.ieee.org/tesla-autopilot-data-deluge).
- **NVIDIA flywheel blueprint**: dedup and per-workload tagging before dataset creation; base, ICL and customised evaluation before promotion; human review gate — [NVIDIA blog](https://developer.nvidia.com/blog/build-efficient-ai-agents-through-model-distillation-with-nvidias-data-flywheel-blueprint).
- **Active learning, SEAD (Mar 2025)** on nuScenes end-to-end driving:
  - Selection: stratify clips by conditions (day/night × weather), plus dynamics signals from CAN data; pick clips with the largest scene-embedding change (EMD on BEV features); label only key-frame runs.
  - At a 30% budget: L2 0.61 m and collision rate 0.21%, against the full-data baseline at 0.70 m and 0.25%. Random selection at 30% scored 0.78 m and 0.37%.
  - No pure entropy-uncertainty baseline was included — [SEAD](https://arxiv.org/html/2503.11062v1).
- **Synthetic:real mixing (Oct 2025)**, Faster R-CNN pallet detection with Omniverse Replicator synthetic data:
  - Synthetic-only training was "insufficient to replace real data".
  - Adding synthetic data helped most at 10% real data.
  - "Random" heavy domain randomisation helped OOD; "Half-Realistic" helped in-distribution (ID).
  - Pre-training on synthetic data and then fine-tuning on real (bridged transfer) generally beat mixing.
  - Effects were modest and sometimes within seed variance, with only 20 ID and 20 OOD test images — [arXiv 2510.12208](https://arxiv.org/html/2510.12208v1).
- **Synthetic-to-real with RL**: SimpleVLA-RL reached real-world gains (17.5% to 38.5%) using sim data only — [SimpleVLA-RL](https://arxiv.org/html/2509.09674v1).
- **Mixing with general data to preserve skills**: Embodied-R1 mixed a ViRL general-reasoning subset (18K) with 84K embodied-spatial data in stage 1 "to preserve general knowledge" — [Embodied-R1](https://arxiv.org/html/2508.13998v1). GR00T N1.6 recommends co-training with pretraining data during post-training — [GR00T N1.6](https://research.nvidia.com/labs/gear/gr00t-n1_6/index.html).

### Inferences
- **Operator labels are biased by selection.** Operators only see what the robot alerts on, so dismissals give rich hard negatives (false positives) but there are no labels for misses. Without a separate recall-estimation channel the flywheel will optimise precision and silently drift to lower recall. FSP needs:
  - (a) random audits of non-alerted clips;
  - (b) seeded "red-team" events, such as staff walking restricted zones on schedule, with known ground truth;
  - (c) twin-injected events.
- **Dismissal ≠ negative.** A dismissal can mean "no object", "real person but authorised", "real but out of scope", "duplicate" or "operator busy". Without reason codes, training treats authorised people as non-persons, which corrupts the perception skill. Separate a perception label from a policy/relevance label.
- **Tesla-style triggers for FSP**: (1) student vs teacher disagreement; (2) student low confidence or high entropy; (3) operator override of the student verdict; (4) a new scene-embedding cluster (SEAD-style novelty); (5) condition strata such as night, rain or a new camera. These run on-robot or on-site at near-zero bandwidth.
- **Synthetic:real ratio.** No paper supports a universal ratio. Evidence favours (i) heavily randomised twin variants for OOD robustness, (ii) synthetic pre-training followed by real fine-tuning over naive mixing, and (iii) measuring per stratum. Make the mixing ratio a tracked hyperparameter evaluated on a real-only held-out set. Never use twin variants in validation or test.
- **Curriculum.** Embodied-R1's two-stage RL (general spatial, then task-specific) and Cosmos-Reason1's heavy use of auto-generated intuitive-physics RL items suggest a site curriculum: generic physical and security reasoning, then site-specific verification.

### Gaps
- No public data on security-operator label noise rates (confirm/dismiss agreement, inter-operator kappa).
- No 2025–26 security/patrol flywheel case study with numbers.
- No quantified evidence on twin-reconstruction-plus-randomisation of individual real events, as opposed to procedurally generated scenes.

---

## 5. Continual learning without forgetting, and regression gating

### Takeaway
On-policy RL forgets less than SFT at equal new-task performance, and the KL shift on the new task predicts forgetting. That makes RL-style post-training plus replay of general data the strongest evidence-backed anti-forgetting tool. Per-site LoRA adapters plus model-merging research offer modular rollback. Regression gating in the literature is less formal than needed. Waymo-style exact Poisson and Clopper–Pearson confidence intervals are the right statistical template.

### Cited Findings
- "RL's Razor" (NeurIPS 2025 / ICLR 2026): RL and SFT reach similar new-task performance, but RL preserves prior capabilities much better. Forgetting tracks the KL divergence between fine-tuned and base policy measured on the new task. On-policy RL is implicitly biased toward the KL-minimal solution. The evidence covers LLMs and robotic foundation models — [arXiv 2509.04259](https://arxiv.org/abs/2509.04259).
- Replay and co-training are recommended in production recipes: GR00T N1.6 post-training "co-training with pretraining data" — [GR00T N1.6](https://research.nvidia.com/labs/gear/gr00t-n1_6/index.html); Embodied-R1 general-data mixing — [Embodied-R1](https://arxiv.org/html/2508.13998v1).
- Model-merging work on continual VLM learning is active in 2025–26. Titles found but not read: "Continual Learning in Vision-Language Models via Aligned Model Merging" ([arXiv 2506.03189](https://arxiv.org/html/2506.03189v1)), "MERGETUNE: Continued fine-tuning of vision-language models" ([arXiv 2601.10497](https://arxiv.org/pdf/2601.10497)), and "Audit Before You Merge: Provenance, Probing, and Continual LoRA Composition" ([arXiv 2611.10684](https://arxiv.org/pdf/2611.10684)). Their results were not verified.
- The DECENT-VLA personalisation results show a trade-off. Keeping part of the model local (action head or backbone) improved weaker models' per-site success (SmolVLA 75.25 to 85.75), but the result is a set of personalised models. The global server checkpoint scored 0.00% — [DECENT-VLA](https://arxiv.org/pdf/2609.22973).
- Waymo's published safety statistics use 95% exact Poisson confidence intervals for incident rates and Clopper–Pearson intervals for percent reductions. A reduction counts as significant only if its CI excludes 0%. Only locations with enough miles are compared (271.3M rider-only miles through June 2026) — [Waymo safety impact](https://waymo.com/safety/impact).
- Certis/AWS ran offline evaluation and regression testing in a SageMaker pipeline before deployment, with no public statistics — [AWS blog](https://aws.amazon.com/blogs/physical-ai/how-certis-achieved-autonomous-robot-security-patrols-with-aws/).
- The Cosmos Cookbook advises re-validating accuracy after FP8 quantisation — [Cosmos Cookbook](https://nvidia-cosmos.github.io/cosmos-cookbook/recipes/post_training/reason2/intelligent-transportation/post_training.html).

### Inferences
- **Recommended continual-learning stack for FSP:**
  1. Keep a frozen base (UBR's shipped model).
  2. Train one LoRA adapter per site, rebased whenever UBR ships a new base.
  3. Mix 10–30% replay of a fixed general/physical-reasoning set plus UBR's fleet-wide regression set. The percentage is an engineering choice, not a sourced figure.
  4. Prefer GRPO/DAPO on verifiable operator labels over pure SFT where compute allows.
  5. Track KL(new || base) on site data as an early forgetting alarm, following RL's Razor.
- **Regression-gate design (inference; standard statistics):**
  - **Size and composition.** Keep a frozen, versioned suite with three parts: (a) real held-out site events, (b) a fleet-wide generic suite, and (c) twin scenarios including seeded true positives at night or in rain and known hard negatives.
  - **Detection.** Detection rate is a binomial proportion, so use Clopper–Pearson CIs. Zero misses in n trials gives a 95% upper bound on miss rate of about 3/n (rule of three). Showing a miss rate below 1% therefore needs ≥300 independent positive scenarios. Showing a 2-point non-inferiority margin at about 95% detection needs several hundred positives per stratum.
  - **False alarms.** False alarms per night form a Poisson rate. With 0 false alarms in T nights, the 95% upper bound is about 3.0/T per night, so demonstrating ≤0.5 false alarms per night with zero events needs ≥6 nights. Twin "nights" can provide volume, but real shadow nights are needed to validate.
  - **Decision rule.** Promote only if the one-sided 95% CI for (candidate − incumbent) detection is above −δ on every critical stratum, and the false-alarm rate ratio's upper CI is below 1+δ'. Use paired tests (McNemar for detection on the same scenarios), not unpaired.
  - **Test the shipped artefact.** Gate the quantised Jetson artefact (FP8/NVFP4/INT4 TensorRT), not the BF16 training checkpoint.
- **Rollout ladder:** twin closed-loop, then shadow mode on 1 robot for N nights (candidate runs in parallel, only the incumbent alerts, disagreements are logged), then canary at 1 robot / 1 shift live, then the site fleet, then other sites. Automatic rollback triggers on false-alarm-rate or miss-proxy SPC (statistical process control) breaches. Keep the last two signed adapters on-device.

### Gaps
- No published security-robot regression-gate specification (scenario counts, statistical tests).
- Results of the model-merging papers were not read.
- No source quantifying LoRA-per-site forgetting vs full-fine-tune forgetting for VLMs.

---

## 6. Federated learning across sites for vision/VLM models

### Takeaway
Federated LoRA is now practical in both FLARE and Flower. Adapter-only federation cuts per-round traffic by about 30–300× and reaches about 97% of centralised accuracy in simulation, and on physical robots it trails centralised training noticeably. LoRA updates still leak images via gradient inversion, even under secure aggregation at small batch sizes. "Only weights move" is therefore not a privacy guarantee without differential privacy (DP), large local batches and multi-step local training.

### Cited Findings
- **NVIDIA FLARE (Aug 19 2026), FedUMM experiments**:
  - Setup: frozen BLIP3o backbone with LoRA adapters plus alignment tokens averaged per modality; simulated with up to 16 clients and Dirichlet non-IID splits.
  - Results: about 97% of centralised performance at 8 clients on VQA v2 / GenEval, and +0.7 VQA v2 over full-model FedAvg. Per-client traffic fell from 28.6 GB to 0.094 GB per round.
  - FLARE 2.8.0 adds tensor disk offload, the Recipe API (FedAvg) and a Tensor Downloader for chunked streaming.
  - The post says the evaluation does not establish formal privacy guarantees, and it does not use homomorphic encryption, DP or secure aggregation — [NVIDIA FLARE blog](https://developer.nvidia.com/blog/building-federated-multimodal-ai-workflows-with-nvidia-flare/).
- **DECENT-VLA (UCL + Cisco, Sep 2026)**, a federated fine-tuning testbed on Flower or NVFlare backends:
  - LIBERO, 8 clients with disjoint tasks: π0.5 federated 97.50 vs centralised 97.00; GR00T N1.7 91.00 vs 96.75; SmolVLA 75.25 vs 90.00.
  - Aggregators: FedAvg beat FedProx and FedAdam.
  - LoRA payload: π0.5 dropped 7.24 GB to 0.24 GB with no loss; SmolVLA LoRA fell from 75.25 to 55.25.
  - Real SO-101 robots: centralised 70.8% vs federated 55.0% with 2 sites, and 67.8% vs 43.3% with 3 sites. Site heterogeneity (camera viewpoint, lighting, calibration, operator habits) exceeded what sim captures.
  - Under distribution shift (LIBERO-PRO), federated π0.5 beat centralised (57.13 vs 53.00).
  - Main lesson: "Federated scope matters more than aggregation algorithm" — [DECENT-VLA](https://arxiv.org/pdf/2609.22973).
- **Leakage through LoRA (IISc, Nov 2026)**:
  - Threat model: an honest-but-curious server that adds trainable positional embeddings to a federated LoRA ViT.
  - Reconstructions at FedSGD batch 1 on CIFAR-10 reached PSNR 25.91 dB / SSIM 0.79.
  - Attacks still recovered recognisable samples under secure aggregation with 4 clients at batch 4 (PSNR 13.52).
  - Leakage persists at LoRA ranks 16–128. Only strong noise perturbation degraded attacks, at an accuracy cost.
  - Conclusion: "LoRA-based PEFT reduces the number of exposed parameters but does not prevent gradient leakage" — [arXiv 2611.09652](https://arxiv.org/pdf/2611.09652).
  - Related 2024–26 attack papers found but not read: Geminio, language-guided gradient inversion ([arXiv 2411.14937](https://arxiv.org/abs/2411.14937)), and MineGrad, gradient inversion on LoRA fine-tuning ([arXiv 2608.01521](https://arxiv.org/pdf/2608.01521)).
- Flower ships a LeRobot federated quickstart example (found in search; not read) — [Flower LeRobot quickstart](https://flower.ai/docs/examples/_sources/quickstart-lerobot.md.txt).

### Inferences
- **What leaks.** Per-round LoRA deltas from a site that trained on few, small batches can be inverted into recognisable frames: faces, uniforms, badge readers, plates. Secure aggregation alone does not stop a curious aggregator when few sites participate.
- **Mitigations, in order:**
  1. Many local steps (FedAvg, not FedSGD) with large batches.
  2. Client-level DP with clipping plus Gaussian noise, with ε tracked per round.
  3. Secure aggregation with a minimum cohort size (e.g., ≥5 sites per round).
  4. Keep vision-encoder positional embeddings frozen and federate only LLM-side adapters, a direct inference from the spatial-cue result.
  5. Contractually treat adapters as personal data under GDPR where sites are in the EU (legal, not technical, inference).
- **What to federate.** DECENT-VLA suggests federating the shared backbone adapter for generic patrol semantics while keeping a site-local adapter or head personal. Expect real-site heterogeneity (cameras, lighting, uniforms, layouts) to make federated results trail per-site fine-tuning on site-specific metrics. Federated learning's value is robustness and cold-start for new sites, not peak per-site accuracy.
- **Alternative to weight-sharing:** share twin scenario specifications (parametric, non-pixel descriptions of a hard event, such as "person crouching by fence, 02:00, rain, IR camera") and re-render them per site. These leak far less than gradients. This is an FSP-specific design suggestion, not a sourced practice.

### Gaps
- No real-world federated deployment of VLMs on security/patrol video fleets found.
- No quantified DP-ε vs accuracy trade-off for federated LoRA on 2–8B VLMs found.
- Flower's VLM-specific docs were not read.

---

## 7. Evaluating the trained model: offline vs closed-loop, calibration, false-alarm and detection rates with CIs

### Takeaway
Offline accuracy on labelled clips is necessary but not sufficient. Closed-loop metrics (missions, nights, interventions) are what operators experience. The 2025–26 evidence shows large gaps between offline benchmark lifts and real-world success: SimpleVLA-RL reached 99.1% in sim but 38.5% in the real world. VLM verbalised confidence is commonly miscalibrated, so a confidence score used to throttle alerts needs explicit calibration on site data. Report rates with exact Poisson and binomial CIs, as Waymo does.

### Cited Findings
- Sim and benchmark results overstate real-world performance. SimpleVLA-RL reported LIBERO 99.1% vs real-world 38.5% average success — [SimpleVLA-RL](https://arxiv.org/html/2509.09674v1). DECENT-VLA's sim federated parity disappeared on real robots (55.0% vs 70.8%) — [DECENT-VLA](https://arxiv.org/pdf/2609.22973).
- Closed-loop patrol evaluation in practice is small. Certis reported 15 daytime trials (100% mission success, 91.3% orbit capture, 102.3 s mean completion, ~7 m max detection range) and no false-alarm metrics — [AWS blog](https://aws.amazon.com/blogs/physical-ai/how-certis-achieved-autonomous-robot-security-patrols-with-aws/).
- Verbalised confidence: a 2025 study across three model categories, four task domains and three scenarios found current VLMs "often show notable miscalibration". Visual-reasoning ("thinking with images") models are better calibrated. A two-stage Visual Confidence-Aware Prompting method improved alignment (numbers not on the abstract page) — [arXiv 2505.20236](https://arxiv.org/abs/2505.20236).
- VSS alert verification outputs only categorical verdicts (`confirmed`/`rejected`/`verification-failed`), with no confidence field described — [NVIDIA VSS docs](https://docs.nvidia.com/vss/3.1.0/agent-workflow-alert-verification.html).
- Statistical template: exact Poisson 95% CIs for event rates per exposure unit; Clopper–Pearson for proportions and relative reductions; significance only when the CI excludes 0 — [Waymo safety impact](https://waymo.com/safety/impact).

### Inferences
- **Metric set for FSP** (exposure-normalised, stratified by site, night/day, weather, camera, zone):
  - **Precision.** Alert precision (confirmed/raised) comes directly from operator labels.
  - **False alarms.** False alarms per robot-night, or per patrol-hour or per km. Use the exact Poisson CI, from chi-square quantiles with 2k and 2k+2 degrees of freedom.
  - **Detection.** Detection rate on seeded/known events (twin-injected, red-team and audited) with a Clopper–Pearson CI. This is the only unbiased recall estimate, because operator labels never reveal misses.
  - **Timeliness.** Time-to-alert (latency distribution, P50/P95), plus operator handling time per alert as a cost metric.
  - **Calibration.** ECE and reliability diagrams on the score that actually gates alerts, plus a risk-coverage curve if the score is used to suppress alerts. Prefer token-probability scores over verbalised confidence. Calibrate with temperature scaling or isotonic regression on a site-held-out set, and re-calibrate after quantisation.
  - **Agreement.** Teacher–student and student–operator agreement (Cohen's κ) as a drift monitor.
- **Offline-to-closed-loop correlation should itself be measured.** For each promoted model, log offline delta, twin closed-loop delta and real shadow-mode delta, and check over time whether the twin predicts reality. If not, the twin gate is giving false comfort.
- **Power planning.** One robot doing about 10 patrol hours a night yields roughly 300 robot-nights per year, which is enough to bound false-alarm rates tightly. True intrusions are rare, so detection-rate CIs from real events alone will be wide for years. Seeded and twin positives are therefore mandatory for the recall side.

### Gaps
- No published ECE numbers for Cosmos Reason or other physical VLMs on security tasks.
- No industry benchmark for false alarms per night of patrol robots.
- No evidence quantifying twin-vs-real metric correlation for patrol tasks.

---

## Implications for FSP

### A. Critique of the proposed loop (what is right, what is missing)
1. **Right:**
   - On-site training with raw footage kept local.
   - Operator labels as a verifiable reward.
   - Teacher-assisted labelling.
   - A regression gate before signed rollout.
   - Staged rollout with rollback.

   These match the NVIDIA flywheel blueprint (curate, LoRA fine-tune, evaluate, human-gated promotion) and current RLVR practice (Cosmos-Reason1 GRPO on MCQ rewards; Embodied-R1).
2. **Missing: a recall channel.** Confirm/dismiss labels exist only for raised alerts, so the loop sees no misses. Add random audits of non-alert clips, scheduled red-team events and twin-seeded positives. Make detection rate on these a hard gate.
3. **Dismissal semantics.** Split each label into a perception label (what is there) and a relevance label (whether it warrants an alert here and now), with reason codes. Otherwise authorised staff become "not a person" training data.
4. **Twin rebuild cost and value.** Evidence says synthetic data helps most when real data is scarce, that randomised variants mostly help OOD robustness, and that synthetic pre-training followed by real fine-tuning beats mixing. Use the twin primarily for (a) hard-negative and hard-positive variants of mined events, (b) seeded positives for recall testing and (c) closed-loop gating. Do not use it to replace real validation data, and never put twin variants in the test split.
5. **Teacher choice.** Pick a same-family teacher, so logit/top-k KD is possible and tokenisers match: Qwen3-VL-based Cosmos-Reason2-32B/8B, or Cosmos 3 Nano/Super if UBR's student is Cosmos 3-derived. Select it by measured student gain, not teacher size. The operator label always overrides the teacher; train on teacher rationales only when teacher and operator agree.
6. **Training method.** Default nightly or weekly job:
   - SFT-LoRA on new labelled events, plus a 10–30% replay mix of general/fleet data (the percentage is an engineering choice).
   - Then periodic GRPO/DAPO with binary/MCQ rewards from operator labels (KL-light, dynamic sampling), on 8-GPU nodes or rented capacity.
   - On-policy RL forgets less (RL's Razor).
   - Budget: SFT on ~5k clips takes about 10 A100-GPU-hours; GRPO on a 3B model takes hundreds of GPU-hours.
7. **Gate the deployable artefact.** Regression must run on the quantised TensorRT/Jetson build and on Jetson-class latency budgets, not the BF16 checkpoint.
8. **Shadow mode before canary.** The twin closed-loop gate cannot be trusted until twin-vs-real correlation is measured. Insert real-robot shadow nights (candidate runs silently; disagreements are logged and sent to the operator queue as labelling tasks) between twin gate and canary.
9. **Federation is not a privacy proof.** LoRA deltas are invertible at small batch sizes, and secure aggregation alone is insufficient. If sites federate, require FedAvg with many local steps and large batches, client-level DP with an ε budget, secure aggregation with a minimum cohort, frozen positional embeddings, and only LLM-side adapters shared. Keep a site-local personal adapter. Expect federated results to trail per-site on site metrics (DECENT-VLA real robots: 55.0% vs 70.8%), and justify federation on cold-start and robustness. Consider sharing scenario specs (non-pixel) instead of weights.
10. **Embodiment split.** For humanoid or quadruped UBR units, locomotion/whole-body control (Isaac Lab RL, ASAP-style delta-action, GR00T/HOVER-style controllers) is a separate model with its own gate. Any locomotion update must trigger VLM re-regression, because the viewpoint and blur distribution changes.

### B. Data contracts (minimum fields)

**`Event` record** (emitted by robot; no raw pixels leave site):
- `event_id`, `site_id`, `robot_id`, `robot_embodiment` (wheeled/quadruped/humanoid), `sw_stack_version`, `model_version` (base hash + adapter hash + quantisation format), `locomotion_policy_version`.
- `t_start`, `t_end`, `pose` (map frame), `zone_id`, `patrol_route_id`, `route_segment`.
- `conditions`: lux/IR mode, weather, camera_id, camera intrinsics hash, motion blur estimate.
- `trigger_type`: student_alert | teacher_disagreement | low_confidence | novelty_embedding | operator_request | random_audit | seeded_test.
- `student_output`: verdict, category, structured rationale, grounding (boxes/points with frame index), `score_logit` (token probability of the verdict, not verbalised), `score_calibrated`, latency_ms.
- `teacher_output` (if run): same fields plus `teacher_model_id`.
- `scene_embedding` (for novelty/dedup; stays on site), `clip_ref` (site-local storage URI + content hash), `retention_policy`.

**`Label` record** (from operator UI):
- `label_id`, `event_id`, `operator_id` (pseudonymous), `label_time`, `time_to_decision_s`.
- `perception_label`: object classes present (person, vehicle, animal, none…) with optional box corrections.
- `relevance_label`: actionable | authorised_activity | out_of_scope | duplicate | sensor_fault.
- `verdict`: confirm | dismiss | unsure. `reason_code` is required on dismiss.
- `operator_confidence` (3-level).
- `adjudication`: second-review flag, plus final label after adjudication. Sample about 5% for double-labelling to estimate inter-operator κ.
- `label_source`: operator | audit | seeded_ground_truth | teacher_only.

**`Episode` record** (patrol mission / night):
- `episode_id`, `site_id`, `robot_id`, `start/end`, `km`, `patrol_hours`, `zones_covered`, `interventions` (teleop take-overs with timestamps — RECAP-style correction data), `alerts_raised`, `alerts_confirmed`, `seeded_events_present` and `seeded_events_detected`, `downtime`, `model_version`, `rollout_stage` (shadow/canary/full).

**`TwinScenario` record:**
- `scenario_id`, `source_event_id` (or `procedural`), `parametric_spec` (actors, trajectories, time-of-day, weather, sensor model, distractors), `randomisation_seed` and ranges, `ground_truth` (labels/boxes/expected verdict), `split` (train | eval-only), `fidelity_tags` (renderer, sensor sim version).

**`ModelCandidate` record:**
- Base hash, adapter hash, training data manifest (event_ids + scenario_ids + replay set version), recipe (SFT/GRPO/DAPO, hyperparameters, GPU-hours), teacher id, quantised artefact hash, signature, parent version, KL(candidate||base) on site eval.

**`GateReport` record:**
- Per stratum: n positives, detection rate + Clopper–Pearson CI, paired McNemar vs incumbent; false-alarm rate per robot-night + exact Poisson CI and rate-ratio CI; ECE; latency P95 on Jetson; generic-suite delta (forgetting).
- Twin-vs-real correlation history, decision, approver, rollout plan.

### C. What the simulator/twin should export or measure
1. **Closed-loop metrics per simulated night:** false alarms per robot-night, detection rate on injected positives, time-to-alert, coverage (zones and time-on-zone), interventions needed. All are reported per stratum with exact CIs.
2. **Seeded-positive library:** intrusions, loitering, tailgating, fence climbing, abandoned objects, fire/smoke and similar, each randomised over lighting/IR, weather, occlusion, clothing and pose. Include site-specific hard negatives mined from dismissals (authorised staff, animals, reflections, foliage, headlights).
3. **Sensor-faithful rendering:** match the robot's camera model (resolution, IR/low-light noise, rolling shutter, motion blur at patrol speed, compression). Export the timestamp overlay format the VLM expects (Cosmos-Reason2 reads timestamps drawn on frames). Feed video at the fps the student was trained on (fps=4 for Cosmos-Reason2).
4. **Embodiment dynamics:** for wheeled units, odometry and vibration; for legged units, gait-induced camera motion, generated by the actual locomotion policy if possible (ASAP-style delta-action-corrected sim).
5. **Ground-truth exports for RL:** verifiable rewards per clip (verdict, category, grounding masks for point-in-mask rewards, Embodied-R1-style) so GRPO can train on twin variants as well as operator-labelled real clips.
6. **Fidelity tracking:** for every real event rebuilt in the twin, run the student on both the real clip and its twin replica and log the verdict and score gap. This is the twin-vs-real calibration dataset that decides how much to trust the twin gate.
7. **Determinism and versioning:** seeds, asset versions and renderer versions in every scenario record, so a gate result is reproducible and comparable across candidate models.
8. **Cost accounting:** GPU-hours per rendered scenario and per gate run, so the flywheel's compute budget (twin vs training vs teacher labelling) can be planned on a 1–8 GPU site server.
