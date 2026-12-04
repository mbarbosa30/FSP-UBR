#!/usr/bin/env python3
"""Read a model's class list (and optional per-class thresholds) and write a class map for compare.py.

    python import_classes.py --profile /path/to/profile.yaml --classes-key perception.rfdetr.classes \
        --conf-key perception.rfdetr.conf --arch rfdetr --out local/reference-10.yaml
    python import_classes.py --json /path/to/training_config.json --out local/reference-10.yaml
    python import_classes.py --json /path/to/model_card.json --classes-key classes --out local/reference-10.yaml

Nothing is guessed: the names and their order come from the file. The map to our 7 classes is a PROPOSAL from the names
(person* -> person, car/truck/bus/van -> vehicle, dog/cat -> animal, everything else null = ignored). Edit it before use.
Write the output under classmaps/local/, which git ignores: a class list from someone else's training run is not ours to publish.

--json accepts:
  * {"class_names": ["person", ...]} as in a training_config.json
  * {"classes": {"0": "person", "1": "...", ...}} as in some model cards
  * a bare JSON list of names
"""
import argparse, json, os, sys
import yaml

p = argparse.ArgumentParser()
p.add_argument("--profile", help="YAML (or JSON) deployment / training profile")
p.add_argument("--json", dest="json_path", help="JSON with class_names, or a classes id-to-name object, or a list")
p.add_argument("--classes-key", default=None, help="dotted key for the class list (YAML default: perception.rfdetr.classes)")
p.add_argument("--conf-key", default=None, help="dotted key for per-class thresholds")
p.add_argument("--arch", default="rfdetr", choices=["rfdetr", "yolo"])
p.add_argument("--out", required=True)
a = p.parse_args()


def dig(d, key):
    for k in key.split("."):
        d = d[k]
    return d


def load_any(path):
    raw = open(os.path.expanduser(path)).read()
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return yaml.safe_load(raw)


def classes_of(obj, key):
    if key:
        obj = dig(obj, key)
    if isinstance(obj, list):
        return [str(x) for x in obj]
    if isinstance(obj, dict) and "class_names" in obj and not key:
        return [str(x) for x in obj["class_names"]]
    if isinstance(obj, dict) and "classes" in obj and not key:
        c = obj["classes"]
        if isinstance(c, list):
            return [str(x) for x in c]
        if isinstance(c, dict):
            return [str(c[k]) for k in sorted(c, key=lambda x: int(x) if str(x).isdigit() else str(x))]
    if isinstance(obj, dict) and all(str(k).isdigit() for k in obj):
        return [str(obj[k]) for k in sorted(obj, key=lambda x: int(x))]
    raise SystemExit(f"could not find a class list in {key or 'the file'}; pass --classes-key")


def conf_of(obj, key):
    if not key:
        if isinstance(obj, dict) and isinstance(obj.get("thresholds_evaluated"), dict):
            return {k: float(v) for k, v in obj["thresholds_evaluated"].items() if isinstance(v, (int, float))}
        if isinstance(obj, dict) and isinstance(obj.get("conf"), dict):
            return {k: float(v) for k, v in obj["conf"].items() if isinstance(v, (int, float))}
        return {}
    c = dig(obj, key)
    return {k: float(v) for k, v in c.items() if isinstance(v, (int, float))} if isinstance(c, dict) else {}


src = a.json_path or a.profile
if not src:
    sys.exit("give --profile or --json")
doc = load_any(src)
key = a.classes_key
if key is None and a.profile and not a.json_path:
    key = "perception.rfdetr.classes"
    if a.conf_key is None:
        a.conf_key = "perception.rfdetr.conf"
names = classes_of(doc, key)
conf = conf_of(doc, a.conf_key)


def propose(n):
    n = n.lower()
    if n.startswith("person"):
        return "person"
    if n in ("car", "truck", "bus", "van", "lorry"):
        return "vehicle"
    if n in ("dog", "cat", "animal"):
        return "animal"
    return None


out = {"schema": "fsp.classmap/0.1",
       "status": f"read from {os.path.basename(src)}" + (f" ({key})" if key else "") + "; map to our classes is PROPOSED, not confirmed by the model owner",
       "arch": a.arch, "class_offset": 0, "model_classes": names, "map": {n: propose(n) for n in names}, "deployed_conf": conf}
os.makedirs(os.path.dirname(os.path.abspath(a.out)) or ".", exist_ok=True)
open(a.out, "w").write(yaml.safe_dump(out, sort_keys=False, width=120))
print(f"wrote {a.out}: {len(names)} classes, {sum(1 for v in out['map'].values() if v)} mapped, {sum(1 for v in out['map'].values() if not v)} ignored. Review the map.")
