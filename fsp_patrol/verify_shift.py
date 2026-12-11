"""Read-only integrity and matched-score check for a v19 development study.

This does not unpickle a model, sign a report or authorize deployment.
"""
import argparse
import json
from pathlib import Path

import shift_eval as ev
from train_shift import digest, rank


def verify(root):
    def read(name):
        return json.loads((root/name).read_text())

    files = read("receipt.json")["sha256"]
    actual = {str(p.relative_to(root)) for p in root.rglob("*") if p.is_file()
              and p.suffix in (".pt", ".json") and p.name not in ("progress.json", "receipt.json")}
    if set(files) != actual or any((root/k).is_symlink() or digest(root/k) != sha for k,sha in files.items()):
        raise ValueError("incomplete or modified experiment files")
    config, result = read("recipe.json"), read("results.json")
    if (read("progress.json")["stage"] != "completed" or result["recipe_sha256"] != files["recipe.json"]
            or config["validation_seeds"] != list(ev.DEV[:config["sites"]]) or config["gates"] != ev.GATES):
        raise ValueError("invalid completion, recipe or development panel")
    for record in (config, result):
        if (record["scope"], record["benchmark"], record["label"], record["release"]) != (
                "development", ev.BENCHMARK, "SIM", False):
            raise ValueError("incorrect evidence tier")
    code = Path(__file__).resolve().parent
    for name, expected in config["sources"].items():
        if not name.isidentifier() or digest(code/(name+".py")) != expected:
            raise ValueError("source mismatch: "+name)
    seeds = config["seeds"]
    if (not seeds or len(set(seeds)) != len(seeds) or result["completed_seeds"] != len(seeds)
            or [x["seed"] for x in result["seeds"]] != seeds or read("selection.json") != result["seeds"]):
        raise ValueError("incomplete seed selection")

    def panel(path, expected):
        rows = read(path)
        if ({r["seed"] for r in rows} != set(config["validation_seeds"])
                or any((r["minutes"], r["fleet"], r["profile"]) !=
                       (config["minutes"], config["fleet"], "reference") for r in rows)
                or ev.report(rows) != expected):
            raise ValueError("inconsistent evaluation: "+path)
        return rows

    arms = result["arms"]
    refs = {k:panel(k+".json", arms[k]) for k in ("hand", "scheduler")}
    required = set(refs)
    updates = 0
    for record in result["seeds"]:
        s = record["seed"]
        prefix = f"seed-{s}/"
        history = read(prefix+"history.json")
        if ([r["step"] for r in history] != list(range(config["iters"])) or record["test"] is not None
                or any(r["seed"] != s for r in history)):
            raise ValueError("training or split mismatch")
        updates += len(history)
        best = None
        for row in history:
            step = row["step"]
            triggered = step % config["validation_every"] == 0 or step == config["iters"]-1
            if triggered != ("validation" in row):
                raise ValueError("validation schedule mismatch")
            if not triggered:
                continue
            path = prefix+f"validation-{step}.json"
            if files[path] != row["validation_sha256"]:
                raise ValueError("unbound validation rows")
            current = panel(path, row["validation"])
            score = rank(row["validation"])
            if score is not None and (best is None or score > best[0]):
                best = (score, step)
        chosen = record["selected"]
        if best is None:
            if chosen is not None:
                raise ValueError("unqualified checkpoint selected")
        elif (chosen is None or chosen["step"] != best[1] or tuple(chosen["rank"]) != best[0]
              or chosen["file"] != f"candidate-{best[1]}.pt" or files[prefix+chosen["file"]] != chosen["sha256"]):
            raise ValueError("incorrect selected weights")
        joint = f"joint seed {s}"
        required.add(joint)
        if record["last"] != history[-1]["validation"] or arms[joint] != record["last"]:
            raise ValueError("last iterate mismatch")
        controls = refs.copy()
        if config["crossed"]:
            for name, _, _, _ in ev.ABLATIONS:
                arm = name+f" seed {s}"
                required.add(arm)
                controls[name] = panel(prefix+name.replace(" ", "-")+".json", arms[arm])
        if record["paired"] != {k:ev.paired(current, v) for k,v in controls.items()}:
            raise ValueError("paired comparison mismatch")
    if (required != set(arms) or result["qualified_seeds"] != sum(r["selected"] is not None for r in result["seeds"])
            or result["verdict"] != "development-only"):
        raise ValueError("incorrect study status")
    expected = ev.public_report(arms, dict(status="completed", completed_seeds=len(seeds)))
    posted = read(ev.BENCHMARK+"-report.json")
    # The results writer sorts JSON keys, while the UI respects experiment order.
    def normalized(report):
        return dict(report, arms=sorted(report["arms"], key=lambda arm:arm["name"]))
    if normalized(expected) != normalized(posted):
        raise ValueError("public aggregate diverges from study")
    return dict(verified_files=len(files), completed_seeds=len(seeds), updates=updates,
                train_episodes=updates*config["eps"], qualified_seeds=result["qualified_seeds"],
                report_sha256=files[ev.BENCHMARK+"-report.json"], release=False)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("root", type=Path)
    print(json.dumps(verify(ap.parse_args().root), allow_nan=False))
