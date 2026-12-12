# FSP

**One brain. Any robot. Every site.**

FSP teaches a site its own normal sounds and sights, so a robot, a post ear or a camera knows where to look first and tells the team only when something real changed.

The aim is a brain that belongs to the site, not to one robot model. It learns what that place usually sounds and looks like. It sends eyes or ears toward what does not fit. It stays quiet when nothing real has changed. A second robot on the same site should start from that normal, not from zero. A second site should not inherit the first site's normal. When the result changes, the record should say whether the change came from the site, the robot, the sensors, or the sim.

The UBR rover is the first body. The gym, the simulator, the field recorder and the public page exist so that claim can be checked. A number is SIM, DGX, ASSUMED, or measured on the robot, and it says which. Raw recordings stay on the rover and the training machine.

[The record](https://fsp-ubr.marco-149.workers.dev/) · [A simulated patrol](https://fsp-ubr.marco-149.workers.dev/sim/) · [The v23 campaign](https://fsp-ubr.marco-149.workers.dev/#campaign) · [Field guide em português](https://fsp-ubr.marco-149.workers.dev/field/?lang=pt)

## Where it stands

v23 finished in simulation. The learned patrol lost to the written rule on every seed, so the rule ships. No seed qualified for the field. The public patrol page plays that recorded run. Stepping the same checkpoint on a new site needs the runner that already holds the weights.

The sim is not the field. Day camera in the campaign is still an assumption, and an indoor rover clip does not support it. The rover profile caps forward speed at 0.5 m/s. A rough-ground clip was slower than the old planning speed. Real site layouts stay on the machines that hold them.

## What has to be true

- The site has a normal, learned from its own sounds and sights.
- A robot, a post ear or a camera uses that normal to look first.
- A person is told only when something real changed.
- The same brain can be scored on another robot, another kit and another site.
- Simulation, a lab lap and a field shift are labeled apart, and a gap between them changes the model rather than the wording.

## For the field team

Record through human handovers, close the session, and dock for a verified upload. Review telemetry and clips on the training machine, and mark the intervals the team can confirm. Capture can proceed while shadow inference is unavailable. Shadow logs what it sees and leaves control with the team. Recordings do not go on the public site.

[Three field steps](https://fsp-ubr.marco-149.workers.dev/field/) · [Pilot handover](docs/pilot-s01.md) · [Session format](https://fsp-ubr.marco-149.workers.dev/field/spec/)

Lab laps are the timing reference for the sim, not a field qualification. They compare checkpoint arrivals with the same intervals in simulation. [How that benchmark is run](docs/lab-lap-benchmark.md)

## For engineers

The current campaign is v23. Read the [run report](docs/v23-run-report.md) before treating a detect rate as a result. The ranking is the claim: the learned policy lost on every paired interval, so the rule ships.

[Wide training](docs/wide-training.md) is the runbook. `gym/wide.py` checks readiness by default. Training, acceptance and putting software on a robot are separate decisions. The [browser patrol](web/sim/) plays the recorded policy. The [training environment](fsp_patrol/env.py) is a different world from the scripted 3D illustration. The [gym](gym/README.md) prepares data, trains, evaluates and exports. The [worker](worker) serves the public record and can queue one patrol step. It does not receive the weights.

| Start with | What it is for |
| --- | --- |
| [Field kit](fieldkit/rover) and [session processor](gym/field_session.py) | Follow a measurement from the robot to a verified session. Media stays on owner machines. |
| [Patrol page](web/sim/) and [environment](fsp_patrol/env.py) | See the recorded patrol, and the motion model the policy actually trains in. |
| [Training gym](gym/README.md) and [wide runner](gym/wide.py) | Run the SIM campaign: data, training, evaluation, export. |
| [Record](worker) | Publish cards, runs and evidence. Field recordings stay private. |
| [Another robot](docs/robot-compatibility.md) and [release gates](docs/release-evidence-gates.md) | Say what that robot carries, and what has actually been measured on it. |

Earlier studies stay available: [v22](docs/site-v22.md), [v20 handoff](docs/site-v20.md), [v19](docs/site-v19.md), [inspection replay](docs/inspection-replay.md). They are not the current campaign.

A field session should change a decision. A missing timestamp means record better. A repeated timing error means fix the motion model. A limit on the robot means change the hardware, or say the claim does not hold there. The brain is ready for a site when those cases are told apart.
