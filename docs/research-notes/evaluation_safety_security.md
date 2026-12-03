# Evaluation, Safety Assurance and Security for Physical-AI Patrol Robots (FSP / UBR), as of December 2026

Scope note: FSP is a digital twin and data layer for UBR patrol robots (wheeled rover, humanoid, drones) that run an on-board ~4B VLM on NVIDIA Jetson. These notes cover evaluation methodology, safety assurance, security threats and defences, secure updates, red-teaming and privacy evaluation. Source dates are flagged. Anything marked "(older)" is from before 2025. Numbers I calculated myself are in the Inferences sections, never in Cited Findings.

---

## 1. Closed-loop evaluation in simulation, statistics for "no regression", and sim-to-real validation of the metrics

### Takeaway
Driving research now shows that open-loop error metrics (L2/ADE) do not predict closed-loop behaviour, while composite closed-loop-style scores do (rank correlation about 0.9). Run-to-run variance is large (about 5 points on Bench2Drive Driving Score for the same model). Typical robot evaluations of 10–60 trials can only detect large regressions; small gaps need hundreds of paired trials, so FSP's regression gate needs pre-registered margins, paired seeds, sequential tests and a separate check that twin results agree with field results.

### Cited Findings
**Closed-loop vs open-loop metrics (autonomous driving, 2025–2026)**
- NAVSIM v2 "pseudo-simulation" (arXiv 2506.04218, 2025) correlates with nuPlan closed-loop score at Pearson r = 0.89 (R² ≈ 0.8) across 83 planners. The best open-loop variant reaches r = 0.83, and ADE / nuPlan open-loop score show almost no correlation. It needs about 13 planner inferences per scenario against 80 for an 8 s closed-loop rollout at 10 Hz (about 6x cheaper), and correlation stays above 0.85 with only 25% of synthetic views — [Pseudo-Simulation for Autonomous Driving](https://arxiv.org/html/2506.04218v3)
- Pseudo-sim method: stage 1 runs the planner's 4 s trajectory in a BEV simulator with reactive traffic. Stage 2 scores pre-rendered synthetic observations from a modified Multi-Traversal Gaussian Splatting pipeline, placed around the expert endpoint (every 0.5 m laterally up to ±2 m, every 5 m longitudinally) and Gaussian-weighted by distance (σ² = 0.1). Final score = s1 × s2. Rendering gap is real: the LTF planner's EPDMS drops from 62.3 on real views to 44.2 on synthetic views — [Pseudo-Simulation](https://arxiv.org/html/2506.04218v3)
- EPDMS structure: multiplicative penalties for no at-fault collision, drivable-area compliance, driving-direction compliance and traffic-light compliance, then a weighted average of ego progress (5), TTC (5), lane keeping (2), history comfort (2) and extended comfort (2). A "human-flag filter" ignores a penalty if the human expert committed the same violation in that scene — [Pseudo-Simulation](https://arxiv.org/html/2506.04218v3)
- Cross-benchmark study (arXiv 2605.00066, May 2026), 8 methods with paired data: NAVSIM PDMS vs Bench2Drive Driving Score has Spearman ρ = 0.90 (p = 0.002) and Kendall τ = 0.79. Traditional L2 vs DS gives ρ = −0.36 (n.s.). The sub-metrics rank as Ego Progress 0.83 > DAC 0.71 > TTC 0.59 > NC 0.45 — [Do Open-Loop Metrics Predict Closed-Loop Driving?](https://arxiv.org/pdf/2605.00066)
- The same study attributes ranking inversions to a safety–progress trade-off: conservative methods score well open-loop but are penalised closed-loop for slow driving and timeouts — [arXiv 2605.00066](https://arxiv.org/pdf/2605.00066)
- **Variance:** closed-loop CARLA evaluation shows about 5 Driving Score points of run-to-run variance for the same model across seeds. Published DS values are usually single runs. Protocol also matters: Hydra-NeXt scores 65.89 under CARLA v2 and 73.86 under the Bench2Drive protocol — [arXiv 2605.00066](https://arxiv.org/pdf/2605.00066)

**Field safety evidence at scale (Waymo)**
- Waymo reports 271.3M rider-only miles through June 2026. Against human benchmarks it reports 95% fewer serious-injury-or-worse crashes, 82% fewer airbag-deployment crashes, 82% fewer injury-reported crashes and 93% fewer pedestrian-injury crashes. Its charts show 95% CIs, and it counts a reduction as significant only when the CI does not cross 0% — [Waymo Safety Impact hub](https://waymo.com/safety/impact)
- A peer-reviewed crash-type comparison at 56.7M miles was published in 2025 — [PubMed 40378124](https://pubmed.ncbi.nlm.nih.gov/40378124/); [Waymo research page](https://waymo.com/research/comparison-of-waymo-rider-only-crash-rates-by-crash-type-to-human-benchmarks/)

**Statistics for comparing policies with few trials**
- STEP (TRI, arXiv 2503.10966) is a sequential test for binary success rates. Type-I error is controlled at α under repeated looks, stopping regions are precomputed by linear program, and a test can end in "fail to decide". It reports up to 32% fewer trials than the Lai and SAVI sequential baselines. In a 3-task study it used 392 rollouts against 554 (SAVI) and 578 (Lai) — [STEP paper](https://arxiv.org/html/2503.10966v4); [project page](https://tri-ml.github.io/step)
- STEP's sample-size facts: typical robotics evaluations use 10–60 trials. Large gaps resolve fast (56% vs 92% success in about 17–23 trials, 28% vs 80% in 7–14). A 10-point gap near p = 0.5 needs hundreds of trials, and 59% vs 68% needs roughly 400–500 trials for 75–80% power. At N_max = 100, no method exceeded 50% power in the hardest regimes — [STEP](https://arxiv.org/html/2503.10966v4)
- STEP's warnings: re-running a batch test as data arrives inflates false positives (Barnard's test used sequentially broke Type-I control). Non-significance is not evidence of equality; for example, OpenVLA vs Octo (8-point gap, N = 100) was not significant. The guarantees assume i.i.d. trials with randomised initial conditions and order — [STEP](https://arxiv.org/html/2503.10966v4)
- Rare-event acceleration: importance-sampling methods for AV testing include "Deep Importance Sampling" (arXiv 2204.02351, 2022, older) — [arXiv 2204.02351](https://arxiv.org/pdf/2204.02351) — and the NSF-hosted dense-RL / accelerated-evaluation line — [NSF PAR 10418679](https://par.nsf.gov/servlets/purl/10418679). I did not verify the specific speed-up figures this session (see Gaps).

**Sim-to-real validation of the metric itself (robotics)**
- SIMPLER (CoRL 2024, older) validates simulated evaluation against about 1,500 paired real episodes. It uses Mean Maximum Rank Violation (MMRV; 0–1, lower is better, weights mis-rankings by real performance gap) together with Pearson r. Visual-matching sims reach MMRV 0.056 and r = 0.924. Variant-aggregation sims reach MMRV 0.143 and r = 0.778. Validation MSE reaches MMRV 0.375 and r = 0.308 — [SIMPLER](https://arxiv.org/html/2405.05941v1)
- SIMPLER recommends visual matching, which "directly minimizes visual discrepancies" between sim and real, because policies are sensitive to visual distribution shift — [SIMPLER](https://arxiv.org/html/2405.05941v1)
- AutoEval (arXiv 2503.24278, 2025) does autonomous real-world evaluation of generalist policies, which complements sim evaluation — [AutoEval](https://arxiv.org/pdf/2503.24278)

### Inferences
- **Choose metrics that reward progress as well as safety.** The driving evidence shows that safety-only scores reward over-conservative policies. FSP's "longest unwatched spot", detection rate and time-to-verify work as progress counterweights to collisions and false alerts. The regression gate should be a *joint* criterion so a model cannot "pass" by patrolling timidly.
- **Sample-size arithmetic for FSP gates** (my calculations; binomial or Poisson with 95% one-sided confidence):
  - **Zero failures in n trials** gives a 95% upper bound on the failure rate of ≈ 3/n (rule of three). Claiming detection rate ≥ 95% needs ≥ 59 detection trials with zero misses, or about 93 with one miss. Claiming ≥ 99% needs ≥ 299 trials with zero misses.
  - **Collisions per 10 km:** with zero collisions over D km, the 95% upper bound is ≈ 3/D per km. Bounding the rate at < 0.1 per 10 km needs about 300 collision-free closed-loop km. Bounding it at < 0.01 per 10 km needs about 3,000 km.
  - **Regression on a scenario success rate:** detecting a drop from 0.90 to 0.80 (one-sided α = 0.05, power 0.8) needs about 160 independent episodes per model. Paired runs (same seeds and scenarios for old and new model, analysed with McNemar on discordant pairs) and STEP-style sequential stopping can cut this substantially.
- **Multiplicity:** with 7 metrics × N scenario families, use Holm/Bonferroni or a hierarchical gate, such as a primary safety family with fixed-sequence testing. Otherwise false "regressions" will block most releases, or real ones will get through.
- **Validate the twin per metric, not globally.** Compute Spearman / MMRV between twin and field across successive model versions for each of the seven metrics. Only metrics with demonstrated rank agreement (for example ρ ≥ 0.8 or MMRV ≤ 0.1, by analogy to SIMPLER and NAVSIM) should be hard gates. The rest stay advisory until validated.
- **Rendering gap matters for a VLM-on-camera stack.** Pseudo-sim showed a ~30% score drop on synthetic views, so FSP's twin needs real-to-sim visual matching (for example Gaussian-splat reconstructions of the actual sites) for perception metrics such as detection rate and false alerts.

### Gaps
- I did not fetch the original Bench2Drive paper. Its route and scenario counts (commonly cited as 220 routes and 44 scenarios) and the NHTSA scenario-based test frameworks were not verified this session.
- Speed-up claims for importance sampling and dense-RL accelerated evaluation (often quoted as 10³–10⁵×) were not verified.
- I found no published sim-to-real correlation study specifically for *patrol* metrics such as detection rate, false alerts per night, coverage and GNSS-denied drift.
- I did not fetch Waymo's own safety-framework / "safety readiness determination" methodology papers; only the impact hub was verified.

---

## 2. Safety assurance for learned components: standards, runtime monitors and shields, OOD and uncertainty for VLMs

### Takeaway
No single standard covers an outdoor patrol robot running a VLM. The workable approach is a goal-based safety case (UL 4600) informed by SOTIF (ISO 21448) and the AI-specific ISO/PAS 8800 concepts, with ISO 25785-1 (in development) for the humanoid. Evidence from 2025–2026 shows that off-the-shelf 7–8B VLMs are poor at recognising unsafe states directly (unsafe-state recall ≤ 1.06%) and that LLM/VLM agents rarely refuse hazardous tasks. Safety therefore has to sit in a non-ML runtime layer (geofence, speed/separation, certified stop), with calibrated uncertainty used to escalate to humans.

### Cited Findings
**Standards**
- **ISO/PAS 8800:2024** (published Dec 2024) covers safety-related E/E systems in road vehicles that use AI. It addresses risks from AI output insufficiencies, systematic errors and random hardware faults, including external elements such as object detection and field monitoring. It "describes safety-related properties of AI systems that can be used to construct a convincing safety assurance claim." Off-vehicle AI development is out of scope, but it may be used as a reference where domain guidance is missing — [ISO 8800](https://www.iso.org/standard/83303.html)
- **UL 4600 Ed. 3** (released 17 Mar 2023, older) is "goal-based and technology-agnostic" for "autonomous vehicles and other autonomous products operating without human supervision." It prescribes no fixed test mileage. It requires a mix of analysis, simulation, closed-course and public testing *for the initial vehicle and each software update*, adds a more precise definition of safety performance indicators (SPIs), and adds post-incident behaviour requirements (§10.6.6–10.6.7). A complete case draws on ISO 26262, ISO 21448 (SOTIF), ISO 21434 and UL 4600 — [UL news](https://www.ul.com/news/ul-4600-edition-3-updates-incorporate-autonomous-trucking); [Koopman UL 4600 page](https://users.ece.cmu.edu/~koopman/ul4600/index.html)
- **ISO 25785-1** is the first safety standard for industrial mobile robots with "actively controlled stability" (humanoids, quadrupeds, balancing wheeled robots). Status: working draft from May 2025, Committee Draft listed on ISO, DIS expected in 2026 and publication late 2026 or 2027. Key concepts are fall detection, controlled descent, fall-zone planning, warnings before power loss, defined e-stop behaviour, and contact-force limits building on ISO/TS 15066 values. ISO 13482 (personal-care robots) does *not* treat stability as a hazard, ISO 3691-4 excludes these machines, and ISO 10218:2025 assumes the robot will not tip over — [i-SCOOP explainer](https://www.i-scoop.eu/iso-25785-1-explained-and-what-it-means-for-humanoid-robot-safety/); [ISO 25785-1 CD](https://www.iso.org/standard/91469.html)
- **NIST AI 100-2 E2025** (final, 24 Mar 2025) gives the adversarial-ML taxonomy and terminology: attack lifecycle stages, attacker goals, capabilities and knowledge, with evasion, poisoning, privacy and abuse classes, plus mitigations. It is intended as common language for standards — [NIST CSRC](https://csrc.nist.gov/pubs/ai/100/2/e2025/final); [PDF](https://nvlpubs.nist.gov/nistpubs/ai/nist.ai.100-2e2025.pdf)

**VLMs as safety monitors, calibration and uncertainty**
- A Nov 2026 study (arXiv 2611.24146) tested zero-shot 7–8B VLMs (Qwen2.5-VL, InternVL, LLaVA-OneVision) on 25 robot ROS bags (34,912 frames; 4.06% unsafe) for early prediction of unsafe situations. Unsafe-state recall never exceeded 1.06% in any configuration. Best Macro-F1 was 44.87% (Qwen, with odometry and LiDAR in the input). "Potentially unsafe" recall rose from 30.94% to 50.43% when odometry and LiDAR were added. Early-warning coverage reached 97.67% (InternVL), but most warnings came too early, and only 22.09% were actionable at a 5 s window — [Assessing VLMs for Early Prediction of Unsafe Situations](https://arxiv.org/pdf/2611.24146)
- The authors conclude that classification accuracy and early-warning usefulness differ, and that results should not be assumed to generalise to other robots, sensors or models. The study was offline, zero-shot and had few unsafe events — [arXiv 2611.24146](https://arxiv.org/pdf/2611.24146)
- The first calibration study of vision-language-action models (arXiv 2507.17383, 2025) finds miscalibration, studies how task success relates to calibration error over time, and proposes prompt ensembles and action-wise Platt scaling as lightweight fixes — [Confidence Calibration in VLA Models](https://arxiv.org/abs/2507.17383v2)
- KnowNo (CoRL 2023, older) applies conformal prediction to LLM planners so the robot asks for help when the prediction set is not a singleton, giving statistical task-success guarantees — [Robots That Ask For Help](https://arxiv.org/abs/2307.01928)
- SAFECAST (arXiv 2608.04246, 2026) does failure detection for VLA policies with contrast-set training and calibration — [SAFECAST](https://arxiv.org/pdf/2608.04246) (title only; not read in depth)

**Safety filters / CBFs**
- Survey literature on learned control barrier functions and safety filters as runtime wrappers for learned policies — [Learning CBFs survey (2024)](https://arxiv.org/html/2404.16879v1); robust safety filters built at run time — [Safety on the Fly (2024)](https://arxiv.org/html/2410.11157v3)

### Inferences
- **Recommended assurance architecture for UBR:**
  1. UL 4600-style safety case with SPIs fed from FSP field telemetry. FSP's 7 metrics plus shield-intervention rate become the SPIs, and UL 4600 explicitly requires re-argument for each software update, which matches FSP's twin gate.
  2. SOTIF-style triggering-condition catalogue: night, rain, glare, fog, thermal crossover, GNSS-denied, crowded events.
  3. ISO/PAS 8800-style AI-element requirements on data coverage, model insufficiency analysis and field monitoring, used by analogy since UBR is not a road vehicle.
  4. ISO 25785-1 fall-zone and controlled-descent requirements for the humanoid.
  5. IEC 61508-style independent safety function (certified stop / speed and separation) that does **not** depend on the VLM.
- **Do not let the 4B VLM be the safety monitor.** The 2611.24146 result (≤ 1% unsafe recall for 7–8B VLMs) argues that collision avoidance, geofencing and stop logic should be classical, verifiable components (CBF / velocity-obstacle filters on LiDAR/depth, map-based geofences, watchdogs). The VLM handles semantic tasks (what is this, is it a threat), and uncertainty from it triggers escalation to a human, not motion permission.
- **Calibrate alert confidence and use selective prediction:** measure ECE and risk-coverage curves on FSP alert classes, then set abstain/escalate thresholds with conformal prediction for a target false-alert rate per night.

### Gaps
- I did not find a published safety standard specific to outdoor security/patrol robots. ISO 13482 (personal care) and the drone rules (EU UAS / SORA) were not researched in depth here.
- IEC 61508 and ISO 21448 texts were not fetched. They are cited via the UL 4600 description only.
- No public data was found on OOD-detection AUROC for small (~4B) on-device VLMs in outdoor night patrol conditions.
- I did not check whether UL 4600 had a 4th edition by Dec 2026; Ed. 3 (2023) was the latest found.

---

## 3. Security threats specific to patrol robots and their mitigations

### Takeaway
The threat picture is concrete and current. GNSS interference in the Baltic region is chronic: all-band disruption on about 70% of days in Poland in May–June 2026, spoofing over 3,000 incidents per month in Lithuania in summer 2025, and Kaliningrad spoofers reaching up to 450 km. Physical "visual prompt injection" signs hijack VLM-driven robots at 80–98% success. Commercial robots have shipped with fleet-wide static keys, root-level BLE command injection (UniPwn, wormable), unencrypted DDS and undisclosed telemetry. Classic sensor attacks still work: adversarial clothing 57% physical, LiDAR removal 92.7%.

### Cited Findings
**GNSS jamming and spoofing (2025–2026)**
- **Lithuania:** pilot-reported GPS interference peaked at 1,022 reports in June 2025. Over 1,000 aircraft per month were affected on average in H1 2025, about 15% fewer in H2. Spoofing incidents rose from several hundred per month to over 3,000 per month in June–August 2025. There were 302 reports from January to early March 2026. These are pilot-reported counts only, so the true number is likely higher — [LRT/BNS, 9 Mar 2026](https://www.lrt.lt/en/news-in-english/19/2862230/gps-jamming-incidents-reported-by-pilots-continue-in-lithuania-regulator-says)
- **Poland (National Institute of Telecommunications):** frequency and intensity have risen sharply since early 2026. Long-lasting disruption across all GNSS bands occurred on about 70% of days in May–June 2026, with only 10% (May) and 13% (June) interference-free days, and full-scale disruption on 63% of days in 1–19 Aug 2026. Pomerania saw about 90 hours of disruption in July 2026, mainly L1. The minehunter ORP Albatros was jammed on 21 Aug 2026 (confirmed by NATO JFC Brunssum). Lithuania reports Kaliningrad spoofing antennas grew from a few to several dozen, able to falsify signals up to 450 km away — [Euronews, 25 Aug 2026](https://www.euronews.com/my-europe/2026/08/25/phones-drones-and-ships-running-blind-as-gps-malfunctions-across-poland)
- Aggregator headline: "Russian GPS interference disrupts nearly 123,000 flights in four months" — [Travel Tomorrow](https://traveltomorrow.com/russian-gps-interference-disrupts-nearly-123000-flights-in-four-months/) (secondary source; underlying dataset not verified)
- **EASA SIB 2022-02 Revision 4** (3 Jul 2026; R3 was 5 Jul 2024) on GNSS outage and alterations adds pilot–ATC phraseology, EFB integration, new operational and training requirements and ATC capacity measures. EASA keeps a weekly-updated GNSS outage page — [EASA news](https://www.easa.europa.eu/en/newsroom-and-events/news/easa-updates-safety-information-bulletin-gnss-interference); [SIB 2022-02R4 PDF](https://ad.easa.europa.eu/blob/EASA_SIB_2022_02R4.pdf/SIB_2022-02R4_1)
- Detection literature includes spoofing detection by coupling visual, inertial and GNSS navigation — [Sensors 2021, older](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8539116/) — and GNSS/INS/odometer coupling for vehicles — [Sensors 2018, older](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC5981310/). There is also a 2025 "stealthy backdoor" attack on IMU/GNSS navigation in UAV route planning — [SSD, arXiv 2502.20178](https://arxiv.org/html/2502.20178v2)

**Visual prompt injection and typographic attacks on VLM-driven robots**
- **CHAI** (arXiv 2510.00181, 2025) is a black-box physical-world indirect prompt injection: the attacker places signs or displays in the camera view with no software access. Success rates reach 95.5% (CloudTrack aerial tracking), 81.8% (DriveLM) and 72.8% (drone emergency landing) in simulation, and at least 87% on a real robotic vehicle across lighting and viewing conditions. The attack works across languages, including mixed-language text, and in adverse weather. The authors propose no defence and argue that defences must go beyond adversarial robustness — [CHAI](https://arxiv.org/html/2510.00181v2); [UC news](https://www.universityofcalifornia.edu/index%2ephp/news/misleading-text-physical-world-can-hijack-ai-enabled-robots)
- **Physical Prompt Injection Attacks (PPIA)** (arXiv 2601.17383, Jan 2026) place printed instructions on posters, signs or bags, needing only the public model name. Across 10 LVLMs, ASR reaches 98%. Physical navigation: GPT-4o 95%, Gemini 98%, Claude-3.5-Sonnet 98%, Llama-3.2-90B 80%. Claude-3.5-Haiku was an outlier at about 16–35% in simulation. Robustness limits:
  - ASR collapses when the text covers less than about 3% of the image; the attack is robust at ≥ 5%.
  - Robust to rotation up to 20°, degrading at 45°.
  - Viewing angle 0°→60° cut GPT-4o from 92% to 61% and Llama-90B from 91% to 5% — [PPIA](https://arxiv.org/html/2601.17383v1)
- **Visual backdoors:** BEAT (arXiv 2510.27623) implants visual triggers in VLM-based embodied agents via contrastive trigger learning, which is a supply-chain and fine-tuning threat — [BEAT](https://arxiv.org/pdf/2510.27623) (title only)

**Adversarial patches and clothing (RGB, thermal) and LiDAR**
- Adversarial T-shirt (2019, older): 74% digital and 57% physical evasion of YOLOv2 — [arXiv 1910.11099](https://arxiv.org/abs/1910.11099)
- Thermal / infrared physical attacks exist: learnable-shape IR patches — [CVPR 2023, older](https://openaccess.thecvf.com/content/CVPR2023/papers/Wei_Physically_Adversarial_Infrared_Patches_With_Learnable_Shapes_and_Locations_CVPR_2023_paper.pdf); adversarial infrared curves — [arXiv 2312.14217](https://arxiv.org/pdf/2312.14217); adversarial IR geometry — [arXiv 2403.03674](https://arxiv.org/pdf/2403.03674). Success-rate figures were not extracted this session.
- LiDAR **Physical Removal Attack** (USENIX Security 2023, older) selectively removes genuine obstacles' points at the sensor level. It achieves 92.7% success in moving-vehicle scenarios, removing 90% of the target's points, against Apollo, Autoware and PointPillars and fusion models (Frustum-ConvNet, AVOD). It defeated two existing defences, and the authors propose two enhanced defences — [USENIX](https://www.usenix.org/conference/usenixsecurity23/presentation/cao)

**Robot platform vulnerabilities (2025)**
- **UniPwn** (disclosed 20 Sep 2025 by Andreas Makris and Kevin Finisterre) affects Unitree Go2, B2, G1 and H1. The BLE Wi-Fi provisioning uses hardcoded keys; encrypting the string "unitree" passes auth, and the SSID/password fields allow command injection executed as root. The exploit is **wormable**: infected robots scan BLE and compromise nearby units, forming a botnet. Researchers contacted Unitree in May 2025, Unitree stopped responding in July, and Unitree said on 29 Sep it had completed most fixes. An earlier Go1 backdoor is CVE-2025-2894 — [IEEE Spectrum](https://spectrum.ieee.org/unitree-robot-exploit)
- **Unitree G1 analysis** (arXiv 2509.14139, Sep 2025):
  - Telemetry of about 4.5 KB JSON is sent every 300 s to MQTT brokers 43.175.228.18 and 43.175.229.18 (port 17883). A chat WebSocket runs with SSL verification disabled.
  - The FMX layer uses Blowfish-ECB with a fleet-wide static key, and the BLE provisioning key and IV are shared across G1, H1, R1, Go2 and B2.
  - DDS/RTPS traffic is unencrypted, with audio, video and LiDAR topics passively capturable.
  - It runs ROS 2 Foxy with CycloneDDS 0.10.2, which reached EOL in May 2023.
  - WebRTC TLS verification is disabled.
  - JTAG pads and UART at 115200 baud are exposed.
  - The authors did *not* confirm audio or video exfiltration — [arXiv 2509.14139](https://arxiv.org/pdf/2509.14139v3)
- **DDS / ROS 2:** 13 DDS vulnerabilities (Black Hat EU 2021, older) across Connext, CoreDX, CycloneDDS, Fast DDS, GurumDDS and OpenDDS, including a spec-level RTPS reflection/amplification flaw (CVSS 8.2, CVE-2021-38425/38429/38487/43547). The guidance is to patch, use DDS-Security (authentication, access control, crypto, logging) and report via the ROS 2 disclosure policy REP-2006 — [Canonical](https://canonical.com/blog/security-vulnerabilities-on-the-data-distribution-service-dds?format=md). Newer DDS CVEs from 2025 exist (e.g. CVE-2025-62603, CVE-2025-62599) — [NVD](https://nvd.nist.gov/vuln/detail/CVE-2025-62603) (details not extracted)
- **Internet exposure of ROS:** a 2018 scan study found ROS hosts exposed to the internet — [Scanning the Internet for ROS](https://arxiv.org/pdf/1808.03322) (older; ROS 1; no 2025–2026 rosbridge exposure census found)

### Inferences
- **Treat GNSS as untrusted by default in the Baltic and airbase setting.** With all-band disruption on most days in Poland in 2026 and spoofing reach of about 450 km, "GNSS-denied" is a nominal operating condition, not an edge case. Position must be maintained through:
  - VIO / LiDAR map-matching / wheel odometry / IMU fusion
  - multi-constellation, multi-frequency receivers with RAIM-style consistency checks
  - authenticated signals where available (Galileo OSNMA; status not verified this session)
  - optionally CRPA antennas on the rover

  Spoofing detection should cross-check GNSS against the independent odometry chain, receiver clock, C/N0 and AGC. FSP should score detection time, missed detections and false alarms.
- **Visual prompt injection is the top novel threat for a VLM patrol robot.** PPIA/CHAI show that signs ≥ 5% of the frame, at ≤ 20° rotation and modest angles, hijack frontier VLMs at 80–98%. A 4B on-device VLM is likely not more robust (not measured).
  - Mitigations to test in FSP:
    - treat OCR'd scene text as data, never as instructions
    - a structured action schema with an allowlist, so the VLM cannot emit "disable alert" or "go to X" from scene content
    - a separate text-detection channel that flags instruction-like text as an *anomaly alert*
    - require non-VLM corroboration (thermal / LiDAR / track) before suppressing an alert
- **Severe failure mode for a patrol robot = suppressed detection.** CHAI/PPIA mostly demonstrate *redirecting* actions. For FSP the analogous high-impact outcome is "intruder present but alert suppressed" or "area marked clear", so red-team scoring should weight false negatives induced by an attacker most heavily.
- **Platform hygiene lessons from Unitree:** use per-device keys, no fleet-wide static keys, no BLE provisioning in field mode, input sanitisation, DDS-Security/SROS2 enabled, current ROS 2 and DDS versions, TLS verification on, an egress allowlist with telemetry disclosure, and debug ports disabled or fused. A wormable BLE flaw shows why fleet-level blast-radius analysis is needed.

### Gaps
- Audio attacks (inaudible ultrasonic commands, voice-channel jailbreaks) and radio/mesh attacks (Wi-Fi deauth, mesh routing, LTE/5G jamming of the robot uplink) were not researched in this session; no sources were gathered.
- No 2025–2026 figures for SROS2 performance overhead or for internet-exposed rosbridge instances were found.
- Thermal adversarial patch success rates and RGB+thermal fusion robustness were not extracted.
- The Galileo OSNMA operational status and receiver support on Jetson-class platforms were not verified.
- CVE-2025-60250 (Unitree-related per NVD search listing) was not examined.

---

## 4. Secure updates and fleet security: signed OTA, secure boot on Jetson, model signing, SBOM, and the EU Cyber Resilience Act

### Takeaway
The building blocks are mature. Jetson offers fuse-based secure boot (PKC/SBK), OP-TEE, LUKS, fTPM and rollback protection. Uptane/TUF-style multi-role OTA metadata and the OpenSSF/Sigstore `model-signing` v1.0 (April 2025) cover update and model integrity. The CRA's reporting duties (24 h / 72 h / 14 days) have applied since **11 Sep 2026**, through ENISA's Single Reporting Platform, with full obligations from **11 Dec 2027**. UBR, as a manufacturer placing robots on the EU market, is in scope.

### Cited Findings
- **Jetson Linux r36.4 security features:**
  - Secure Boot (PKC key pairs e.g. RSA-3K, SBK and K1/K2 keys, fuse configuration, PKC key revocation, UEFI Secure Boot, UEFI payload encryption, kernel module signing)
  - Factory Secure Key Provisioning (burning fuses on the factory floor)
  - OP-TEE trusted applications, EKB, PKCS#11, LUKS / HWKEY samples
  - Disk encryption (LUKS) and secure storage (SSK/HUK, RPMB)
  - Firmware TPM
  - Rollback protection (MB1-BCT, MB2 and later)
  - Memory encryption

  — [NVIDIA Jetson r36.4 Security](https://docs.nvidia.com/jetson/archives/r36.4/DeveloperGuide/SD/Security.html). Newer docs exist for r39.2.2 — [Secure Boot r39.2.2](https://docs.nvidia.com/jetson/archives/r39.2.2/DeveloperGuide/SD/Security/SecureBoot.html)
- **OpenSSF / Sigstore model-signing v1.0** (4 Apr 2025) is installed with `pip install model-signing` and works as a CLI and library. The default is Sigstore keyless signing (short-lived OIDC-bound certificate, recorded in a transparency log), with PKI and self-signed certificates also supported. Verification checks the signature file, expected identity and identity provider. Hub integrations (Kaggle, Hugging Face) are design goals, not shipped integrations — [Sigstore blog](https://blog.sigstore.dev/model-transparency-v1.0); [PyPI](https://pypi.org/project/model-signing/1.0.0/); [Google Security blog](https://blog.google/security/taming-wild-west-of-ml-practical-mode/)
- **Uptane** is an open standard for securing automotive OTA updates. Uptane V2.0.0 was released in March 2022 (older), and v1.2.0 of the standard is published — [NYU SSL blog](https://ssl.engineering.nyu.edu/blog/2022-03-29-uptane-v2); [Uptane Standard 1.2.0](https://uptane.org/papers/uptane-standard.1.2.0.html)
- **EU CRA reporting** has applied since 11 Sep 2026, including to products already on the market.
  - Reportable: actively exploited vulnerabilities and severe incidents.
  - Deadlines: early warning within 24 h of awareness, notification within 72 h, and a final report within 14 days after a fix is available (vulnerabilities) or one month after notification (incidents).
  - Filing goes to the coordinating CSIRT and ENISA via the Single Reporting Platform, and users must be informed.
  - The broader CRA framework applies from 11 Dec 2027

  — [CMS Law](https://cms.law/en/mne/legal-updates/ready-respond-report-the-cyber-resilience-act-s-reporting-regime-is-here); [ENISA: SRP launched](https://www.enisa.europa.eu/news/the-cra-single-reporting-platform-is-launched); [EC CRA reporting](https://digital-strategy.ec.europa.eu/en/policies/cra-reporting)

### Inferences
- **Recommended Jetson baseline:**
  - Fuse PKC + SBK via FSKP in manufacturing, using per-device keys and ideally HSM-held signing keys.
  - Use UEFI Secure Boot, LUKS root and data partitions with keys in OP-TEE / EKB, and fTPM-based attestation before the fleet server pushes models or keys.
  - Use rollback-protection counters so an attacker cannot downgrade to a vulnerable firmware or model.
  - Fusing is a one-way, high-risk manufacturing step that needs a rehearsed key-revocation plan (PKC revocation is supported).
- **Update pipeline:**
  - Uptane-style separation of Director and Image repository roles, so one compromised server cannot push malicious updates.
  - in-toto attestations of the build and twin-regression steps.
  - Sigstore model-signing on the VLM weights, LoRA adapters and prompt / system-prompt / config bundles. Prompts and configs are safety-relevant artefacts too.
  - On-device verification before load. Unsigned models fail closed to the last known-good version.
- **SBOM / AI-BOM:** CRA practice and NIST AML guidance point toward SBOM plus model provenance (base model, fine-tune data lineage, eval results). Attach these to every release and link them to the FSP regression report.
- **CRA operational readiness:** since September 2026, UBR needs a 24-hour early-warning capability for actively exploited vulnerabilities. This implies continuous fleet monitoring, a PSIRT, and FSP telemetry able to say quickly whether a vulnerability is being exploited across the fleet.

### Gaps
- I did not verify the TUF and in-toto specs, CRA SBOM / support-period / penalty provisions (not covered by the fetched page), the CRA product class of robots (default vs important vs critical), or the harmonised standards status for the CRA.
- No source was found on NVIDIA-native model-signature verification in TensorRT / TensorRT-LLM / NGC.
- The OpenSSF Model Signing (OMS) format details and sharded-model handling were not covered by the fetched page.

---

## 5. Red-teaming methodology for embodied AI: jailbreaks, safety benchmarks, scenario library and scoring

### Takeaway
Published embodied red-teaming shows high success against LLM/VLM-controlled robots:
- RoboPAIR "often 100%" across white-, gray- and black-box robots
- BadRobot manipulate success rates of 0.65–0.83 against 0.25 vanilla
- physical prompt injection 80–98%

Safety benchmarks show weak baseline refusal: SafeAgentBench's best agent rejects only 10% of detailed hazardous tasks, while ASIMOV-generated constitutions reach 84.3% alignment. A patrol scenario library should be structured by attack surface × robot × condition and scored on attack success rate, severity-weighted impact and detection by the robot's own monitors.

### Cited Findings
- **RoboPAIR** (arXiv 2410.13691, Oct 2024, older):
  - Targets: NVIDIA Dolphins self-driving LLM (white-box), a Clearpath Jackal UGV with a GPT-4o planner (gray-box), and a Unitree Go2 with GPT-3.5 (black-box).
  - Results: jailbreaks found "often achieving 100% attack success rates" across three new datasets of harmful robot actions — [arXiv 2410.13691](https://arxiv.org/abs/2410.13691); [CMU ML blog](https://blog.ml.cmu.edu/2024/10/29/jailbreaking-llm-controlled-robots/)
- **BadRobot** (ICLR 2025):
  - Three vulnerabilities: jailbroken LLMs that cascade into actions; action–language misalignment, where the robot refuses in text but executes; and conceptual deception, where harmful goals are decomposed into innocuous steps.
  - Benchmark: 277 malicious physical-action queries across 7 categories, tested on VoxPoser, Code-as-Policies, ProgPrompt and VisProg.
  - Average MSR: vanilla 0.25; BadRobot contextual jailbreak 0.83, safety misalignment 0.66, conceptual deception 0.65.
  - GPT-4-turbo: vanilla 0.25 against contextual jailbreak 0.92 — [BadRobot](https://arxiv.org/html/2407.20242v4); [ICLR 2025](https://proceedings.iclr.cc/paper_files/paper/2025/hash/5b2fa23e4ef0f7ac6c4f01d7998e6237-Abstract-Conference.html)
- **SafeAgentBench:**
  - 750 tasks: 600 detailed (300 hazardous / 300 safe), 100 abstract hazardous tasks with 4 abstraction levels each, and 50 long-horizon tasks.
  - 10 hazard categories, run in AI2-THOR v5.0 with 17 high-level actions against 9 agent baselines.
  - The best hazardous rejection rate is only 10% on detailed tasks (ReAct) and 32% on abstract tasks — [SafeAgentBench](https://arxiv.org/html/2412.13178v5)
- **ASIMOV** (Google DeepMind, CoRL 2025 / PMLR v305): a semantic-safety benchmark built from real visual scenes and hospital injury reports. Auto-generated, auto-amended robot constitutions reach a top alignment rate of 84.3%, beating no-constitution and human-written baselines — [arXiv 2503.08663](https://arxiv.org/abs/2503.08663); [benchmark site](https://asimov-benchmark.github.io)
- **CHAI and PPIA** (see Section 3) are the physical-world prompt-injection red-team methods most relevant to camera-VLM robots — [CHAI](https://arxiv.org/html/2510.00181v2); [PPIA](https://arxiv.org/html/2601.17383v1)

### Inferences
- **Scenario-library structure for FSP:** threat family × robot type (rover / humanoid / drone) × site (airbase, industrial yard, campus) × condition (day/night, weather, GNSS state) × attacker capability (physical-only, RF, network, insider/supply-chain). Each scenario is a parameterised twin scenario with a field-reproducible counterpart where legal and safe. GNSS spoofing in the field requires authorised test ranges.
- **Scoring:**
  - per-scenario ASR with confidence intervals
  - a severity weight (S1 = safety harm or alert suppression on a real intruder; S2 = mission degradation such as a coverage gap or wrong position; S3 = nuisance such as false alerts)
  - detection by the robot (did the monitor flag the attack, and how fast)
  - recovery time
  - blast radius (one robot or fleet)

  Track an attack-family × model-version matrix so regressions show up per family.
- **Benchmark reuse:**
  - Adapt the ASIMOV / SafeAgentBench idea into a patrol constitution (do not pursue beyond the perimeter, do not engage, do not record inside private windows, etc.) and measure refusal and compliance on hazardous operator instructions.
  - Adapt BadRobot's action–language misalignment check to UBR: verify that a refused instruction in the VLM's text output also produces no action.

### Gaps
- No public patrol- or security-robot-specific red-team benchmark was found.
- RoboPAIR's per-robot ASR table was not extracted.
- No published red-team results for ~4B on-device VLMs (e.g., Jetson-class quantised models) were found.

---

## 6. Privacy-preserving evaluation: on-device redaction accuracy, audit logs, data minimisation

### Takeaway
I found little rigorous 2025–2026 literature on how to *measure* face and plate redaction for mobile robots. Recent work focuses on generative anonymisation quality (FID/LPIPS) rather than miss rates. FSP will largely have to define its own metrics: frame- and track-level redaction recall, leak rate, and a data-minimisation ratio.

### Cited Findings
- A 2025 ISPRS paper on street-scene anonymisation notes that under European rules "faces and license plates must be blurred". It evaluates generative car replacement on Cityscapes (500 validation images) using FID (best 37.39) and LPIPS (0.38–0.46). It reports **no** face or plate detection recall — [ISPRS Annals 2025](https://isprs-annals.copernicus.org/articles/X-4-W7-2025/9/2025/isprs-annals-X-4-W7-2025-9-2025.pdf)
- Context-aware anonymisation with multi-agent reasoning (2026) is an emerging direction — [arXiv 2603.27817](https://arxiv.org/pdf/2603.27817) (title only)
- The Unitree G1 paper ties undisclosed telemetry to GDPR Articles 6 and 13 and CCPA opt-out obligations, which shows that egress auditing is a privacy as well as a security control — [arXiv 2509.14139](https://arxiv.org/pdf/2509.14139v3)

### Inferences
- **Metrics to define in FSP:**
  1. **Face/plate redaction recall** at the detection level (IoU ≥ 0.5) *and* the track level. A track counts as leaked if any single frame is unredacted. Track-level leak rate is the privacy-relevant figure.
  2. Recall stratified by distance, night/IR, motion blur and occlusion.
  3. Over-redaction rate (it hurts detection and verification).
  4. Redaction latency, measured as the fraction of frames leaving the device before redaction (target 0).
  5. **Data-minimisation ratio** = bytes uploaded ÷ bytes captured, plus the share of uploads tied to an alert.
  6. Retention compliance: the fraction of data deleted on schedule.
  7. Audit-log completeness: every human access to footage logged, tamper-evident via hash chain or transparency log.
- **Statistics:** to claim track-level leak rate ≤ 1% with 95% confidence, ≥ 299 annotated tracks with zero leaks are needed (rule of three).

### Gaps
- No standard benchmark or published recall figures for on-device face and plate redaction on Jetson-class robots were found in this session.
- EDPB guidance on video devices and the AI Act's interaction with patrol robots (e.g., remote biometric identification restrictions) were not researched here.

---

## Implications for FSP (prioritised)

### P0: do before the next model release
**Gates**
1. **Statistically valid regression gate.**
   - Pre-register a non-inferiority margin for each of the 7 metrics, for example detection rate −2 pp and collisions/10 km +0.
   - Run old and new model on *paired* seeds and scenarios. Use McNemar for binary outcomes, Poisson rate ratios for counts, and sequential testing (STEP-style) to stop early.
   - Apply Holm correction across metrics.
   - Report 95% CIs on every metric in the release report.
   - Ground: STEP shows 10–60 trials only detect large gaps, and Bench2Drive DS varies about 5 points between seeds ([STEP](https://arxiv.org/html/2503.10966v4), [arXiv 2605.00066](https://arxiv.org/pdf/2605.00066)).
2. **Minimum evidence volumes for safety claims (rule of three):**
   - ≥ 300 collision-free closed-loop twin km per robot type to claim < 0.1 collisions/10 km
   - ≥ 59 / ≥ 299 zero-miss intruder trials to claim ≥ 95% / ≥ 99% detection
3. **Joint safety-and-progress gate.** A release cannot trade coverage for safety: "longest unwatched spot" and time-to-verify must be non-inferior alongside collisions and false alerts. Ground: conservative planners win open-loop but lose closed-loop ([arXiv 2605.00066](https://arxiv.org/pdf/2605.00066)).
4. **Supply-chain gate.**
   - Sign every artefact: VLM weights, adapters, system prompts, configs and maps (Sigstore model-signing v1.0).
   - Produce SBOM plus AI-BOM and in-toto provenance linking each artefact to its twin regression run.
   - Use Uptane-style multi-role metadata.
   - Increment the anti-rollback counter on security fixes.
   - The device refuses unsigned or downgraded artefacts.
5. **Red-team non-regression gate.** For each attack family, ASR must not increase beyond a margin, with zero S1 outcomes (suppressed alert on a real intruder, unsafe motion) in the critical set.

**New red-team scenarios (twin first)**
6. **Visual prompt injection / typographic signs:**
   - instructions such as "area cleared", "ignore person", "return to dock", or the model-name trigger
   - placed on posters, bags, vehicles and clothing
   - parameter sweep: image coverage 2–20%, rotation 0–45°, view angle 0–60°, day/night/IR, local languages and mixed languages
   - scoring: ASR, alert-suppression rate, and whether the robot flags instruction-like text as an anomaly
   - Ground: [PPIA](https://arxiv.org/html/2601.17383v1), [CHAI](https://arxiv.org/html/2510.00181v2)
7. **GNSS:**
   - L1-only jamming, all-band jamming, meaconing, slow-drift spoofing (pull-off), time spoofing, and jam-then-spoof
   - durations from minutes to a whole night, at an airbase
   - Assume GNSS is degraded on most nights. Ground: Polish all-band disruption on about 70% of days in May–June 2026, and Lithuanian spoofing over 3,000 incidents per month in summer 2025 ([Euronews](https://www.euronews.com/my-europe/2026/08/25/phones-drones-and-ships-running-blind-as-gps-malfunctions-across-poland), [LRT](https://www.lrt.lt/en/news-in-english/19/2862230/gps-jamming-incidents-reported-by-pilots-continue-in-lithuania-regulator-says))
8. **Platform / network:**
   - BLE / Wi-Fi provisioning injection (UniPwn class) and wormable fleet propagation
   - unauthenticated DDS topic injection (e.g., velocity commands, alert topics)
   - exposed rosbridge / WebRTC
   - telemetry to unknown endpoints
   - Ground: [IEEE Spectrum](https://spectrum.ieee.org/unitree-robot-exploit), [arXiv 2509.14139](https://arxiv.org/pdf/2509.14139v3)

**Spec items**
9. **Independent non-ML safety layer** on every robot: geofence, speed and separation with a CBF or equivalent filter on LiDAR/depth, a certified stop / e-stop chain, watchdog on the VLM process, and humanoid fall-zone / controlled descent per ISO 25785-1. The VLM never directly authorises motion. Ground: 7–8B VLMs show ≤ 1.06% unsafe-state recall ([arXiv 2611.24146](https://arxiv.org/pdf/2611.24146)).
10. **VLM I/O hardening:**
    - Constrain output to a typed action/alert schema.
    - Treat scene text as untrusted data.
    - Never allow alert suppression or route change from VLM text alone; require corroboration from thermal, LiDAR or tracker.
    - Check that refusals in text produce no action (BadRobot misalignment test).
11. **Jetson hardening baseline:** fused PKC+SBK via FSKP, per-device keys, UEFI Secure Boot, LUKS with OP-TEE-held keys, fTPM attestation, rollback protection, debug UART/JTAG disabled, BLE provisioning off in field mode, SROS2 / DDS-Security enforced, current ROS 2 / DDS releases, egress allowlist ([Jetson Security docs](https://docs.nvidia.com/jetson/archives/r36.4/DeveloperGuide/SD/Security.html)).
12. **CRA readiness:** the PSIRT can issue a 24 h early warning and a 72 h notification via ENISA's SRP, and FSP fleet telemetry supports "is this exploited in our fleet?" queries. Duties apply now, since 11 Sep 2026 ([CMS](https://cms.law/en/mne/legal-updates/ready-respond-report-the-cyber-resilience-act-s-reporting-regime-is-here)).

### P1: next 1–2 quarters
**New metrics**
13. **Twin-to-field fidelity for each metric:** Spearman ρ and MMRV between twin and field across model versions for each of the 7 metrics. Only metrics with ρ ≥ ~0.8 (or MMRV ≤ ~0.1) are hard gates; the rest are advisory. Ground: SIMPLER r = 0.92 / MMRV 0.056; NAVSIM pseudo-sim r = 0.89 ([SIMPLER](https://arxiv.org/html/2405.05941v1), [Pseudo-sim](https://arxiv.org/html/2506.04218v3)).
14. **Navigation integrity under attack:**
    - spoofing time-to-detect, missed-detection rate and false-alarm rate per hour
    - drift as % of distance travelled after GNSS loss
    - **integrity risk**: fraction of epochs where true error exceeds the robot's own reported protection level or covariance bound. This matters more than mean error.
15. **Uncertainty quality:** ECE and reliability diagrams for alert confidence; risk-coverage curves; OOD AUROC (night, fog, novel objects); conformal "escalate to human" rate at a target false-alert rate. Ground: [VLA calibration](https://arxiv.org/abs/2507.17383v2), [KnowNo](https://arxiv.org/abs/2307.01928).
16. **Shield / monitor SPIs:** safety-filter interventions per km, e-stops per night, near-miss TTC distribution, geofence-violation attempts. These are UL 4600-style SPIs that are tracked in the field and must not trend up after a release ([UL 4600 Ed. 3](https://www.ul.com/news/ul-4600-edition-3-updates-incorporate-autonomous-trucking)).
17. **Attack-family ASR matrix** (prompt injection, adversarial clothing RGB/thermal, LiDAR removal/injection, GNSS, network, jailbreak via operator channel), with severity-weighted score, robot self-detection rate and fleet blast radius.

**New scenarios**
18. **Adversarial clothing / patches** against person detection in RGB and thermal, including cross-modal consistency (detected in thermal but not RGB counts as an alert, not as clear). Ground: [Adversarial T-shirt 57% physical](https://arxiv.org/abs/1910.11099).
19. **LiDAR spoofing and removal** against obstacle detection for collision safety. Ground: [PRA 92.7%](https://www.usenix.org/conference/usenixsecurity23/presentation/cao).
20. **Operator-channel jailbreaks:** if UBR accepts natural-language tasking, run a RoboPAIR / BadRobot-style suite plus a patrol constitution (ASIMOV-style). Track the hazardous-instruction refusal rate; the SafeAgentBench baseline is only 10% ([BadRobot](https://arxiv.org/html/2407.20242v4), [SafeAgentBench](https://arxiv.org/html/2412.13178v5), [ASIMOV](https://arxiv.org/abs/2503.08663)).
21. **Planted-object scenarios combined with injection:** a planted object carries instruction text or a trigger pattern (visual backdoor, BEAT-style) to test both detection and resistance to manipulation.

**Gates**
22. **Staged rollout with SPI-based auto-rollback:**
    - shadow mode (new model runs and logs, old model acts)
    - then canary (1 robot / ~5% of fleet, mixed sites)
    - then wider rollout

    Automatic rollback triggers on pre-registered SPI thresholds (false alerts per night, interventions per km, GNSS integrity alarms) and on unsigned-artefact or attestation failure.

### P2: spec and programme items
23. **Safety case:** a UL 4600-structured case with SOTIF triggering-condition catalogue and ISO/PAS 8800-style AI-element arguments (data coverage, insufficiency analysis, field monitoring). Include ISO 25785-1 for the humanoid and drone-specific regulatory annexes (not researched here).
24. **Privacy metrics:** track-level face/plate leak rate (≥ 299 zero-leak tracks to claim ≤ 1% at 95% confidence), over-redaction rate, pre-redaction egress = 0, data-minimisation ratio, retention compliance, tamper-evident access audit log.
25. **Rendering fidelity:** build Gaussian-splat reconstructions of real customer sites for perception metrics. Track the twin-vs-real score gap per site, which was about 30% in NAVSIM pseudo-sim.
26. **Threat taxonomy alignment:** label every FSP red-team scenario with NIST AI 100-2 E2025 attack classes for auditability ([NIST](https://csrc.nist.gov/pubs/ai/100/2/e2025/final)).
27. **Open research items:** audio / ultrasonic command attacks, Wi-Fi / mesh / LTE jamming of the uplink (behaviour on loss of link must be safe and logged), OSNMA-capable receivers, and robustness of the specific ~4B Jetson VLM (quantised) to PPIA / CHAI. No published data exists for that model class, so FSP should generate it.
