"""When may the rover upload, and what first?

  python3 fsp_gate.py gate <dest_host>     -> prints one JSON line; exit 0 = full upload allowed, 3 = metadata only, 1 = not now
  python3 fsp_gate.py plan <session_dir>   -> prints batches of relative paths, most valuable first, one batch per line (JSON)

Gate (FSP_UPLOAD_WHEN, default charging+wifi):
  power    charging or full: FSP_POWER_CMD (exit 0 = charging), else the battery topic as the clipper last saw it
           ($FSP_DATA/.power, under 2 min old), else a mains supply in /sys/class/power_supply. Unknown counts as charging
           only with FSP_UPLOAD_UNKNOWN_POWER=1 (default 1: docks that report nothing) and no session recording.
  network  the interface that carries traffic to the DGX: Wi-Fi or wired passes; cellular (wwan, ppp, usb, rmnet) or a link
           NetworkManager marks metered allows metadata only (FSP_LTE_META=1, default) or nothing.
"""
import glob, json, os, re, subprocess, sys, time

E = os.environ.get


def run(cmd):
    try:
        return subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=6).stdout.strip()
    except Exception:
        return ""


def power():
    if E("FSP_POWER_CMD"):
        return "charging" if subprocess.run(E("FSP_POWER_CMD"), shell=True).returncode == 0 else "battery"
    p = os.path.join(E("FSP_DATA", "/data/fsp-field"), ".power")
    try:
        d = json.load(open(p))
        if time.time() - d["t"] < 120:
            return "charging" if d.get("charging") else "battery"
    except Exception:
        pass
    for s in glob.glob("/sys/class/power_supply/*"):
        try:
            typ = open(s + "/type").read().strip()
            if typ == "Mains" and open(s + "/online").read().strip() == "1":
                return "charging"
            if typ == "Battery" and open(s + "/status").read().strip() in ("Charging", "Full"):
                return "charging"
            if typ == "Battery" and open(s + "/status").read().strip() == "Discharging":
                return "battery"
        except Exception:
            pass
    return "unknown"


def network(host):
    ip = run(f"getent hosts {host} | awk '{{print $1}}' | head -1") or host
    dev = (re.search(r"\bdev (\S+)", run(f"ip route get {ip}")) or [None, None])[1]
    if dev and dev.startswith("tailscale"):   # Tailscale rides on another link: the default route says which
        dflt = sorted((int((re.search(r"metric (\d+)", l) or [0, 0])[1]), (re.search(r"\bdev (\S+)", l) or [0, None])[1]) for l in run("ip route show default").splitlines())
        dev = dflt[0][1] if dflt else dev
    if not dev:
        return "none", None
    kind = "wifi" if dev.startswith(("wl", "wlan")) else "wired" if dev.startswith(("en", "eth")) else "cellular" if dev.startswith(("wwan", "ppp", "usb", "rmnet", "cdc", "wwp")) else "other"
    if kind in ("wifi", "wired", "other") and run(f"nmcli -t -g GENERAL.METERED dev show {dev} 2>/dev/null").lower().startswith("yes"):
        kind = "metered"
    return kind, dev


def tcp_ok(host, port, timeout=3):
    import socket
    try:
        socket.create_connection((host, port), timeout).close(); return True
    except Exception:
        return False


def gate(host):
    pw = power(); net, dev = network(host); rec = os.path.exists(os.path.join(E("FSP_DATA", "/data/fsp-field"), ".current"))
    when = E("FSP_UPLOAD_WHEN", "charging+wifi")
    reach = tcp_ok(host, int(E("FSP_UPLOAD_PORT", "22")))
    power_ok = pw == "charging" or (pw == "unknown" and E("FSP_UPLOAD_UNKNOWN_POWER", "1") == "1" and not rec) or "charging" not in when
    net_ok = net in ("wifi", "wired") or when == "always"
    if not reach:
        v, why = 1, "the DGX does not answer"
    elif rec and E("FSP_UPLOAD_ONLY_IDLE", "1") == "1":
        v, why = 1, "a session is recording"
    elif power_ok and net_ok:
        v, why = 0, "ok"
    elif net in ("cellular", "metered") and E("FSP_LTE_META", "1") == "1":
        v, why = 3, f"{net} link: metadata only"
    else:
        v, why = 1, ("on battery" if not power_ok else f"{net} link")
    out = {"t": time.time(), "power": pw, "net": net, "dev": dev, "recording": rec, "reach": reach, "verdict": ["full", "no", None, "meta"][v], "why": why}
    try:
        json.dump(out, open(os.path.join(E("FSP_DATA", "/data/fsp-field"), ".upload_gate"), "w"))
    except Exception:
        pass
    print(json.dumps(out)); return v


def plan(S):
    """Batches in value order: what was asked and what happened (small), then clips by priority, then the spine, then the rest."""
    rel = lambda p: os.path.relpath(p, S)
    meta = [f for f in ("session.json", "events.jsonl", "clips.jsonl", "robot_events.jsonl", "system.jsonl") if os.path.exists(os.path.join(S, f))]
    batches = [meta]
    clips = []
    for c in glob.glob(os.path.join(S, "clips", "*", "clip.json")):
        try:
            clips.append((json.load(open(c)).get("prio", 0), os.path.dirname(c)))
        except Exception:
            pass
    for _, d in sorted(clips, key=lambda x: -x[0]):
        batches.append(sorted(rel(p) for p in glob.glob(d + "/**/*", recursive=True) if os.path.isfile(p)))
    for sub in ("spine", "bag", "video", "audio"):
        fs = sorted(rel(p) for p in glob.glob(os.path.join(S, sub, "*")) if os.path.isfile(p))
        if fs:
            batches.append(fs)
    batches.append(["MANIFEST.sha256", "CLOSED"])
    for b in batches:
        if b:
            print(json.dumps(b))


if __name__ == "__main__":
    sys.exit(gate(sys.argv[2]) if sys.argv[1] == "gate" else plan(sys.argv[2]) or 0)
