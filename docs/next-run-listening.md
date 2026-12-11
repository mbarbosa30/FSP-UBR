# Site brain

Two layers. The site brain is one per site. It holds the shared picture and decides who does what: listen, go look, slew that camera, alert the team. It sees each robot as a set of capabilities, which is what makes any robot work at this level. The robot brain is one per body. It moves, senses, stays safe, gets to where it was sent, and can refuse a task that is unsafe for it. Safety stays on the robot, so it still behaves if the link drops.

This run trains the site brain. Robot movement stays frozen, so hearing, fusion and dispatch can be measured on their own. The step after trains both together. What one site learns is the starting point for the next site. That is time to competence.

Comms is the third layer. It is what the robot brains, the site brain and the people are allowed to say, and what each of them can still do when a message is late or missing. Robots send a cue: class, bearing, confidence, time. A clip or a frame moves only when the site brain asks for one. An alert to a person carries the evidence, and the person decides. The same cue has to fit whichever radio the body actually carries. LTE when a tower is up. Wi-Fi mesh at 2.4 and 5 GHz. LoRa at 868 MHz and a 430 MHz site radio when those are down. A near-infrared blink or a chirp between two robots that can see or hear each other. A 60 GHz radio for a clip when two robots are close. A satellite terminal on a mast. Ethernet when a robot is on the charger. The site uses the fastest link that is switched on, in reach, and big enough. A clip does not ride a chirp. A person's voice rides LTE or the mesh. Robots that hear each other's chirp can also locate a source by time difference, not only by crossing bearings. A robot that is cut off keeps listening, holds the last safe task, stores what it heard, and reports when the link returns. The 30-second eyes share is scored again under dropped, delayed and mesh-only cues. Messages use a standard authenticated cipher. A homemade cipher is out of scope. Learning chooses what is worth saying inside the byte budget. The cipher itself is engineering, not a training run.

The score is the share of drones and people on foot that get eyes on within 30 seconds of the first sound, shown beside false alerts an hour on unseen noise. The same share is reported when the links are degraded. On 100 simulated sites, seeds 300 to 399, the hand-written rule reached that share on 93 drones and 93 people on the fence. Seeing alone reached it on 2 and 4. One parked ear, with no second bearing, reached it on 1 and 2. Empty nights sent the team no alerts. That figure is the rule, SIM. The learned head is a separate run and does not inherit it.

Time to detect, time to locate, time to alert, hearing range and time to competence sit beside it. The brain is scored against the loop, a brain with no audio, a single robot with no fusion, and a hand-written rule, so hearing, fusion and learning each show up as their own gain. The loop's own pick is not fed in as an input. Alerting, cueing and sending a robot to look are in scope. Engaging or intercepting stays a human decision.

## The moment this run has to produce

A drone is in the air, out of camera view. A parked rover hears it. A second robot hears it. The two bearings cross to a position. Eyes are on it. The team is alerted.

That moment is what the 30-second share counts. A part earns its place by making the moment faster and more reliable. Finds per patrol, one robot, one sense, stay in the log. They are not the headline. A tie with a hand-tuned loop on finds is not a result this run is trying to win.

## Clocks beside the share

- **Time to detect.** Seconds from the drone appearing to the first cue on the fleet picture. A parked ear counts. A moving ear counts. The camera is not required for this clock to start.
- **Time to respond.** Seconds from that first cue to eyes on the position, or to the team alert, whichever the brain commits. Eyes means a camera that can see it: the hearing rover, another robot, the humanoid, or a fixed camera. The alert is a message to the human team. Both are successes. An intercept is not a success this run can claim.
- **Time to competence.** How soon a copy of the same brain, after the checkpoint is chosen, reaches those two times on a site it was not trained on and on a body it was not selected with. The held-out site and the walker are that test. They do not pick the checkpoint.

## What the run trains

Fleet sensing, with audio as a first-class input. Each cue is class, bearing, confidence, and age, from this robot or from another. A parked or charging rover keeps listening and can open the clock.

Cross-robot fusion. Two bearings on the same source become a position on the picture. One bearing stays a direction. The response aims at the position when it exists.

Response orchestration. The brain picks the cheapest useful act: keep listening, slew a camera that can see the position, task a radar on that sector, send the nearest free robot or the humanoid to look, alert the team, escalate to the human command chain.

The response head is its own weights. Robot movement stays the frozen patrol policy, or the loop when that policy is missing. The loop's pick is not an input column. Agreement with the hand-written site rule is logged, so a tie is visible as copying. The score is the 30-second eyes share, beside false alerts an hour.

## How a part is judged

The ear is judged by whether a parked rover hears the drone early, and by how few other sounds open a false clock. Drone is that class today: recall 0.8846 and F1 0.7904 at the classification threshold (115 of 130, SIM), and 1 to 4 cues across two hours of MUSAN noise at thresholds 0.55 to 0.95. Fence rattle and cutting are the sounds that open false clocks (173 and 207 of 502 cues at 0.65 on that noise). They get hard negatives that sound like them, and a threshold set on noisy audio, before the demand ear is the one the fleet listens with. Until then the fleet listens with the ear that stays near one false cue per hour.

The camera is judged by time to respond, not by mAP. The patrol policy is judged by the same clock, not by finds against the loop. Navigation is judged by whether the robot that was sent actually arrives.

## The run

One seed. The log prints rollout time and update time on every iteration. The scenario is the drone moment, repeated across training sites and training bodies, with the rover that hears it first often parked. Validation reports the three times. The other seeds wait until one iteration is cheap and the three times move.
