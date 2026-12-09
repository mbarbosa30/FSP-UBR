# FSP × UBR

FSP is building a shared platform for physical AI. An engineer should be able to open a robot or model card and answer three questions. What hardware did this run on? What happened in simulation? What happened when someone repeated the experiment on a real machine?

UB Robotics rovers are the first implementation. FSP connects their field recorders, a training gym on the DGX, a simulator, and a registry on Cloudflare. The ambition is to make robotics experiments as discoverable and reproducible as model checkpoints. A second team should be able to repeat an experiment on different hardware and explain where the result changes. This is an independent project.

[Observatory](https://fsp-ubr.marco-149.workers.dev/) · [Experiment registry](https://fsp-ubr.marco-149.workers.dev/#registry) · [Simulator](https://fsp-ubr.marco-149.workers.dev/sim/) · [Field guide em português](https://fsp-ubr.marco-149.workers.dev/field/?lang=pt)

## The first field benchmark

Three repeated UBR lab laps provide a reference for simulated motion. The benchmark pairs checkpoint arrival times with the same intervals in the simulator, reports timing error per interval and lap, and records the simulator and input hashes. A robot can finish a lap on time while individual stops take too long or too little. The interval comparison makes that visible.

These laps support retrospective timing analysis. A fresh shift with a prediction frozen beforehand is the next test of transfer. Energy comparison also needs current and voltage over the same driving window. The benchmark runs on the DGX using private inputs. [Benchmark method and reproduction](docs/lab-lap-benchmark.md)

## For the UBR field team

Install the receiver and rover kit once. During the pilot, record through human handovers, close a manually started session at the end, and dock for verified upload. On the DGX, review the telemetry and retained clips, then mark the control intervals the team can confirm. Capture can proceed while shadow inference is unavailable. Shadow logs observations and leaves control with UBR.

[Three field steps and live status](https://fsp-ubr.marco-149.workers.dev/field/) · [Pilot handover](docs/santa-margarida-pilot.md) · [Session format](https://fsp-ubr.marco-149.workers.dev/field/spec/)

## For engineers

| Start with | What you can do |
| --- | --- |
| [Field kit](fieldkit/rover) and [session processor](gym/field_session.py) | Trace a measurement from the robot to a verified DGX session. Raw media stays on owner infrastructure. |
| [Browser simulator](simulator) and [simulation environment](fsp_patrol/env.py) | Inspect the renderer and the separate motion and timing assumptions used in training. |
| [Training gym](gym/README.md) and [full-run recipe](gym/fsp_full.sh) | Follow dataset preparation, training, evaluation, export parity, and benchmark outputs. |
| [Observatory and API](worker) | Connect robot, dataset, model, and experiment cards to their evidence and access controls. |
| [Robot compatibility](docs/robot-compatibility.md) and [release evidence](docs/release-evidence-gates.md) | Describe another robot’s sensors and runtime, then check what has been measured on that device. |

Each new field session should inform a decision. A gap in timestamps calls for better recording. A repeatable simulator timing error calls for a better motion model. A resource limit on the actual device can justify different hardware. The platform exists to help robotics teams tell those cases apart.
