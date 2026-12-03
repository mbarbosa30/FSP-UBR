# UB Robotics (UBR), the patrol-robot landscape, and EU/Portuguese rules for patrol robots with on-board AI (as of 3 Dec 2026)

Method note: ubrobotics.com and its 15 "field notes" were read with WebFetch on 3 Dec 2026. Direct curl to ubrobotics.com was refused by this session's egress proxy (HTTP 403), uplink.ubrobotics.com refused automated fetch (robots disallowed), and the Wayback Machine was blocked, so I could not compare the current site with older versions. LinkedIn was not fetched. Everything about UBR below comes from UBR's own pages, its Hugging Face model card and its store page, so it is self-reported. Nothing was independently verified unless a third party is cited.

## Q1. What UBR actually is, offers and claims today (verify/correct the prior understanding)

### Takeaway
UBR now presents itself as a software company: "we build the intelligence, not the robots". Its three products are UBR Simulator, UBR Brain and UBR Station, aimed at "resilient autonomy for critical infrastructure" under GPS and RF jamming. It is an early-stage team of about 5 people (Lisbon base implied), in NVIDIA Inception since June 2026, and its wins so far are hackathons and pitch competitions (EUDIS Portugal 1st place on the Tekever track, worth €5,000, and the swisstech Choice Award). No paying site deployments are named. The prior understanding is partly right and partly wrong. Correct: a ~4B open VLM, a Jetson (Orin Nano 8 GB), UBR-001, the humanoid "Jorge", drones, Station with one operator, the simulator, and on-robot data. Unsupported or contradicted: a "Cosmos-based" model (conflicting statements), fence sensors, named sites (ports, substations, airbases, forests), "training on-site", and a mature GPS-free mesh.

### Cited Findings
**Positioning and products (homepage)**
- Page title: "UB Robotics · Resilient autonomy for critical infrastructure". Tagline: "Building a brain for every robot". Hero: "When the signal dies, the robot keeps thinking." — [ubrobotics.com](https://ubrobotics.com)
- **UBR Simulator:** "Digital twins built from a customer's maps, plans, and sensor data". Red-team simulations of attacks, failures and bad weather. Recommends robots and sensors "sized to your budget". The demo graphic shows "100%" beside "Perimeter secured". This is a marketing graphic, not a measured result. — [ubrobotics.com](https://ubrobotics.com)
- **UBR Brain:** onboard AI that "runs entirely on the edge, no cloud". Keeps working under GPS and RF jamming. Ships on UBR robots and "fits other ground, air, and humanoid hardware". Badges: Offline, GPS-denied, RF-jammed, Any hardware. — [ubrobotics.com](https://ubrobotics.com)
- **UBR Station:** coordinates ground, air and humanoid robots "from different makers as one system". "One operator supervises many robots". Integrates with the customer's existing systems. — [ubrobotics.com](https://ubrobotics.com)
- UBR says it "build[s] the intelligence, not the robots". The stack has three parts: Simulator, Brain and Station. — [UBR field note, 26 Oct 2026](https://ubrobotics.com/field-notes/gtc-berlin-dia-do-exercito)
- Intended workflow: one person gives a mission. Station turns it into machine-level assignments. The operator approves. Machines execute locally, report progress, and "stay safe when communications degrade". The customer hypothesis is that emergency-response and defence organisations have more machines than qualified operators. — [UBR field note, 26 Aug 2026](https://ubrobotics.com/field-notes/ubr-stack-out-of-the-lab)
- Target sectors stated: defence, critical infrastructure and emergency response. Tagline: "Offline-first autonomy for the contested, disconnected field". — [UBR NATO DIANA note, 28 Jun 2026](https://ubrobotics.com/field-notes/nato-diana-2027)

**Compute and AI models (the key correction)**
- Product stack: speech in, then "an open 4-billion-parameter vision-language model that decides and calls tools", then speech out, then motor control over serial. It runs offline on a **Jetson Orin Nano 8 GB**. — [UBR field note, 7 Aug 2026](https://ubrobotics.com/field-notes/selected-nvidia-open-models-codefest); also [UBR field note, 15 Jul 2026](https://ubrobotics.com/field-notes/nvidia-open-models-codefest)
- **Hugging Face model card "UBR-Nav-E4B"** (org `ubr-physical-ai`, last updated 4 Aug 2026): described as a navigation fine-tune of **"Gemma 4 E4B"**, a "~4B open vision-language model". License "not-released". "Nothing — no weights, no dataset, no code." Input is one camera frame plus the goal as a bearing and range. Output is ego waypoints (x, y, heading). Global routing is handled by a separate deterministic layer. The fine-tune is "not deployed". The base model runs on the robot as an offline voice interface. — [Hugging Face: ubr-physical-ai/UBR-Nav-E4B](https://huggingface.co/ubr-physical-ai/UBR-Nav-E4B)
- **Cosmos: conflicting statements.** "Cosmos 3 Edge (released 20 July) was evaluated and ruled out for this use." "Nemotron 3 Nano 4B" (llama.cpp on Orin Nano 8 GB) is a planned comparison candidate. — [UBR field note, 7 Aug 2026](https://ubrobotics.com/field-notes/selected-nvidia-open-models-codefest). Contradicted by: "The UBR Brain runs Cosmos locally on an NVIDIA Jetson inside a custom enclosure" (GTC Berlin, Oct 2026). — [UBR field note, 26 Oct 2026](https://ubrobotics.com/field-notes/gtc-berlin-dia-do-exercito)
- Simulation results for the nav fine-tune: the base model collided in 99 of 100 held-out scenes. The first fine-tune headline of "0 collisions" was later found to be wrong (49% collisions on a held-out matrix, caused by memorisation). Closed-loop goal reach was 0/4 at first. It then rose 12% → 40% → 85%, and reached 92% with no prior map (12 mazes). There is "No sim2real validation". — [HF model card](https://huggingface.co/ubr-physical-ai/UBR-Nav-E4B); [UBR field note, 7 Aug 2026](https://ubrobotics.com/field-notes/selected-nvidia-open-models-codefest); [UBR field note, 4 Aug 2026](https://ubrobotics.com/field-notes/three-weeks-bench-to-field)
- Navigation is graded on "collision rate, not trajectory error". The fine-tune cost is "under two hours on one consumer card". — [UBR field notes, 15 Jul](https://ubrobotics.com/field-notes/nvidia-open-models-codefest) and [7 Aug 2026](https://ubrobotics.com/field-notes/selected-nvidia-open-models-codefest)
- Architecture: the learned controller is not deployed to hardware. "Deterministic layers own the map, routing, sensing, and pose." — [UBR field note, 4 Aug 2026](https://ubrobotics.com/field-notes/three-weeks-bench-to-field)

**Robots and sensors (demonstrated, lab or event scale)**
- The development robot is tracked. Its sensors are a lidar ring, sonar and a camera. Over 18 hours of missions it built a map of 60 named places and relocalised using 15 landmark votes. On "go back to the drone" it drove 2.7 m and stopped within 350 mm of the computed goal. A drone search succeeded on mission 6 of 6. Failures included a 78.8° tip, gimbal-only views of the target, and confusion with a "blue and white robot". On the 8 GB Jetson the context window was cut from 8192 to 4096 tokens after 14 GPU crashes per day. — [UBR field note, 8 Aug 2026](https://ubrobotics.com/field-notes/robot-drives-back-to-what-it-remembers)
- Published failures: a stair-leg collision that no onboard sensor detected (which led to a "progress watchdog"); a crossing person missed (a walking person was stopped at 448 mm); a 53° tilt with self-rescue; a false FOUND caused by a leading prompt. First go-to-position arrived 178 mm off. A find-target run in unknown space took 15 stops over ~5 m, arrived 284 mm off, with zero interventions. — [UBR field note, 4 Aug 2026](https://ubrobotics.com/field-notes/three-weeks-bench-to-field)
- **UBR-001:** yellow body marked "UBR 001". At GTC Berlin it ran a live outdoor search ("find a suitcase in the crowd") with onboard cameras and depth sensing. It also appeared at Web Summit (10 Nov 2026). — [UBR field note, 26 Oct 2026](https://ubrobotics.com/field-notes/gtc-berlin-dia-do-exercito); [UBR field note, 16 Nov 2026](https://ubrobotics.com/field-notes/web-summit-week-demo-or-die)
- **"Jorge (humanoid)"** went through Web Summit security scanners and walked the floor. — [UBR field note, 16 Nov 2026](https://ubrobotics.com/field-notes/web-summit-week-demo-or-die). UBR also integrated a **Unitree G1** humanoid into its stack at EUDIS. — [UBR field note, 22 Oct 2026](https://ubrobotics.com/field-notes/eudis-defence-hackathon-leiria)
- **Pato** is a €499 (launch price, down from €699) bipedal duck learning kit for ages 14+. It is 42 cm tall, with 14 Feetech motors, a Radxa Zero 3W, a camera and a balance sensor, and is based on open-source Open Duck Mini v2. It is on preorder/waitlist. — [store.ubrobotics.com/pato](https://store.ubrobotics.com/pato)
- A customer's broken small forklift was repaired in 2 hours and is "slated to receive a UBR brain". This is the only customer reference, and the customer is unnamed. — [UBR field note, 31 Oct 2026](https://ubrobotics.com/field-notes/brain-surgery-pato-new-allies)
- The physical stack that went to the European Defense Tech Festival (Brandenburg airfield) was one UGV and one UAV, described as "development platforms". Gaps: sensors underperformed, machines were too slow, and drone restrictions applied. It was "useful enough to teach us, not reliable or polished enough to sell itself." — [UBR field note, 26 Aug 2026](https://ubrobotics.com/field-notes/ubr-stack-out-of-the-lab)

**Mesh, GNSS-denied, coordination**
- EUDIS demo: the UBR Brain coordinated two UGVs, one UAV and a Unitree G1 under one operator. The UGVs search, the first finder triggers the drone to take off and confirm, and the G1 acknowledges. Claimed: when the link drops, robots find each other "over ESP-NOW peer radio" and converge, with 92% reaching the finder **in simulation**. Lab calibration was done with two boards. Range beyond 20–30 m is "not solved yet". — [UBR field note, 22 Oct 2026](https://ubrobotics.com/field-notes/eudis-defence-hackathon-leiria)

**Privacy and data handling**
- Flight recorder: continuous **video and audio** go into a ring buffer on the robot's disk, holding about 3 days. Replay "doesn't upload anything" and streams over the same encrypted path as live video. Footage stays on the machine unless an operator saves a clip. Events are labelled person/animal/vehicle/nothing with one sentence of description, and speech is transcribed. The robot refuses to record until it knows the current time (after a reboot it once believed it was 1970). — [UBR field note, 4 Aug 2026](https://ubrobotics.com/field-notes/black-box-robot-that-noticed)

**Company, team, partners, recognition**
- Team named at EUDIS: Filipe Martins, Francisco Leal, Rodrigo Capeleiro, Ruben Dinis, Pedro Oliveira. — [UBR field note, 22 Oct 2026](https://ubrobotics.com/field-notes/eudis-defence-hackathon-leiria). Footer: "UB Robotics Inc © 2026". — [UBR NVIDIA Inception note](https://ubrobotics.com/field-notes/nvidia-inception)
- NVIDIA Inception: accepted the week of 29 Jun 2026, giving access to "edge-AI tools and Jetson hardware". — [UBR field note, 29 Jun 2026](https://ubrobotics.com/field-notes/nvidia-inception). UBR was selected as one of 15 teams for NVIDIA's Open Models Codefest. — [UBR field note, 7 Aug 2026](https://ubrobotics.com/field-notes/selected-nvidia-open-models-codefest)
- EUDIS Defence Hackathon Portugal (Leiria, 15–17 Oct 2026): 1st place on the Tekever track "Motherships & Hybrid Swarms", with a €5,000 award from Tekever. UBR also field-tested at Naval-REX in Tróia. — [UBR field note, 22 Oct 2026](https://ubrobotics.com/field-notes/eudis-defence-hackathon-leiria)
- swisstech Choice Award at Slush Helsinki (18 Nov 2026), which comes with a 3-month Discovery Programme (Switzerland Innovation Park West EPFL). Francisco pitched "Autonomous robot fleets that patrol & protect critical infrastructure" at the EUDIS bootcamp in Warsaw. — [UBR field note, 23 Nov 2026](https://ubrobotics.com/field-notes/helsinki-and-warsaw-in-the-same-week)
- Mentor: Tõnu Niilo, Head of Concept Development and Experimentation at Milrem Robotics. PLMJ (a Portuguese law firm) "joined as a partner", with no terms given. — [UBR field note, 31 Oct 2026](https://ubrobotics.com/field-notes/brain-surgery-pato-new-allies)
- UBR submitted a bid to NATO DIANA's 2027 "Multidomain Autonomy of Uncrewed Systems" challenge. Outcome pending. — [UBR field note, 28 Jun 2026](https://ubrobotics.com/field-notes/nato-diana-2027)
- At Dia do Exército (24–25 Oct 2026) UBR showed the humanoid and a standalone UBR Brain unit at the Portuguese Army's innovation stand. — [UBR field note, 26 Oct 2026](https://ubrobotics.com/field-notes/gtc-berlin-dia-do-exercito)

### Inferences
- "Cosmos-based ~4B" should be dropped as a fact. The primary artefact (the HF model card) says the base is Gemma 4 E4B, and UBR says Cosmos 3 Edge was "ruled out" for navigation. The Oct 2026 "runs Cosmos locally" line may refer to a different component (for example scene reasoning) or a later change. FSP should describe the model as "an open ~4B VLM on Jetson Orin Nano 8 GB" until UBR confirms.
- UBR's real maturity is lab and event demos plus simulation. The deployed system is deterministic mapping and routing with a VLM for judgement and voice. The learned planner is not deployed, and peer-radio convergence beyond 20–30 m is unsolved. FSP's value can be exactly what UBR lacks publicly: rigorous patrol metrics, a regulatory and privacy layer, and site-scale simulation.
- "UB Robotics Inc" suggests a US-style corporation, although the team, events and Pato store are Portuguese. Legal domicile is unverified.
- UBR's culture of publishing mistakes and exact numbers (mm errors, crash counts) is a good template for how FSP should report metrics.

### Gaps
- I found no source for: fence sensors, "UBR Station on-site", "training on-site", named sites (ports, substations, airbases, forests), customers, funding or revenue, Jorge's exact platform (likely the Unitree G1, but this is not stated), UBR-001's drivetrain and specs, or the drone's make and model.
- uplink.ubrobotics.com and archived site versions could not be fetched. The prior claims may come from an older site version I could not see.
- The "taking-our-brain-on-the-road" (REPMUS) note was not fetched.

## Q2. How competitors build and sell patrol robots (2025–2026)

### Takeaway
The market splits into (a) wheeled security AMRs sold as a service with human remote monitoring (Knightscope, Cobalt AI); (b) quadrupeds (Spot, ANYmal, Vision 60) wrapped by integrators into patrol products with docks and remote SOCs (Asylon DroneDog, Securiton SecuriBotic); and (c) drone-in-a-box (Skydio Dock, DJI Dock 3, Percepto). Nearly all keep humans in the loop, rely on LTE or cloud links, and price at $75k–$300k per robot or as subscriptions. Public field evidence is thin, and many municipal pilots have ended.

### Cited Findings
**Knightscope (US, NASDAQ: KSCP)**
- Q3 2026 (quarter ended 30 Sep 2026): revenue $8.7M (+177% YoY), service revenue $8.6M including $6.6M from "Knightscope Security Force" (human guard services). Product revenue $0.1M, gross margin 5%, net loss $11.8M, cash $6.8M. K7 manufacturing has started, "Signals" orchestration software is in initial release, the "Autonomous Security Force" was unveiled at GSX 2026, and the H1 "Augmented Security Agent" wearable is in development. About $27M in renewals, bookings and awards since May 2026. — [Knightscope 8-K Ex.99.1, 12 Nov 2026](https://www.sec.gov/Archives/edgar/data/0001600983/000110465926126228/kscp-ex99d1.htm)
- Knightscope bought guard firm Event Risk LLC. 404 Media counts at least 21 security-robot deployments since 2015, of which at least 13 have ended. Examples: the NYC subway pilot was not renewed in 2024; Dublin, Ohio ended a 2-year pilot after less than 10 months ("did not fully meet our operational needs"); San Antonio airport declined a $21,000 one-year lease after a 1-month test (problems with badge scanning, navigation and door alarms). The article reports "$273 million in debt", a figure I could not reconcile with the 8-K. — [404 Media / Proof News, 10 Aug 2026](https://404media.co/the-roboguard-revolution-is-short-circuiting)

**Cobalt AI (formerly Cobalt Robotics)**
- Acquired by Dean Drako (Eagle Eye Networks) and renamed Cobalt AI. It sells indoor security AMRs with "human verified AI" (human-in-the-loop), alarm filtering, and Cobalt Monitoring Intelligence / Command Center that integrate video and access control. [Older source, June 2024.] — [The Robot Report](https://www.therobotreport.com/investor-dean-drako-acquires-cobalt-robotics/)

**Boston Dynamics Spot (and integrators)**
- Spot 5.1 security behaviour: on detecting a person, Spot pauses, activates AV lights, captures PTZ, panoramic and thermal images, raises an alert, then resumes its route. It was used for perimeter patrols at the FIFA World Cup 2026 (IBC Dallas, NY/NJ Stadium) and "escalates findings to trained staff for final review". Customers in 40+ countries. — [Boston Dynamics blog](https://bostondynamics.com/blog/securing-the-fifa-world-cup-2026/)
- Fortune puts data-centre Spot deployments at $175,000–$300,000 per robot depending on needs, with an estimated 2-year payback. — [Fortune, 17 Mar 2026](https://fortune.com/2026/03/17/robot-dog-patrols-data-centers-ai-infrastructure-buildout/). Electrek gives Spot's base price as $74,500 and says the DroneDog plus dock is "well over $150,000". These price figures conflict; they likely reflect base versus configured packages. — [Electrek, 25 Apr 2026](https://electrek.co/2026/04/25/they-took-r-jobs-new-dronedog-robot-security-guard-gets-to-work/)
- **Asylon DroneDog** (Spot + "PupPack" payload + "DogHouse" charging enclosure): EO and thermal cameras (20x optical zoom), AI/ML classifiers, DroneIQ patrol logic, cloud connectivity, LTE plus mesh with redundant uplinks, AES-256. It is operated through Asylon's Robotic Security Operations Center (RSOC) with live human analysts. Claimed 250,000+ automated missions and 150,000+ miles. — [Electrek, 25 Apr 2026](https://electrek.co/2026/04/25/they-took-r-jobs-new-dronedog-robot-security-guard-gets-to-work/)

**ANYbotics ANYmal (Switzerland)**
- Securiton's "SecuriBotic Agent ANYmal" carries zoom and thermal cameras, an ultrasound microphone, an LED spotlight and lidar. It patrols predefined routes autonomously, alerts the security centre on anomalies (for example "a hole in a fence"), integrates with a Perimeter Management System, and self-docks. The ANYmal X variant is certified ATEX/IECEx Zone 1 IIB. — [Securiton partner page](https://partner.securiton.de/robotics-security/securibotic-agent-anymal-1)
- ANYbotics began delivering the Ex-certified ANYmal X in Oct 2026 (headline only, not fetched). — [SiliconANGLE, 27 Oct 2026](https://siliconangle.com/2026/10/27/anybotics-begins-delivery-of-legged-inspection-robot-built-for-explosive-atmospheres/)

**Ghost Robotics**
- Markets quadrupeds for inspection and for military reconnaissance, intelligence and surveillance. — [Fortune, 17 Mar 2026](https://fortune.com/2026/03/17/robot-dog-patrols-data-centers-ai-infrastructure-buildout/). Vision 60 base-security trials at USAF bases date from 2020–21 (older, search titles only). — [Popular Science](https://www.popsci.com/story/technology/robotic-security-dogs-tyndall-air-force-base/)

**SMP Robotics**
- The Argus S5.2 PTZ IR IS wheeled outdoor robot was reviewed but not deployed in Caltrans' robot-guard study. — [Caltrans/AHMCT report, May 2025](https://dot.ca.gov/-/media/dot-media/programs/research-innovation-system-information/documents/final-reports/t4288-robot-guards-final-report-a11y.pdf)

**Drone-in-a-box**
- Skydio: 1,070 Dock systems deployed across public safety, critical infrastructure and defence in 3 countries, with 4M+ customer flights. A $9M+ US Air Forces Central contract covers securing Middle East airbases. One remote operator can oversee multiple drones from different Docks. — [DroneDJ, 7 Jul 2026](https://dronedj.com/2026/07/07/skydio-drone-dock-deployment-milestone/)
- DJI published SAIL III OSO declarations for Dock 3 / Matrice 4D to support SORA applications (search title only). — [DJI Enterprise](https://enterprise-insights.dji.com/blog/dock-3-and-matrice-4d-series-oso-declaration-sail)
- Percepto obtained an early BVLOS waiver under the European rules in 2022 (older, search title only). — [DroneLife, 2022](https://dronelife.com/2022/04/07/percepto-bvlos-waiver-first-under-new-european-drone-regulations/)

**Chinese vendors (search titles only, not fetched)**
- Unitree H2-X humanoid marketed for security and rescue ("8 hour battery life"). — [TechRadar](https://techradar.com/ai-platforms-assistants/unitree-reveals-its-h2-x-bodyguard-robot-a-kung-fu-humanoid-with-an-8-hour-battery-life-and-some-serious-martial-arts-skills). Unitree sells an "Intelligent Inspection Solution" for the electricity sector. — [Unitree](https://www.unitree.com/mobile/industry/electricity). Shanghai deployed robot dogs and drones for city patrols. — [Shanghai Daily](https://www.citynewsservice.cn/articles/shanghaidaily/news/shanghai-deploys-robot-dogs-drones-for-city-patrols-dmjb0gen)

### Inferences
- Incumbents sell outcomes (patrol hours, guard replacement) with a remote SOC, not autonomy per se. Knightscope's revenue is now mostly human guards. UBR's offline, any-hardware, one-operator thesis differs clearly from LTE/cloud/RSOC-dependent offerings like Asylon.
- Brand-agnostic orchestration (UBR Station) competes with Knightscope "Signals", Cobalt Command Center and Boston Dynamics Orbit. Integration with existing perimeter, VMS and alarm systems is the common expectation (Securiton PMS, Cobalt access control).

### Gaps
- Pricing for ANYmal security, Ghost and Chinese vendors was not found. No disclosed simulation or training approaches were found for Knightscope, Cobalt or Asylon.
- Percepto's 2025–26 status and SMP Robotics' current EU deployments were not verified.

## Q3. Metrics buyers care about; published benchmarks and field results

### Takeaway
No industry-standard benchmark exists. The best public field data is a Caltrans six-month DroneDog pilot. It shows that operational issues (battery, weather, power outages, RSOC human error, video quality) dominate, and that cost was roughly 2.6x a human guard. Buyers judge on missed events, uptime, escalation quality and cost per covered hour.

### Cited Findings
- Caltrans pilot: 2 DroneDogs at Shop 8, San Bernardino, 8 Mar – 8 Sep 2024, on a 112 h/week plan. Results:
  - Battery dropped ~31% per 30 min of patrol (0.7–1.4%/min). Average patrol distance was 1,186 m (robot A) and 1,130 m (robot B).
  - Events recorded in 6 months: fence damage 10, suspicious persons 3, unsecured assets 5, unsecured gates 13, unsecured vehicles 3.
  - Downtime incidents of 80, 56 and 72 h. Two power outages stranded both robots. Patrols paused in rain and snow. Video was 720p with no audio.
  - In a simulated break-in, the RSOC skipped a patrol and did not call police; the SOP criteria were "too subjective".
  - Cost: ~$142,000 for 2 robots over 6 months, versus $110,000/year for one guard. Only 1 of 3 surveyed staff wanted expansion.
  - [Caltrans/AHMCT final report, 20 May 2025](https://dot.ca.gov/-/media/dot-media/programs/research-innovation-system-information/documents/final-reports/t4288-robot-guards-final-report-a11y.pdf)
- Municipal and airport buyers cancelled robots for failing operational needs (no incidents identified, navigation and door-alarm issues). — [404 Media, Aug 2026](https://404media.co/the-roboguard-revolution-is-short-circuiting)
- UBR's own metric set: model latency, mission completion, operator workload and failure behaviour. — [UBR field note, 26 Aug 2026](https://ubrobotics.com/field-notes/ubr-stack-out-of-the-lab). Collision rate rather than trajectory error. — [UBR field note, 15 Jul 2026](https://ubrobotics.com/field-notes/nvidia-open-models-codefest)
- An AI video-monitoring vendor (RAD "SARA") claims an 85% false-alarm reduction (search title only; not a robot benchmark). — [SecurityInformed, Aug 2025](https://www.securityinformed.com/news/sara-ai-reduces-false-alarms-85-co-14733-ga-co-1621422944-ga.1755676152.html)

### Inferences
- An FSP metric dashboard should cover:
  - detection recall per event class (fence breach, open gate, person, vehicle)
  - false alarms per patrol-hour
  - % of the route covered per shift
  - availability (uptime excluding weather and charging)
  - time-to-verify and time-to-escalate
  - operator interventions per hour, and robots per operator
  - cost per covered hour versus a guard
  - missed-patrol rate
- Caltrans shows human SOP and RSOC failure is a first-class failure mode, so the simulator should model operator behaviour, not only robots.

### Gaps
- I found no independent, peer-reviewed detection or false-alarm benchmark for security robots, and no vendor-published uptime figures.

## Q4. EU and Portuguese regulatory, safety and privacy constraints

### Takeaway
The binding near-term items are these:
- **GDPR plus Portuguese private-security law (now):** 30-day retention in the private-security regime, sound recording banned without CNPD authorisation, and mandatory signage.
- **AI Act prohibitions (since 2 Feb 2025):** no real-time remote biometric identification by law enforcement, no workplace emotion recognition, no untargeted facial scraping.
- **CRA vulnerability reporting (since 11 Sep 2026).**
- **Machinery Regulation (from 20 Jan 2027):** ML-based safety functions need a notified body; logs, cybersecurity and supervisor intervention are required.
- **SORA 2.5 only, from 1 Jan 2027**, for specific-category drones.
- **NIS2 duties of the host sites** (Portugal DL 125/2025).

AI Act high-risk obligations were postponed by the Digital Omnibus to 2 Dec 2027 (Annex III) and 2 Aug 2028 (Annex I). Machinery-covered products are taken out of the AI Act's direct application and handled through the Machinery Regulation.

### Cited Findings
**EU AI Act (Reg. (EU) 2024/1689) and Digital Omnibus**
- Article 5 prohibitions apply from 2 Feb 2025. They include untargeted scraping to build facial-recognition databases (5(1)(e)), emotion inference in workplaces and education (5(1)(f)), biometric categorisation inferring sensitive traits (5(1)(g)), and "real-time" remote biometric identification in publicly accessible spaces for law enforcement except where "strictly necessary" for listed objectives (5(1)(h)). — [AI Act Explorer, Art. 5](https://artificialintelligenceact.eu/article/5/)
- Annex III high-risk categories:
  - Point 1 covers biometrics: remote biometric identification, biometric categorisation by sensitive attributes, and emotion recognition. Verification whose "sole purpose" is confirming a claimed identity is excluded.
  - Point 2 covers "safety components in the management and operation of critical digital infrastructure, road traffic, or in the supply of water, gas, heating or electricity".
  - [AI Act Explorer, Annex III](https://artificialintelligenceact.eu/annex/3/) (third-party rendering; verify against the OJ)
- Digital Omnibus on AI: the Council gave its final green light (page dated 30 Jun 2026). New dates: stand-alone high-risk systems 2 Dec 2027, product-embedded 2 Aug 2028 (originally 2 Aug 2026). "Products covered by the machinery regulation are exempted from direct applicability of the AI Act". The Commission may instead add AI health-and-safety requirements via secondary legislation under the Machinery Regulation. Sandbox deadline moves to 2 Aug 2027. — [EEAS / Council press release](https://eeas.europa.eu/delegations/chile/artificial-intelligence-council-gives-final-green-light-simplify-and-streamline-rules_en)
- Provisional agreement was reached 6 May 2026. Article 50 transparency (for example disclosing AI interaction) stays on its original date of 2 Aug 2026. The AI-literacy duty is softened to "support". — [Gibson Dunn](https://www.gibsondunn.com/eu-ai-act-omnibus-agreement-postponed-high-risk-deadlines-and-other-key-changes/)

**Machinery Regulation (EU) 2023/1230**
- Applies from 20 January 2027. Annex I Part A covers safety components and machinery with embedded systems "using self-evolving machine learning approaches" that ensure safety functions; these require a notified body (Module A self-assessment is not allowed).
- For AI-enabled machinery: stay within the manufacturer's defined limits, record safety-critical decisions, and let operators intervene.
- 1.1.9 "Protection against corruption": identify and protect critical software and data, and log software and configuration changes.
- 1.2.1: control systems must withstand malicious third-party attempts; tracing logs and safety-software versions must be kept for 5 years.
- [UL Solutions](https://www.ul.com/resources/navigating-new-eu-machinery-regulation-eu-20231230). OJ metadata: adopted 14 Jun 2023, published 29 Jun 2023. — [EUR-Lex](https://eur-lex.europa.eu/eli/reg/2023/1230/oj/eng)

**Cyber Resilience Act (Reg. (EU) 2024/2847)**
- Vulnerability and incident reporting obligations for products with digital elements started 11 Sep 2026. — [European Commission news, 11 Sep 2026](https://commission.europa.eu/news-and-media/news/safer-and-more-secure-digital-products-2026-09-11_en); [CMS](https://cms.law/en/bel/legal-updates/ready-respond-report-the-cyber-resilience-act-s-reporting-regime-is-here)

**NIS2 in Portugal**
- Decreto-Lei 125/2025 transposes NIS2. Essential and important entities must use a formal risk methodology and meet minimum measures at basic (39), substantial (75) or high (91) levels. Initial notification of a significant incident is due "no prazo de 24 horas" via the MyCiber platform, and CNCS issued the implementing regulation (22 Jun 2026). — [PwC Portugal](https://www.pwc.pt/pt/temas-actuais/dl-125-2025.html); [ECO, 22 Jun 2026](https://eco.sapo.pt/2026/06/22/cncs-publica-regulamento-que-concretiza-regime-juridico-da-ciberseguranca/)

**GDPR and video (EDPB Guidelines 3/2019, v2.0 adopted 29 Jan 2020 — older but current)**
- Lawfulness rests on necessity and legitimate interest. Consider less intrusive measures first (fencing, lighting).
- Retention: "especially when beyond 72 hours", more justification is needed.
- Signs: a layered warning sign naming the purposes and the controller, with a second layer of information.
- Face detection without unique identification is not Art. 9 processing. Templates used to recognise people across locations bring it under Art. 9, which usually needs explicit consent, with a non-biometric alternative offered.
- Privacy by design: mask or pixelate irrelevant areas, and deactivate unnecessary functions (including audio).
- A DPIA is required for systematic large-scale monitoring of publicly accessible areas.
- [EDPB Guidelines 3/2019 PDF](https://www.edpb.europa.eu/system/files/documents/files/file1/edpb_guidelines_201903_video_devices_en_0.pdf)

**Portugal: private security law (Lei 34/2013, as amended by Lei 46/2019), Art. 31**
- Recordings are kept encrypted for **30 days** and then destroyed within 48 h.
- Mandatory sign: "Para sua proteção, este local é objeto de videovigilância", identifying the security operator (name and alvará or licence) and the data controller.
- "É proibida a gravação de som" unless the CNPD has given prior authorisation.
- Art. 3(1) defines private-security services, including surveillance of premises and alarm monitoring by receiving/monitoring centres.
- [PGDL consolidated text](https://pgdlisboa.pt/leis/lei_mostra_articulado.php?nid=1924&tabela=leis)

**Drones (EU / EASA / Portugal)**
- SORA 2.5 was signed 15 Sep 2025.
- ED Decision 2026/010/R (signed 16 Nov 2026, published 20 Nov 2026): SORA 2.0 and two older PDRAs cease to be acceptable means of compliance on **1 Jan 2027**.
- The PDRAs are reduced to S01, G01 and G02. EU versions allow drones over 25 kg MTOM. G01/G02 use a population limit of fewer than 5 people/km², and pilots need STS theory and STS-02 practical credentials.
- ED-318 GeoJSON geozones are expected from 1 Jan 2027, and an EASA opinion is due by end-2026 on turning the PDRAs into standard scenarios.
- [DroneXL, 23 Nov 2026](https://dronexl.co/2026/11/23/easa-sora-2-0-ends-january-1-pdra-ed-318/); [EASA ED Decision 2026/010/R](https://www.easa.europa.eu/document-library/agency-decisions/ed-decision-2026010r)
- EASA's eSORA tool and SAIL III means of compliance (2025) support specific-category authorisations. — [EASA press release, 9 Oct 2025](https://www.easa.europa.eu/en/newsroom-and-events/press-releases/easa-presses-accelerator-support-drone-operations-eu)
- Portugal: aerial image capture by drone needs Autoridade Aeronáutica Nacional authorisation via e-AAN. Only requests filed 10 days ahead are guaranteed a decision, and military or national-security airspace may need Air Force coordination. [Older source, Jan 2019.] — [Pplware](https://pplware.sapo.pt/gadgets/e-aan-autorizacao-captar-imagens-drone)
- UBR itself hit drone restrictions (weather, airspace) at the Berlin event. — [UBR field note, 26 Aug 2026](https://ubrobotics.com/field-notes/ubr-stack-out-of-the-lab)

**Standards**
- ISO 13482 (service-robot safety), edition 2, is at the FDIS approval stage (50.00) and replaces ISO 13482:2014. It covers personal and professional/commercial service robots and excludes industrial and medical robots. — [ISO](https://www.iso.org/standard/83498.html)
- ISO 3691-4:2020 (driverless industrial trucks) is listed as withdrawn. Its scope excludes public zones, which it points to ISO 13482. — [ISO](https://www.iso.org/standard/70660.html)

### Inferences
- **AI Act classification of FSP and the UBR Brain.**
  - Person, vehicle and animal *detection* without identification is not "remote biometric identification" and falls outside Annex III(1) and GDPR Art. 9, per the EDPB distinction.
  - Adding face recognition, cross-site re-identification, or emotion or "intent" inference would move FSP into high-risk territory, or into a ban (emotion recognition at workplaces such as guarded industrial sites).
  - Patrol and security AI at an electricity or water site is probably not a "safety component in the management and operation" of the supply, but autonomous inspection that triggers operational actions could be. This needs legal review.
- **Machinery Regulation exposure.** A mobile patrol robot is machinery. If its safety functions, such as collision avoidance, depend on ML with evolving behaviour, it needs a notified body from 20 Jan 2027. UBR's own architecture (deterministic layers own pose and routing; the learned controller is not deployed) is the compliant pattern: keep ML out of safety functions, or freeze it.
- **Audio.** UBR's continuous audio recording conflicts with Lei 34/2013 Art. 31(9) where a licensed private-security operator runs the system, and with EDPB data-minimisation advice. Audio should be off by default in Portugal.
- **Retention.** The private-security regime's 30 days caps retention for security videosurveillance in Portugal. UBR's ~3-day ring buffer is within it and close to the EDPB 72 h benchmark.
- **NIS2 supply chain.** Ports, energy and water operators are NIS2 entities and will push supplier-security requirements (incident reporting, asset inventories) onto FSP and UBR contractually, in addition to CRA product duties.

### Gaps
- I did not verify in-session: the CRA full-application date (generally given as 11 Dec 2027), IEC 62443, EN 50131 (intruder alarm systems), EN 50518 (monitoring centres), the current ISO 3691-4:2023 edition, the exact Machinery Regulation essential-requirement numbering for autonomous mobile machinery (supervisor function), and the Omnibus OJ publication date.
- Whether Portugal requires a security-company licence (alvará) for robot-based patrol, and CNPD's current position on mobile or robotic cameras and audio, were not confirmed. CNPD and gov.pt pages failed to load.
- The Portuguese national drone law updates after 2019 (ANAC/AAN under EU 2019/947) were not checked.

## Implications for FSP

### Takeaway
Reposition FSP as the measured, compliant patrol layer on top of UBR's offline Brain and Station: site-scale simulation, honest metrics, and a built-in EU/Portuguese compliance profile. Correct the stated UBR facts accordingly.

### Cited Findings
These recommendations rest on the findings above, notably:
- UBR's Simulator, Brain and Station claims — [ubrobotics.com](https://ubrobotics.com)
- the model card — [HF](https://huggingface.co/ubr-physical-ai/UBR-Nav-E4B)
- ESP-NOW limits — [UBR EUDIS note](https://ubrobotics.com/field-notes/eudis-defence-hackathon-leiria)
- flight-recorder design — [UBR black-box note](https://ubrobotics.com/field-notes/black-box-robot-that-noticed)
- Caltrans field data — [Caltrans](https://dot.ca.gov/-/media/dot-media/programs/research-innovation-system-information/documents/final-reports/t4288-robot-guards-final-report-a11y.pdf)
- Lei 34/2013 Art. 31 — [PGDL](https://pgdlisboa.pt/leis/lei_mostra_articulado.php?nid=1924&tabela=leis)
- EDPB 3/2019 — [EDPB](https://www.edpb.europa.eu/system/files/documents/files/file1/edpb_guidelines_201903_video_devices_en_0.pdf)
- the Omnibus — [Council/EEAS](https://eeas.europa.eu/delegations/chile/artificial-intelligence-council-gives-final-green-light-simplify-and-streamline-rules_en)
- Machinery Regulation — [UL](https://www.ul.com/resources/navigating-new-eu-machinery-regulation-eu-20231230)
- SORA and ED-318 — [DroneXL](https://dronexl.co/2026/11/23/easa-sora-2-0-ends-january-1-pdra-ed-318/)

### Inferences

**Patrol simulator / digital twin (browser 3D)**
1. **Comms-denied modes.** Add GNSS-denied, GNSS-spoofed ("GPS may give false positions") and RF-jammed scenarios. Model peer radio as ESP-NOW-like, with a configurable range (default 20–30 m reliable) and a "converge on finder" behaviour. Show UBR's 92% sim convergence as the baseline to beat.
2. **Realistic failure injection** taken from UBR's published failures:
   - tip/rollover at 51–53° with track cut-off
   - undetected low obstacles (stair legs) caught by a progress watchdog
   - missed crossing persons
   - VLM false positives from leading prompts and look-alike objects
   - featureless-wall covariate shift
   - clock-unknown boot state
3. **Operations realism** taken from Caltrans:
   - battery about 31% per 30 min (parameterised per platform)
   - dock and charge cycles
   - weather pauses (rain and snow)
   - site power outages stranding robots
   - multi-day downtime events
   - operator and SOP errors (a skipped patrol, a missed escalation)
4. **Metrics panel.** Show:
   - detection recall per event class (fence damage, open gate, unsecured asset, person, vehicle — the Caltrans classes)
   - false alarms per patrol-hour
   - route coverage %
   - availability
   - time-to-verify and time-to-escalate
   - interventions per hour and robots per operator
   - collision rate (UBR's metric)
   - mission completion and model latency
   - cost per covered hour versus a guard (Caltrans: ~$142k for 2 robots over 6 months vs $110k/yr per guard)
5. **Red-team scenarios** matching UBR Simulator claims: intruder at a fence, cut fence, jammer, spoofed GNSS, bad weather. Report results with confidence intervals, never "100% perimeter secured".
6. **Privacy layer in the twin.** Add privacy masking zones (EDPB para. 129), audio-off zones, signage placement, and retention timers (PT security regime 30 days; EDPB 72 h benchmark), shown as visible site-policy objects.
7. **Drone layer.** Add ED-318 GeoJSON geozone import from 1 Jan 2027, PDRA parameter checks (population under 5 per km² for G01/G02, containment for S01), weather limits, and a flag for a Portuguese e-AAN aerial-imagery authorisation.
8. **Human-in-the-loop flow** matching UBR Station: mission → assignments → operator approval → local execution → progress reports, with degraded-comms behaviour.

**Integration spec (FSP ↔ UBR Brain/Station)**
1. **Event schema** aligned with UBR's black-box index:
   - timestamp-pointer into the on-robot ring recording
   - class (person/animal/vehicle/nothing)
   - one-sentence description and confidence
   - pose and map place-name (UBR's named-place map)
   - sensor provenance (camera, lidar, sonar, depth)
   - two-viewpoint verification flag
   - model ID and version
2. **Data residency.** Raw video stays on the robot. FSP pulls only events and operator-saved clips, over the encrypted replay path. No continuous cloud upload. Make this an explicit API contract.
3. **Biometric guardrails.** No face templates and no cross-site re-ID. Provide a hard-disable flag and an audit log proving it, to stay outside AI Act Annex III(1) and GDPR Art. 9 and away from the Art. 5 bans (no emotion or "intent" inference at workplaces).
4. **Audio.** Default OFF for Portuguese deployments unless a CNPD authorisation reference is configured. Speech-to-text events are only allowed where lawful.
5. **Retention and signage config.** Set retention per site (max 30 days in PT security; recommended ≤72 h unless justified). Signage metadata: operator name, alvará or licence, and controller.
6. **Safety and Machinery Regulation readiness.**
   - FSP must not inject ML into safety functions; keep it to deterministic collision and stop layers.
   - Log safety-relevant decisions and operator interventions, with software and model versions.
   - Use tamper-evident logs kept for 5 years.
   - Use signed software updates.
7. **Cyber (CRA and NIS2).** Provide an SBOM, a vulnerability-disclosure contact, and incident-export formats able to support a host's 24-hour NIS2 initial notification (MyCiber in PT). Keep asset inventory endpoints.
8. **Alarm and VMS integration.** Output to licensed alarm-monitoring centres and perimeter management systems (as competitors do: Securiton PMS, Cobalt access-control integration). Carry the escalation SOP state machine with objective criteria (the Caltrans lesson).
9. **Model reporting.** Expose base model (currently a "~4B open VLM", Gemma 4 E4B per the model card), quantisation, context limit (4096 tokens on Orin Nano 8 GB) and measured latency, so buyers can audit.

**Concept website**
1. **Fix the facts.**
   - Say UBR "builds the intelligence, not the robots".
   - Say Brain runs "an open ~4B VLM on Jetson Orin Nano 8 GB". Do not say "Cosmos-based" unless UBR confirms; its own notes conflict.
   - Name UBR-001 and the humanoid as development and demo platforms.
   - Do not list ports, substations, airbases or forests as UBR sites or customers. Use UBR's stated sectors: defence, critical infrastructure, emergency response.
   - Drop "fence sensors" and "training on-site" unless UBR supplies sources.
2. **Lead with honest, measured numbers** in UBR's style (published mistakes, mm-level errors). Avoid "100% secured" claims. Show sim versus field clearly; UBR's model card itself says "no sim2real".
3. **Add a "Compliance by design" page** with a timeline:
   - AI Act bans (since Feb 2025)
   - Art. 50 transparency (Aug 2026)
   - CRA reporting (Sep 2026)
   - SORA 2.0 ends (1 Jan 2027)
   - Machinery Regulation (20 Jan 2027)
   - AI Act high-risk (2 Dec 2027 / 2 Aug 2028)

   Commitments to state: no biometric ID, audio off by default in PT, on-robot data, 30-day max retention, DPIA template.
4. **Differentiate** against cloud/LTE/RSOC models (Asylon, Knightscope): offline and GNSS-denied operation, any-hardware, one operator. Acknowledge the evidence gap the market has (404 Media: at least 13 of 21 robot deployments ended) and offer a pilot-metrics framework as the answer.
5. **Use "patrol and verify, people stay in control"** as the messaging. It matches UBR's own pitch language. — [UBR field note, 16 Nov 2026](https://ubrobotics.com/field-notes/web-summit-week-demo-or-die)

### Gaps
- UBR's actual integration interfaces (ROS 2 or not, APIs, message formats) are not public. The spec items above are proposals that need confirmation with the UBR team.
