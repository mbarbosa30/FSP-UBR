# One brain, many robots, any site

Checked against `fsp_patrol` on 11 Dec 2026. The run on the machine now keeps one body. Stage 1 below is the next run. Stages 2 to 5 are the rest of the way.

## North star

A robot of any kind arrives at a site it has never seen. It can be a rover, a drone, a humanoid, or a fixed mast, which is a robot that does not move. It drives or flies the perimeter once, and it is patrolling competently the same day. Within a week it is better than any hand-tuned route, because it learns from every hour every robot spends at every site.

The metric is time to competence: hours of new data before a new body or a new site beats a tuned loop. Drive that toward zero. A matrix score on bodies the brain already trained on is not that clock. The clock starts when the body or the site was absent from training.

Today the clock does not start. Training is one kit, three rovers, and the sites the recipe was pointed at. A new machine is a new training run. A new fence is a twin somebody builds by hand.

## Five stages

1. **Portable policy.** The body and the site are inputs. Unseen-body and unseen-site races. One system score. This is the next run, specified below.
2. **Sites that build themselves.** One drive produces the twin. Each site keeps a memory of what is normal, and the robots report what changed.
3. **One generalist across embodiments.** One model trained on tracked, legged, flying and fixed sensors. Each body gets a small adapter. The model is distilled per computer.
4. **A world model.** The site's dynamics are learned from logs. Patrols train in imagined nights against a learned intruder that adapts. The sim becomes data, which retires most of the `ASSUMED` tags.
5. **Fleet learning.** Every robot improves the one brain. Nothing ships except through a signed release and shadow mode. Operators talk to it in plain language, and it reports back the same way.

Stage 1 measures the clock on two held-out cells. It does not drive the clock to zero. Zero is a robot that is competent the day it arrives, which needs stages 2 and 3, and a week of being better than the loop, which needs stages 4 and 5.

## How a body and a site are loaded today

A training episode is built in `episode()` (`fsp_patrol/train.py`). The rover count and the sensor list come from the process arguments. The full recipe sets them once: 3 rovers, `camera,radar,lidar,mics`. Every episode in that process uses that same kit.

The policy never receives a body description. `Patrol.obs` writes 15 numbers per candidate move, plus 5 when the rovers are listening (`Patrol.NF`, `AUDIO_NF` in `env.py`). Those numbers are about the fence, the battery, the nearest teammate, and the pull toward a stale point or a cue. Which sensors exist shows up only as which detectors can score a hit, and as one stale-cover sum. Camera height, field of view, top speed, microphone count, and fleet size are not inputs.

The action is the next node on the route graph, or staying put (`candidates`, `step`). Turning the camera to a sound happens inside `_listen`. It is not an action the policy chooses. `safe_mask` then refuses a move that cannot reach a charger with the reserve left. That is a battery guard on graph moves. It is not a per-body motion limit, and it is not an e-stop.

The field file (`field_cfg`) is one robot's uncertain numbers. On half the episodes (`FIELD_MIX_P` 0.5) each of those numbers is drawn from its own range. The draw does not add or remove a sensor, and it does not swap in another platform.

Sites come from two places. With probability `TWIN_P` (0.3) the episode uses the private twin `FSP_SITE` loads through `plan_from_twin`: a hand-written fence ring, building footprints, and optional coverage gaps. The other episodes are procedural layouts (`Site(1000 + seed % 400)`). Sines is not that loader. A race there uses a private conversion: the site ring as the fence, and the tank shells as blocked squares. There is no coverage-gap file, so that race has one assumed dock as its key spot.

The hardware sweep (`fsp_patrol/specs.py`) already knows other bodies. Tracked kits, hearing removed, fleet sizes 2, 3, 4 and 6, and the walking and small-tracked platforms live in `OPTIONS` and `PLATFORMS`. Every row is driven by the ground-station rule. The file says so: a learned policy is trained for one kit, and the rule adapts to any kit.

The network width does not grow with the fleet. Teammates enter as the distance to the nearest one. The same weights can be rolled out at another rover count, and the private-site race already does that at 2, 3, 4 and 6. Training itself does not. A score at 6 rovers is an extrapolation from a policy that only practiced 3.

The ears, the pointer, and the release gate are measured as follows on the run now in progress. An over-budget ear is installed as a pointer: a cue slews the camera, and an alert still needs the camera. The episode summary counts slews, confirms, misses, and camera looks that clear a cue with nobody there (`pointer` on the patrol summary). The private-site race writes `twin_events.jsonl` for the 3-rover case: moves, arrivals, cues, slews, and detections, for the learned policy and the loop, on the same seeds. The recall gate compares person recall at 1 and at 5 false positives per 1,000 frames. With 125 person-free test frames both budgets allow zero false positives, so they are one threshold. The gate compares that threshold once. A drop still refuses the package. The comparison is two rates. It is not a paired test on the same people.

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

Patrol validation, during training, is finds at one false-alert budget, averaged over the bodies and sites that training is allowed to see. Procedural sites and the private twin are allowed. Sines and the walker are not. Using the claim cell to pick a checkpoint would spend it.

The run's published number is that same average over the full matrix, including the two held-out axes. The claim cell is inside the published number and outside the selection number.

Eyes still stop on their own validation. The matrix is a patrol score. It does not rerun every detector epoch.

The per-stage logs stay (detector mAP, ear F1, navigation regret, patrol detect rate). They explain a result. They do not pick the patrol winner.

### Pointer, stream, gate

These are part of this next run's report. The pointer counts and the step stream are already in the patrol code the current run will execute. The next run keeps them, on every body in the matrix, not only on the fielded kit.

The gate pool is a few thousand person-free frames, enough that 1 per 1,000 and 5 per 1,000 are different thresholds (`allowed_fp` at least 1, which needs 1,000 empty frames, and a few thousand before the two budgets come apart). The pool is sim frames rendered for the gate, plus a disjoint slice of archive frames that never entered training. The 3,045 empty frames in the current training split are not eligible. The sealed test's 125 empty frames and the validation split's 197 are not enough on their own. The archive score table marks own-tyre frames; the saved pixels are a contact sheet, so the slice has to be cut from the recordings, not from that sheet.

Until that pool exists, the gate keeps comparing the single zero-false-positive threshold once, and a drop still refuses the package. Person recall remains a release gate. It is not the matrix score.

The parent comparison on the 190 people becomes a paired count on the same frames once both checkpoints are scored on the pool. Until that rescore, the gate says the comparison is unpaired.

### What this next run does not do

It does not re-render the detector on randomized mounts. Height and field of view change the patrol sim's detection chance only.

It does not change the action. The policy still picks the next graph node. The body vector tells it which machine it is steering. The motion it learned is still that graph.

It does not point the hardware sweep at the learned policy. The sweep keeps driving the rule until stage 3.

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
