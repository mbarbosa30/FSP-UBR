"""Records by itself: a session starts when the robot starts patrolling (UBR status says moving or turning, or an order is
executing) and stops after FSP_AUTO_IDLE_MIN minutes without motion (default 15). Nobody needs to run anything at night;
`fsp tag` stays available for labels. Without UBR's status log it does nothing (use fsp start / fsp stop)."""
import json, os, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fsp_ubr
E = os.environ.get; H = os.path.dirname(os.path.abspath(__file__)); D = E("FSP_DATA", "/data/fsp-field"); IDLE = float(E("FSP_AUTO_IDLE_MIN", "15")) * 60


def rec(*a):
    subprocess.run([os.path.join(H, "fsp-record"), *a])


def main():
    logs = None
    while not logs:
        logs = fsp_ubr.discover().get("logs")
        if not logs:
            time.sleep(300)
    path = os.path.join(logs, "status.jsonl"); pos = os.path.getsize(path) if os.path.exists(path) else 0; last_move = 0.0; stopped = 0.0
    while True:
        if os.path.exists(path):
            if os.path.getsize(path) < pos:
                pos = 0
            with open(path) as f:
                f.seek(pos); data = f.read(); pos = f.tell()
            for line in data.splitlines():
                try:
                    d = json.loads(line)
                except Exception:
                    continue
                if d.get("state") in ("moving", "turning") or abs(d.get("measured_v_mps") or 0) > 0.05:
                    last_move = d.get("ts") or time.time()
        recording = os.path.exists(os.path.join(D, ".current"))
        if last_move and last_move > stopped and time.time() - last_move < 60 and not recording:
            rec("start", "--site", E("FSP_SITE_CODE", "S01"), "--note", "auto: patrol started")
        elif recording and last_move and time.time() - last_move > IDLE:
            s = json.load(open(os.path.join(open(os.path.join(D, ".current")).read().strip(), "session.json")))
            if (s.get("note") or "").startswith("auto"):   # stop only what it started; a manual session is the crew's to stop
                rec("stop", "auto: idle"); stopped = time.time()
        time.sleep(5)


if __name__ == "__main__":
    main()
