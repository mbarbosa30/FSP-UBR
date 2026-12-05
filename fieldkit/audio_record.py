"""Record a microphone array during a field session, with typed tags, on a laptop (nothing runs on the robot).

    pip install sounddevice numpy
    python3 audio_record.py --list                         # find the array
    python3 audio_record.py --out session-01               # records every channel the device offers

While it records, type a tag and press Enter. Each tag is stamped with the laptop clock:
    sync                         the sync clap (do it at the start and the end, in view of the robot camera)
    clap 5 90                    a clap at 5 m, 90 deg (clockwise from the robot's front, looking down)
    wall 10 45                   a clap behind a wall, 10 m, 45 deg
    voice 5 0                    a voice at 5 m, straight ahead
    seg asphalt slow             a new segment: surface and anything else (motors_off, idle, slow, fast, turn, kerb...)
    note <text>                  anything odd
    q                            stop

Writes <out>/audio_NNN.wav (60 s chunks, 16-bit, all channels), <out>/session.json (device, rate, channels, clock
anchors) and <out>/tags.jsonl. audio_analyze.py turns it into the numbers the simulator uses.
"""
import argparse, json, os, queue, sys, threading, time, wave

CHUNK_S = 60


def find_device(sd, hint):
    for i, d in enumerate(sd.query_devices()):
        if d["max_input_channels"] > 0 and any(h.lower() in d["name"].lower() for h in hint.split("|")):
            return i, d
    return None, None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=time.strftime("session-%Y%m%d-%H%M"))
    ap.add_argument("--device", default="ReSpeaker|XVF|XMOS|SEEED", help="name substring(s) of the input device, or an index")
    ap.add_argument("--rate", type=int, default=16000)
    ap.add_argument("--list", action="store_true")
    a = ap.parse_args()
    import sounddevice as sd
    import numpy as np
    if a.list:
        print(sd.query_devices()); return
    if a.device.isdigit():
        idx = int(a.device); dev = sd.query_devices(idx)
    else:
        idx, dev = find_device(sd, a.device)
        if idx is None:
            sys.exit(f"no input device matching {a.device!r}; run with --list")
    ch = int(dev["max_input_channels"])
    os.makedirs(a.out, exist_ok=True)
    q, stop = queue.Queue(), threading.Event()
    t0_wall, t0_mono = time.time(), time.monotonic()
    meta = {"schema": "fsp.audio-session/0.1", "device": dev["name"], "device_index": idx, "rate": a.rate, "channels": ch,
            "dtype": "int16", "chunk_s": CHUNK_S, "start_unix": t0_wall, "start_monotonic": t0_mono, "chunks": []}

    def cb(indata, frames, ti, status):
        q.put((time.time(), indata.copy()))

    def writer():
        n, w, written, first = 0, None, 0, None
        while not (stop.is_set() and q.empty()):
            try:
                t, block = q.get(timeout=0.2)
            except queue.Empty:
                continue
            if w is None or written >= CHUNK_S * a.rate:
                if w: w.close()
                path = os.path.join(a.out, f"audio_{n:03d}.wav"); n += 1
                w = wave.open(path, "wb"); w.setnchannels(ch); w.setsampwidth(2); w.setframerate(a.rate); written = 0
                meta["chunks"].append({"file": os.path.basename(path), "first_block_unix": t - len(block) / a.rate})
            w.writeframes(np.clip(block * 32767, -32768, 32767).astype("<i2").tobytes()); written += len(block)
        if w: w.close()

    th = threading.Thread(target=writer, daemon=True); th.start()
    tags = open(os.path.join(a.out, "tags.jsonl"), "a")
    print(f"recording {ch} channels at {a.rate} Hz from {dev['name']} -> {a.out}. Type tags, 'q' to stop.")
    with sd.InputStream(device=idx, channels=ch, samplerate=a.rate, dtype="float32", callback=cb):
        while True:
            line = sys.stdin.readline()
            if not line or line.strip() == "q":
                break
            t = time.time(); parts = line.split()
            if not parts:
                continue
            rec = {"t_unix": t, "kind": parts[0], "args": parts[1:]}
            if parts[0] in ("clap", "wall", "voice") and len(parts) >= 3:
                rec.update(dist_m=float(parts[1]), bearing_deg=float(parts[2]))
            tags.write(json.dumps(rec) + "\n"); tags.flush()
            print(f"  {time.strftime('%H:%M:%S', time.localtime(t))} {line.strip()}")
    stop.set(); th.join(); tags.close()
    meta["stop_unix"] = time.time()
    json.dump(meta, open(os.path.join(a.out, "session.json"), "w"), indent=1)
    print("saved", a.out)


if __name__ == "__main__":
    main()
