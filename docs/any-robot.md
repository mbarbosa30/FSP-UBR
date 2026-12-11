# One brain, many robots, any site

Checked against `fsp_patrol` on 11 Dec 2026, and again after the body input landed on `main`. The run on the machine now was started before that code and still keeps one body. Stage 1 below is the next run. Stages 2 to 5 are the rest of the way. Section D is the data, the design search, the worlds, and the red team that sit after it.

## North star

A robot of any kind arrives at a site it has never seen. It can be a rover, a drone, a humanoid, or a fixed mast, which is a robot that does not move. It drives or flies the perimeter once, and it is patrolling competently the same day. Within a week it is better than any hand-tuned route, because it learns from every hour every robot spends at every site.

The metric is time to competence: hours of new data before a new body or a new site beats a tuned loop. Drive that toward zero. A matrix score on bodies the brain already trained on is not that clock. The clock starts when the body or the site was absent from training.

The night in progress trains the site response head. The site brain holds one picture and decides who looks. The robot brain moves, senses, and can refuse, and it keeps listening when the link drops. Comms carries a cue of class, bearing, confidence, and time on the fastest radio that fits. Movement stays the loop for this run. The score is eyes within 30 seconds of the first sound, beside false alerts an hour.

This run is not end to end. In a patrol episode the eyes and ears are detection probabilities from the sensor table. The trained detector does not run on rendered frames. The brain chooses where to go and when to look, on top of those stats. Putting the real detector in the loop for a slice of episodes is the next step, and it is not this run. A fixed loop is one baseline. A mixed strategy over that loop (a random start and direction per rover) is the stronger one. It is not a solved Stackelberg equilibrium. The headline comparison is three training seeds. The checkpoint that continues is the median seed, not the best.

The run training now does not start the clock. It is one kit, three rovers, and the sites that recipe was pointed at. The code on `main` for the run after it draws a tracked body and a fleet size on each episode, holds the walker and Sines out, scores finds at one false-alert budget across the bodies training can see, and races the fielded body, a camera-only body, and the walker on the held-out site. It also rolls a sample of procedural worlds (sand, mud, snow, an inset fence) and the red-team library. `competence_hours` is 0 when the learned interval already clears the loop, and null when that sample has not crossed. A new fence is still a twin somebody builds by hand.

## Five stages

1. **Portable policy.** The body and the site are inputs. Unseen-body and unseen-site races. One system score. This is the next run, specified below.
2. **Sites that build themselves.** One drive produces the twin. Each site keeps a memory of what is normal, and the robots report what changed.
3. **One generalist across embodiments.** One model trained on tracked, legged, flying and fixed sensors. Each body gets a small adapter. The model is distilled per computer.
4. **A world model.** The site's dynamics are learned from logs. Patrols train in imagined nights against a learned intruder that adapts. The sim becomes data, which retires most of the `ASSUMED` tags.
5. **Fleet learning.** Every robot improves the one brain. Nothing ships except through a signed release and shadow mode. Operators talk to it in plain language, and it reports back the same way.

Stage 1 measures the clock on two held-out cells. It does not drive the clock to zero. Zero is a robot that is competent the day it arrives, which needs stages 2 and 3, and a week of being better than the loop, which needs stages 4 and 5.

## How a body and a site are loaded today

A training episode is built in `episode()` (`fsp_patrol/train.py`). With `FSP_BODY` unset, the rover count and the sensor list come from the process arguments, and the full recipe's old shape is 3 rovers and `camera,radar,lidar,mics` on every episode.

With `FSP_BODY=1`, which the full recipe now sets, each episode draws a body in `fsp_patrol/body.py` and appends that record to every candidate. The record is twelve numbers (`BODY_NF` in `env.py`): camera, radar, lidar, the array, and one mic, as present or absent; then field of view, eye height, top speed, mic count, battery, fleet size, and a thermal bit. The thermal bit is assumed. The night multiplier stays beside it. Missing sensors are zeros, and they are absent from the kit that can score a hit. The draw is the fielded kit, camera and radar, camera and lidar, hearing off, or one mic, and then each sensor in that kit is dropped with probability 0.2. About 15% of episodes are a humanoid instead: depth camera, 3D lidar, and the 4-mic array, with a 433 Wh pack. Walking on asphalt is 215 W, so that pack lasts about two hours. Eye height, field of view, patrol speed, and detection chances are assumed. The fleet is uniform from 1 to 6. Speed and battery for the tracked rows come from the sweep tables. The walker is not in the draw. The fifteen fence-and-battery numbers (`Patrol.NF`), plus five when the rovers are listening (`AUDIO_NF`), are unchanged in front of that record.

The action is the next node on the route graph, or staying put (`candidates`, `step`). Turning the camera to a sound happens inside `_listen`. It is not an action the policy chooses. `safe_mask` then refuses a move that cannot reach a charger with the reserve left. That is a battery guard on graph moves. It is not a per-body motion limit, and it is not an e-stop.

The field file (`field_cfg`) is one robot's uncertain numbers. On half the episodes (`FIELD_MIX_P` 0.5) each of those numbers is drawn from its own range. That draw still does not add or remove a sensor. The body draw does.

Sites come from two places. With probability `TWIN_P` (0.3) the episode uses the private twin `FSP_SITE` loads through `plan_from_twin`: a hand-written fence ring, building footprints, and optional coverage gaps. That toss also wins over a curriculum scenario, so the twin is a training site and not only a race. The other episodes are procedural layouts (`Site(1000 + seed % 400)`), or a scenario family when the toss says no. Sines is not that loader. A folder whose name was changed still refuses to train when its config name says Sines. A race there uses a private conversion: the site ring as the fence, and the tank shells as blocked squares. There is no coverage-gap file, so that race has one assumed dock as its key spot.

The one-at-a-time sweep (`fsp_patrol/specs.py`) still drives the ground-station rule, including an 8-mic row and a stronger 8-mic row, both assumed. After patrol, `fsp_patrol/pareto.py` rolls a joint sample with the learned policy. The default night is 48 designs on 8 sites. `PARETO_DESIGNS=260` is the larger pass. The walker is not in that sample.

The network width does not grow with the fleet. Teammates enter as the distance to the nearest one, and the fleet size is one number in the body record. The same weights can be rolled out at another rover count. With `FSP_BODY=1`, training practices 1 to 6. With it unset, a score at 6 is an extrapolation from a policy that only practiced 3.

The ear's capability is how often each intrusion is heard at the one-per-hour threshold, and how far that bearing is off. Macro F1, and the false-alarm count at the threshold that maximises it, answer a different question. They are not the number the patrol installs. The same split applies to the camera: person recall at a false-positive budget is what a patrol uses, and mAP50 is the training score across classes. The ears and the release gate are measured as follows. An over-budget ear used to be installed as a pointer: a cue slewed the camera, and an alert still needed the camera. That was a budget gate on the run that stopped at iteration 46. The next run treats the ear as its own sense. The contract is [next-run-listening.md](next-run-listening.md). Slew counts stay in the episode summary as one response, not as the find. The private-site race writes `twin_events.jsonl` for the 3-rover case: moves, arrivals, cues, slews, and detections, for the learned policy and the loop, on the same seeds. The recall gate compares person recall at 1 and at 5 false positives per 1,000 frames. With 125 person-free test frames both budgets allow zero false positives, so they are one threshold. The gate compares that threshold once. A drop still refuses the package. The comparison is two rates. It is not a paired test on the same people.

## Stage 1. Portable policy

One training distribution. Two cells that never enter it. The published claim is the cell that is both.

### Bodies in the episode

Each episode draws a body, then tells the policy what it drew.

The body record is short and fixed: sensors present (camera, radar, lidar, mics or one mic), camera field of view and eye height, top speed, microphone count, battery watt-hours, fleet size. It is concatenated onto every candidate, so the network grows by that many inputs and by nothing else. Missing sensors are zeros in that record, and they are absent from the kit that can score a hit.

Draws, all tracked platforms, from the sweep's own tables:

| Piece | Drawn from |
|---|---|
| Kit | Fielded (`camera, radar, lidar, mics`), camera+radar, camera+lidar, hearing off, one microphone. Each sensor also dropped on its own with a fixed probability, including inside the fielded kit. |
| Camera | Field of view and eye height from the tracked camera rows and the field file's ranges. These change the sim's detection chance and the line of sight. They do not re-render the detector's training images. |
| Speed and battery | The sweep's speed factors and battery packs, and the field file's ranges when the episode also takes the field draw. |
| Fleet | 1 to 6 rovers, uniform. |
| Site | As now: the private twin on 30% of episodes, procedural layouts otherwise. |

The field file remains one robot's numeric uncertainty. It is no longer the only way a body changes.

Held out of every training episode, and out of checkpoint selection:

- The walking platform (`go2` in `PLATFORMS`: head camera, lidar, no array, its own speed and battery).
- Sines.

Camera-only on the tracked rover is in the training draws (the kit row, and sensors switched off). It is not the unseen body. The unseen body is the walker, because its drive, eye height, and sensors are a different machine, not a subset of the fielded kit.

### The race

Same seeds, same arrivals, the learned policy and the loop.

|  | Private twin (in training) | Sines (never in training) |
|---|---|---|
| Fielded tracked body | In distribution | Unseen site |
| A tracked kit the training draw included | In distribution | Unseen site |
| Walking platform | Unseen body | The claim |

The claim cell is the walker on Sines, scored against the loop on those seeds. The other three cells are reported beside it. One strong cell with the fielded body on the private twin does not carry them.

The walker's detection chances, reach, and draw stay marked assumed, as `ASSUMED["go2"]` already lists them. The race does not turn those into measurements.

Sines stays the private conversion above: site ring, tank shells, one assumed dock. A hand-built building and coverage-gap twin would be a better site. It is not required for this race, and it is not a reason to train on Sines.

### What selects the checkpoint

Patrol validation, during training, is finds at one false-alert budget, averaged over sixteen bodies drawn from the training distribution on fixed seeds, on the validation sites. The same sixteen are scored at every check. Procedural validation sites are what that average sees. Sines and the walker are not in it. The humanoid is in that draw, so some of the sixteen bodies are it. Using the claim cell to pick a checkpoint would spend it. Two-sensor confirm and the camera slew are config switches, on for this run. The red team uses forty paired seeds and reports hold, win, or loss. After the checkpoint is chosen, copies are fine-tuned on the held-out site for the competence curve. Those copies do not replace the checkpoint. Field of view and eye height vary inside assumed ranges. A thermal bit is an assumed body-draw option beside the night multiplier.

The run's published number is that same average over the full matrix, including the two held-out axes. The claim cell is inside the published number and outside the selection number.

Eyes still stop on their own validation. The matrix is a patrol score. It does not rerun every detector epoch.

The per-stage logs stay (detector mAP, ear F1, navigation regret, patrol detect rate). They explain a result. They do not pick the patrol winner.

### Listening, stream, gate

The product is a site brain. The contract is [next-run-listening.md](next-run-listening.md): a drone heard by a parked rover, located with a second robot, eyes on it, team alerted. The score is time to detect, time to respond, and time to competence on a new site or body.

The gate pool is a few thousand person-free frames, enough that 1 per 1,000 and 5 per 1,000 are different thresholds (`allowed_fp` at least 1, which needs 1,000 empty frames, and a few thousand before the two budgets come apart). The pool is sim frames rendered for the gate, plus a disjoint slice of archive frames that never entered training. The 3,045 empty frames in the current training split are not eligible. The sealed test's 125 empty frames and the validation split's 197 are not enough on their own. The archive score table marks own-tyre frames; the saved pixels are a contact sheet, so the slice has to be cut from the recordings, not from that sheet.

Until that pool exists, the gate keeps comparing the single zero-false-positive threshold once, and a drop still refuses the package. Person recall remains a release gate. It is not the matrix score.

The parent comparison on the 190 people becomes a paired count on the same frames once both checkpoints are scored on the pool. Until that rescore, the gate says the comparison is unpaired.

### What this next run does not do

It does not re-render the detector on randomized mounts. Height and field of view change the patrol sim's detection chance only.

It does not change the action. The policy still picks the next graph node. The body vector tells it which machine it is steering. The motion it learned is still that graph.

The one-at-a-time sweep still drives the rule, and it stays in the report as that baseline. The joint sample after patrol drives the learned policy.

It does not distil a second network, and it does not ingest field logs as training episodes. Those are stages 3 and 5.

## Stage 2. Sites that build themselves

`plan_from_twin` reads a fence ring, building footprints, and optional coverage gaps that a person assembled. One drive should produce that same plan: the ring, the skyline that blocks sight, the cover, and the edges where the robot got stuck. Sines is the present gap. The race there is a ring and tank squares because the loader's three files were not in that twin.

Each site then keeps its own memory of what is normal. Anomaly on the eyes this run is using is AP50 0.507 on the pinned test, and it is a fixed class. The valuable report is "this is different from yesterday": a gate open, a new hole, a vehicle that has not been there. That is learned per site from the fleet's own hours, which is also what moves the competence clock after the first day.

On a body or a site outside the training draw, the policy falls back to the loop and says so. The loop is already the reference (`policy_loop`, the teacher when `TEACHER=loop`). Nothing in the network estimates that it is outside the draw. A same-day patrol on a new fence is that fallback plus the drive that just built the twin. Competence beyond the loop is the hours that follow.

A confirm or a dismiss on the station screen is a label for that memory. Shadow mode is read-only today. Those clicks are not written back as episodes.

## Stage 3. One generalist across embodiments

One model, trained on tracked rovers, legged robots, aircraft, and fixed masts. The platforms in the sweep today are the fielded tracked rover, a walking platform, and a small tracked platform. There is no aircraft and no fixed mast. A mast is the same policy with a fleet size of one and a speed of zero. An aircraft is a body whose motion is not the ground graph.

Each body gets a small adapter. The shared model is distilled to a size per computer, and latency is measured on that computer. The DGX ONNX runtime now has the CUDA provider (1.32.0, `CUDAExecutionProvider`). A DGX latency is still not a robot-computer latency. The current run's export had already closed on the CPU fallback before this provider was installed.

Three pieces have to land with the generalist, because a single graph action cannot steer all four embodiments:

- The policy outputs a goal: go to this fence point, stop and listen, turn the camera to this bearing, go charge. Each body's executor turns the goal into motion. `safe_mask` stays the battery guard it already is. This split is an architecture boundary. It is not a safety case. Motion limits and e-stops stay in the per-body layer under the executor, and this stage makes no safety claim for that layer.
- The detector's training images are rendered across camera height, field of view, and mount. Until then, a different eye is an assumed scale on the current recall.
- The sweep runs the learned policy. The rule stays in the table as the baseline. A ranking that moves only the rule is labelled as a rule ranking.

The detector has seven fixed classes. A site that needs "ladder" or "drone" needs a head that takes those words, on top of the trunk, without a new training run.

## Stage 4. A world model

The patrol sim is a hand-written physics table. Most platform numbers that no datasheet or log backs are listed in `ASSUMED` inside `specs.py`. Stage 4 replaces those tables with dynamics learned from logs, then trains patrols in imagined nights against an intruder that adapts. Being unpredictable is learned. The sim becomes data, which is what retires those tags.

`scenarios.py` already has six families plus the listening families: unseen layout, weather, a blind camera, comms loss, a decoy, low battery, and the audio scenes. Their pass bars are targets. They do not gate a package. They become the exam the world model has to pass, including night rain, a dead mic, lost comms, and the adaptive intruder. A mean detect rate does not replace that library.

Comms is part of that learned world. Every episode already flips a radio label between LTE and LoRa for the telemetry stream. Teammate positions freeze, and an alert is dropped, only when a `comms_loss` event is attached. Training episodes do not attach it. The scenario suite does, as an evaluation family. The missing piece is the message: the brain chooses what fits in a small packet, a bearing or a one-line summary, and the fleet still coordinates when those packets fail.

## Stage 5. Fleet learning

Every hour at every site updates the one brain. A release is signed, then shadow mode scores it against the teacher on the robot, and only then does it ship. `docs/robot-compatibility.md` already requires a per-robot capability manifest and a read-only shadow. The missing piece is the log-to-episode adapter and the signature that binds a matrix score, and later the competence clock, to a package.

Operators talk to it in plain language. "Watch the north gate tonight, the fence was cut there" is an instruction the policy can take, and the report back is the same kind of sentence: what changed, what it is unsure of, what it did. That channel is also the labelling path from stage 2. A dismiss is a label. A sentence about the north gate is a task.

## Section D. Data, the design space, worlds, and a red team

Checked on 11 Dec 2026. Licenses below were read from each dataset's own page, repository, or record that day. A license that could not be read is not a license we can train on. Public data is for pretraining and for checks. It is not the held-out exam, it does not enter the person-free gate pool, and it does not enter the Sines race.

### Datasets

The repo already filters audio by license. FSD50K keeps a per-clip allowlist, and CC-BY-NC clips are skipped unless someone asks for them. MUSAN is CC BY 4.0. VisDrone and COCO 2017 are already in the eye rehearsal. The code tags VisDrone as CC BY-SA 3.0 and the COCO annotations as CC BY 4.0. Those tags were not re-read upstream on this pass, so VisDrone's upstream license still needs that re-check before more of it is added.

Sets we can train on:

| Set | License as read | Use |
|---|---|---|
| GOOSE | CC BY-SA | Off-road terrain, RGB and near-infrared, more than one platform. Share-alike applies to derived data. |
| STARSS23 | MIT, on the Zenodo record | Real 4-channel direction. Indoor, and a different array, so it checks the ear. It does not replace the sim's assumed bearing error. |
| LeRobot sets on Hugging Face | Per dataset. Examples read: MIT, Apache-2.0, CC BY 4.0. Read the card before use. | The episode format for the log adapter: parquet frames, video, and `meta/info.json`. Almost all of it is arms. It is not patrol data. |
| Open X-Embodiment | Software Apache-2.0, other materials CC BY 4.0 on the repository README. Per-dataset licenses were not each opened. | The same limit. Recipes for a per-body adapter, not a fence. |
| AudioSet | Dataset CC BY 4.0, ontology CC BY-SA 4.0. The sound is on YouTube under YouTube's terms, which were not reviewed. | The label ontology and the published embeddings. Fetching the audio is a separate question. |
| DEMAND | The authors' description on Zenodo record 1227121 says CC BY-SA 3.0. The Zenodo metadata field says CC BY 4.0. We follow the authors' sentence. | Real environmental noise as training negatives only. Channel 1 of the 16 kHz files. Share-alike applies to that audio, so the excerpts stay on the training machine. It is not the hearing test. |

Sets that are checks only. No shipped weights are trained on them:

| Set | License as read | Check |
|---|---|---|
| RELLIS-3D | CC BY-NC-SA 3.0 | Off-road terrain classes. |
| CODa | CC BY-NC-SA 4.0 | Repeated routes in changing weather, for the per-site memory. |
| KAIST multispectral pedestrian | CC BY-NC-SA 4.0 | Whether thermal changes person recall at night, against the assumed night factor. |
| LLVIP | Non-commercial research, teaching, and personal use. Access is a request form. | The same night question, on very dark pairs. |
| ESC-50 | CC BY-NC for the full set. The ESC-10 subset is CC BY. | A small hearing sanity check. Training, if any, stays on ESC-10. |
| Voxel51 thermal person detector | The Hugging Face tag says CC BY 4.0. The upstream source of the images was not verified. | Not used until that source is known. |

TartanDrive, SCAND, and FLIR ADAS were dropped. Their dataset licenses could not be read. HIT-UAV was only found as a third-party mirror, so it was dropped too.

### The design space

The sweep changes one factor at a time, on one family of sites, and the ground-station rule drives every row. The combined stacks already overlap, so that search cannot see a trade-off.

What the sweep can vary today: camera settings, compute, three batteries, three speeds, four kits (camera, camera plus radar, camera plus lidar, camera plus radar plus lidar), night as a multiplier on the camera (thermal is that multiplier, not its own sensor column), hearing as none, one mic, the 4-mic array, that array with beamforming, an 8-mic array, or a stronger 8-mic array, fleet sizes 2, 3, 4 and 6, and the platforms already in `PLATFORMS`. The 8-mic rows are assumed. There is no body width or turning radius on the route graph. Radar and lidar are four fixed kits, not two independent switches inside a search. The joint sample varies the factors together.

The experiment that replaces it draws the factors together, first a Latin hypercube, then a search that walks the front. The factors are mics, night, lidar, radar, camera, fleet, speed, battery, and body shape (wheels, tracks, legs, footprint, camera height, turning radius). The result is the set of designs that no other design beats, on cost, finds at one false-alert budget, hours between charges, area kept fresh, false alerts, and watt-hours per find. One winner is the wrong report.

The learned policy drives the joint sample after patrol. The rule stays as the labelled baseline in the one-at-a-time table. The default sample is 48 designs. `PARETO_DESIGNS=260` is the larger pass, on the order of 1 to 3 hours of CPU. That duration is an estimate, not a measurement. It is not part of the run that is training now.

### Procedural worlds

`Site` already draws a seeded grid, a fence ring, buildings, roads, paving, grass, tall grass, banks, kerbs, rubble, a relief map, random chargers, and random key spots. Weather events cover rain, wind, fog, and animal noise. Day and night is one switch partway through the shift. A plan can also be loaded from a polygon.

The next run paints sand, mud, or snow when a site asks, insets that site's fence, and treats winter as snow on the grass. Those speeds are assumed. Rain on that run raises the chance of getting stuck. A wildlife event adds camera false alerts. The race scores `WORLDS` procedural sites, 48 unless you set it higher. Thousands is that same loop with `WORLDS=2000`. Day length is still one switch. A passing vehicle the camera can see, as its own object, is still the vehicle arrival in the red team, not a separate traffic model.

### A red team

The point is to find where the patrol fails before someone else does. It is a library of threat classes in the simulator. It is not a method aimed at a place or a person.

What exists, and what the next run trains on when `FSP_RED=1`: arrivals at a random fence point, a dwell, a loudness, a decoy with nothing there, a quiet approach to a key spot, a blind camera, a dead mic, a biased bearing, a draining battery, and a comms drop. The library below is in `fsp_patrol/redteam.py`. The candidate and the loop face each one on the same seeds. The gate is the worst of those rows.

The adaptive profile reads the recent find rate and switches toward a crawl, a drone, or a vehicle. That is the first adversary round. It is not a second network trained for hours.

1. Wait for the gap the patrol just left.
2. Arrive while the fleet is on the charger.
3. A burst of decoys that spends the alert budget, then a real approach.
4. The fence point the camera covers least.
5. A crawl slow enough that one look is unlikely to hit.
6. A vehicle, larger and faster, with a stronger radar and lidar return.
7. A small aircraft over the ring, which the ground sensors do not see.
8. A comms drop timed with the approach.

The red-team score counts the scripted arrival only, over 12 seeds. A strategy fails when its whole Clopper-Pearson interval sits below the loop. Overlap is not a win. The worst row is the one reported. The average is recorded and is not the gate. The scorecard reads that file. A second network trained against the brain for hours is still later. The adaptive profile above is what this run trains against.

### The other gaps

A sensor can already go blind, a mic can die, and a rover can stick until a person frees it. Lidar and radar faults, a stuck camera, a dirty lens, and one robot dropping out of a fleet of 1 to 6 are not in the draw. The body record should grow a health bit per sensor when those land, so the policy sees the fault.

A false alert is a cost in the config, and a refusal models an operator spending minutes. There is no model of how many alerts one person can take in an hour. That belongs in the score that picks a design.

Faces are blurred in the offline ingest path. The robot does not blur a frame before it stores or sends one. The same head-region rule belongs on the robot, with a hash of the blurred frame, so an unblurred face does not leave it.

### What the next full run executes

1. Patrol with the body draw, the red-team families, and sand, mud, and snow on the procedural sites.
2. The held-out race: fielded, camera-only, and walker, on the held-out site and on the training twin. Each body rebuilds that fence's coverage from its own sensor ranges. Then 48 procedural worlds, then the eight scripted strategies, scored without the background arrivals, 12 seeds, with a Clopper-Pearson interval. The scorecard reads those files. `competence_hours` is written on each cell.
3. The joint design sample, 48 designs, driven by the learned policy. Set `PARETO_DESIGNS=260` for the larger pass.
4. The person-free manifest from the sealed test and the validation split, when those annotations are on the machine. The gate still compares two rates. A paired count waits until both checkpoints are scored on that pool.

KAIST and LLVIP stay check-only. They are not in this training mix. GOOSE, STARSS23, and the LeRobot log format are the sets a later run can train on, once the files are on the machine.
