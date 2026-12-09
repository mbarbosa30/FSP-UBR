"""When may the rover upload, and what first?

  python3 fsp_gate.py gate <dest_host>     -> prints one JSON line; exit 0 = full upload allowed, 3 = metadata only, 1 = not now
  python3 fsp_gate.py plan <session_dir>   -> prints batches of relative paths, most valuable first, one batch per line (JSON)

Gate (FSP_UPLOAD_WHEN, default charging+wifi):
  power    charging or full: FSP_POWER_CMD (exit 0 = charging), else the battery topic as the clipper last saw it
           ($FSP_DATA/.power, under 2 min old), else a mains supply in /sys/class/power_supply. Unknown counts as charging
           only with FSP_UPLOAD_UNKNOWN_POWER=1 (opt-in for docks that report nothing) and no session recording.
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
    power_ok = pw == "charging" or (pw == "unknown" and E("FSP_UPLOAD_UNKNOWN_POWER", "0") == "1" and not rec) or "charging" not in when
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
        v, why = 1, ("charging not confirmed" if not power_ok else f"{net} link")
    out = {"t": time.time(), "power": pw, "net": net, "dev": dev, "recording": rec, "reach": reach, "verdict": ["full", "no", None, "meta"][v], "why": why}
    try:
        json.dump(out, open(os.path.join(E("FSP_DATA", "/data/fsp-field"), ".upload_gate"), "w"))
    except Exception:
        pass
    print(json.dumps(out)); return v


def plan(S, metadata_only=False):
    """Emit resumable batches that cover every manifest file exactly once; control markers go last."""
    from pathlib import PurePosixPath
    manifest = os.path.join(S, "MANIFEST.sha256")
    if not os.path.isfile(manifest):
        raise SystemExit("MANIFEST.sha256 missing: session is not closed or cannot be uploaded")
    files = []
    seen = set()
    for line_no, line in enumerate(open(manifest, encoding="utf-8"), 1):
        if not line.strip():
            continue
        parts = line.rstrip("\n").split("  ", 1)
        if len(parts) != 2 or not re.fullmatch(r"[a-fA-F0-9]{64}", parts[0]):
            raise SystemExit(f"malformed manifest entry at line {line_no}")
        rel = parts[1]
        p = PurePosixPath(rel)
        if p.is_absolute() or not rel or any(x in ("", ".", "..") for x in p.parts):
            raise SystemExit(f"unsafe manifest path at line {line_no}: {rel!r}")
        if rel in seen:
            raise SystemExit(f"duplicate manifest path at line {line_no}: {rel}")
        local = os.path.join(S, *p.parts)
        if os.path.islink(local) or not os.path.isfile(local):
            raise SystemExit(f"manifest file is missing or is a symlink: {rel}")
        seen.add(rel); files.append(rel)

    remaining = set(files)
    batches = []
    def take(paths):
        group = sorted(p for p in paths if p in remaining)
        if group:
            batches.append(group); remaining.difference_update(group)

    # Metadata needed to understand and index the session arrives first.
    take({"session.json", "events.jsonl", "clips.jsonl", "robot_events.jsonl", "system.jsonl"})

    if metadata_only:
        for group in batches:
            print(json.dumps(group))
        return

    # Human/operator-tagged and high-priority clips first.
    clips = []
    for cpath in glob.glob(os.path.join(S, "clips", "*", "clip.json")):
        try:
            meta = json.load(open(cpath, encoding="utf-8"))
            clips.append((float(meta.get("prio", 0) or 0), os.path.relpath(os.path.dirname(cpath), S).replace(os.sep, "/")))
        except Exception:
            clips.append((0.0, os.path.relpath(os.path.dirname(cpath), S).replace(os.sep, "/")))
    for _, prefix in sorted(clips, key=lambda x: -x[0]):
        take(p for p in files if p == prefix or p.startswith(prefix + "/"))

    # Remaining evidence streams, then a catch-all for future sensors/artifacts.
    for prefix in ("shadow", "ubr-logs", "ubr-ring", "spine", "bag", "video", "audio"):
        take(p for p in files if p == prefix or p.startswith(prefix + "/"))
    take(remaining)

    # A missing raw file must not be silently omitted; rsync and the DGX manifest check will fail closed.
    for group in batches:
        print(json.dumps(group))
    print(json.dumps(["MANIFEST.sha256", "CLOSED"]))


if __name__ == "__main__":
    sys.exit(gate(sys.argv[2]) if sys.argv[1] == "gate" else plan(sys.argv[2], metadata_only="--metadata-only" in sys.argv[3:]) or 0)
