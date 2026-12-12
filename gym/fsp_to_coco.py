"""Turn FSP dataset zips into a COCO detection dataset (the layout RF-DETR trains on).

    python fsp_to_coco.py ~/fsp-data ~/fsp-coco

Writes train/, valid/, test/ (about 80/10/10 %, split by scene identity so camera views of the same scene never straddle splits), each
with the images and _annotations.coco.json. Classes: person, vehicle, robot, clutter, animal, anomaly, fence_damage (a planted
change of kind fence_cut). Boxes are the tight visible boxes; things less than 15 % visible or smaller than 4 px are dropped.
Each split also gets _conditions.json (image file -> site, seed, time of day, weather, camera profile, lens height and
height bin) so eval_detector.py can score by condition and by camera, and _manifest.jsonl (one line per image: SHA-256
of the RGB frame, source capture and its SHA-256, camera). <dst>/dataset_card.json summarises it all. Every number in
it is SIM (rendered), never field data.

    python fsp_to_coco.py ~/fsp-data-v3-cams ~/fsp-coco --extra ~/fsp-data-v2 --extra-seeds 1-60

--rfs-t 0.1 [--rfs-max 3] balances the TRAIN split with repeat factor sampling (Gupta et al., LVIS): a class that appears in
fewer than t of the train images makes every image that contains it repeat sqrt(t / f) times, capped at rfs-max, rounded
by a fixed hash so a rebuild gives the same files. A repeat is a hard link to the same frame under a new name with the same
boxes (no extra disk), and training augments each copy differently. valid and test are never repeated, so scores stay
comparable. dataset_card.json records the factors and the counts before and after.

--extra adds captures from another folder. Splits are hashed from site|seed|scenario, independent of camera profile,
capture filename and source folder, so all camera views of one rendered scene stay together. --test-profile ugv-a
holds every scene containing that profile wholly out of training; all views of those scenes go to test.
"""
import hashlib, io, json, os, re, sys, time, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cameras
import lens
import look as fieldlook

KEEP = {6: "person", 5: "vehicle", 7: "robot", 12: "clutter", 13: "animal", 14: "anomaly"}
CATS = list(KEEP.values()) + ["fence_damage"]


def scene_identity(scenario, capture_stem):
    """Stable identity for the rendered scene, independent of camera/profile/folder."""
    site, seed = scenario.get("site"), scenario.get("seed")
    if site is not None and seed is not None:
        return f"{site}|{seed}|{scenario.get('scenario') or scenario.get('scenario_id') or 'default'}"
    raise ValueError(f"{capture_stem}: scenario.json must contain site and seed to assign a leakage-safe split")


def split_of(scene_id, site=None, test_site=None, test_profile=None, heldout_scenes=None):
    """Split by scene identity, never by capture filename or camera profile."""
    if isinstance(heldout_scenes, str):
        # a string here used to make `scene_id in heldout_scenes` a substring test, which is False for every real
        # scene id: the holdout silently never held anything out. Fail instead of guessing.
        raise TypeError("heldout_scenes must be a set of scene ids, not a string")
    h = int(hashlib.sha1(scene_id.encode()).hexdigest()[:8], 16) % 100
    if test_profile:
        if scene_id in (heldout_scenes or set()):
            return "test"
        return "train" if h < 88 else "valid"
    if test_site:
        if site == test_site:
            return "test"
        return "train" if h < 88 else "valid"
    return "train" if h < 80 else "valid" if h < 90 else "test"


def png_size(b):
    return int.from_bytes(b[16:20], "big"), int.from_bytes(b[20:24], "big")


def seed_set(spec):
    out = set()
    for part in (spec or "").split(","):
        if part:
            a_, _, b_ = part.partition("-"); out |= set(range(int(a_), int(b_ or a_) + 1))
    return out


def capture_camera(zp):
    side = zp + ".cam.json"
    if os.path.exists(side):
        d = json.load(open(side)); return d.get("camera") or {}, d.get("sha256")
    return cameras.from_filename(os.path.basename(zp)[:-4]), None


def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def repeat_factor(dst, t, max_r=3.0, split="train"):
    """Repeat factor sampling on one split of a COCO folder written by main(). Returns the report (also useful in tests)."""
    d = os.path.join(dst, split)
    coco = json.load(open(os.path.join(d, "_annotations.coco.json")))
    names = {c["id"]: c["name"] for c in coco["categories"]}
    per_img = {}
    for a in coco["annotations"]:
        per_img.setdefault(a["image_id"], set()).add(a["category_id"])
    n = len(coco["images"])
    freq = {c: sum(1 for cs in per_img.values() if c in cs) / n for c in names} if n else {}
    rc = {c: max(1.0, (t / f) ** 0.5) if f > 0 else 1.0 for c, f in freq.items()}
    rc = {c: min(max_r, r) for c, r in rc.items()}
    by_img = {}
    for a in coco["annotations"]:
        by_img.setdefault(a["image_id"], []).append(a)
    next_img, next_ann = max((i["id"] for i in coco["images"]), default=0) + 1, max((a["id"] for a in coco["annotations"]), default=0) + 1
    extra_imgs, extra_anns, added = [], [], 0
    for im in list(coco["images"]):
        r = max((rc[c] for c in per_img.get(im["id"], ())), default=1.0)
        frac = int(hashlib.sha1(("rfs|" + im["file_name"]).encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
        k = int(r) + (1 if frac < r - int(r) else 0)   # seeded stochastic rounding: the expectation is r
        for j in range(1, k):
            stem, ext = os.path.splitext(im["file_name"]); fn = f"{stem}__rep{j}{ext}"
            src, dstf = os.path.join(d, im["file_name"]), os.path.join(d, fn)
            if not os.path.exists(dstf):
                try:
                    os.link(src, dstf)
                except OSError:
                    import shutil; shutil.copyfile(src, dstf)
            extra_imgs.append({**im, "id": next_img, "file_name": fn})
            for a in by_img.get(im["id"], []):
                extra_anns.append({**a, "id": next_ann, "image_id": next_img}); next_ann += 1
            next_img += 1; added += 1
    coco["images"] += extra_imgs; coco["annotations"] += extra_anns
    with open(os.path.join(d, "_annotations.coco.json"), "w") as f:
        json.dump(coco, f)
    # The __rep copies are hard links to the same pixels, but they are separate COCO images: the manifest must list
    # them (same sha256, new file name) and _conditions.json must cover them. Before, repeat_factor ran after the
    # manifests were written and added nothing, so the manifest fingerprint could not tell RFS on from RFS off and
    # the audit's per-image provenance lookup fell back to the base name by regex.
    try:
        man_path = os.path.join(d, "_manifest.jsonl")
        if os.path.exists(man_path) and extra_imgs:
            rows = [json.loads(x) for x in open(man_path) if x.strip()]
            by_file = {r.get("file") or r.get("file_name"): r for r in rows}
            cond_path = os.path.join(d, "_conditions.json")
            conds = json.load(open(cond_path)) if os.path.exists(cond_path) else {}
            added_rows, added_conds = [], {}
            for im in extra_imgs:
                base = re.sub(r"__rep\d+(?=\.[^.]+$)", "", im["file_name"])
                row = by_file.get(base)
                if row is None:
                    continue
                added_rows.append({**row, "file": im["file_name"]})
                if base in conds:
                    added_conds[im["file_name"]] = conds[base]
            if added_rows:
                with open(man_path, "a") as f:
                    f.writelines(json.dumps(x) + "\n" for x in added_rows)
            if added_conds:
                conds.update(added_conds)
                with open(cond_path, "w") as f:
                    json.dump(conds, f)
    except (OSError, ValueError) as e:
        print(f"[coco] warning: repeat-factor manifest rows not written: {e}")
    counts = {names[c]: sum(1 for a in coco["annotations"] if a["category_id"] == c) for c in names}
    return {"t": t, "max_repeat": max_r, "split": split, "images_before": n, "images_after": len(coco["images"]), "repeat_copies": added,
            "image_frequency": {names[c]: round(f, 4) for c, f in freq.items()}, "repeat_factor": {names[c]: round(r, 2) for c, r in rc.items()}, "boxes_after": counts}


def main(src, dst, min_vis=0.15, min_px=4, test_site=None, extra=None, extra_seeds=None, test_profile=None, rfs_t=0.0, rfs_max=3.0, namer=None, cats=None):
    """namer(box) -> class name or None and cats (the class list, in output order) replace the 7 FSP classes (v6: gym/v6_classes.py)."""
    cats = list(cats) if cats else CATS
    zips = sorted(os.path.join(src, f) for f in os.listdir(src) if f.endswith(".zip"))
    if extra and not os.path.isdir(extra):
        print(f"[coco] --extra {extra} is not a folder; using {src} only"); extra = None
    if extra:
        keep = seed_set(extra_seeds)
        for f in sorted(os.listdir(extra)):
            if f.endswith(".zip"):
                try:
                    sd = int(f.split("-seed")[1].split("-")[0])
                except (IndexError, ValueError):
                    continue
                if not keep or sd in keep:
                    zips.append(os.path.join(extra, f))
    if not zips:
        sys.exit(f"no .zip files in {src}")
    # one scene rendered twice under the old and new names of the same legacy camera (ubr001 = low-025-rgbd): keep the old
    # name, because the earlier models' splits were drawn from it. The same dedup applies to every capture, by its
    # (legacy-normalised) file name: before, only the legacy camera was deduped, so --extra could add the same capture
    # twice under the same name from two folders (and the split would then contain the same frame twice).
    seen, uniq = {}, []
    for zp in sorted(zips, key=lambda p: (0 if p.endswith("-ubr001.zip") else 1, p)):
        key = os.path.basename(zp).replace("-ubr001.zip", "-low-025-rgbd.zip")
        if key in seen:
            print(f"[coco] skipping {os.path.basename(zp)}: same capture as {os.path.basename(seen[key])}"); continue
        seen[key] = zp; uniq.append(zp)
    zips = sorted(uniq)
    heldout_scene_ids = set()
    if test_profile:
        for zp in zips:
            cam, _ = capture_camera(zp)
            if cam.get("profile") != test_profile:
                continue
            stem = os.path.basename(zp)[:-4]
            with zipfile.ZipFile(zp) as z:
                root = z.namelist()[0].split("/")[0]
                try:
                    sc = json.loads(z.read(f"{root}/scenario.json"))
                except KeyError:
                    sc = {}
            heldout_scene_ids.add(scene_identity(sc, stem))
        if not heldout_scene_ids:
            raise SystemExit(f"[coco] --test-profile {test_profile!r} was not found in any source capture; refusing a misleading holdout")
    cfg = cameras.load()
    man = {s: [] for s in ("train", "valid", "test")}
    caps = []
    coco = {s: {"images": [], "annotations": [], "categories": [{"id": i, "name": n, "supercategory": "thing"} for i, n in enumerate(cats)]} for s in ("train", "valid", "test")}
    for s in coco:
        os.makedirs(os.path.join(dst, s), exist_ok=True)
    ann_id, counts, conds, dist = 1, {n: 0 for n in cats}, {s: {} for s in coco}, {s: {} for s in coco}
    heldout_site_found = False
    for zp in zips:
        stem = os.path.basename(zp)[:-4]
        with zipfile.ZipFile(zp) as z:
            frames = sorted({n.rsplit("/", 2)[-2] for n in z.namelist() if n.endswith("/boxes.json")})
            root = z.namelist()[0].split("/")[0]
            try:
                sc = json.loads(z.read(f"{root}/scenario.json"))
            except KeyError:
                sc = {}
            cam, zsha = capture_camera(zp)
            zsha = zsha or sha256_file(zp)
            raw_cond = sc.get("conditions") or {}
            cond = {"site": sc.get("site"), "seed": sc.get("seed"), **{k: raw_cond.get(k) for k in ("tod", "weather", "pose", "occlusion") if raw_cond.get(k) is not None},
                    "profile": cam.get("profile"), "cam_h": cam.get("h"), "hbin": cameras.height_bin(cam.get("h"), cfg),
                    "pitch_deg": cam.get("pitch_deg"), "hfov": cam.get("hfov"), "lens": bool(cam.get("lens")), "look": bool(cam.get("look"))}
            if raw_cond.get("calibration"):
                cond["calibration"] = True
            scene_id = scene_identity(sc, stem)
            heldout_site_found = heldout_site_found or (test_site is not None and sc.get("site") == test_site)
            s = "calibration" if cond.get("calibration") else split_of(scene_id, sc.get("site"), test_site, test_profile, heldout_scene_ids)
            if s not in coco:
                coco[s] = {"images": [], "annotations": [], "categories": coco["train"]["categories"]}
                man[s], conds[s], dist[s] = [], {}, {}
                os.makedirs(os.path.join(dst, s), exist_ok=True)
            side = json.load(open(zp + ".cam.json")) if os.path.exists(zp + ".cam.json") else {}
            caps.append({"capture": os.path.basename(zp), "sha256": zsha, "split": s, "profile": cond["profile"], "hbin": cond["hbin"],
                         "site": cond.get("site"), "seed": cond.get("seed"), "sim_gen": side.get("sim_gen"), "sim_build_sha256": side.get("sim_build_sha256")})
            for fr in frames:
                base = f"{root}/frames/{fr}/"
                rgb = z.read(base + "rgb.png")
                boxes = json.loads(z.read(base + "boxes.json"))["boxes"]
                w, h = png_size(rgb)
                if cam.get("lens"):   # pinhole render -> measured lens (gym/lens.py); boxes move with the pixels
                    rgb = lens.warp(rgb, cam["lens"], cam["hfov"])
                    for b in boxes:
                        b["box2d"] = lens.map_box(b["box2d"], w, h, cam["lens"], cam["hfov"])
                body = None
                if cam.get("look"):   # field look, seeded by the output file name (gym/look.py)
                    rgb, body = fieldlook.apply(rgb, {**cam["look"], "tod": cond.get("tod")}, f"{stem}_{fr}")
                img_id = len(coco[s]["images"]) + 1
                fn = f"{stem}_{fr}.png"
                with open(os.path.join(dst, s, fn), "wb") as f:
                    f.write(rgb)
                coco[s]["images"].append({"id": img_id, "file_name": fn, "width": w, "height": h})
                conds[s][fn] = cond
                man[s].append({"file": fn, "sha256": hashlib.sha256(rgb).hexdigest(), "capture": os.path.basename(zp), "capture_sha256": zsha,
                               "frame": fr, "width": w, "height": h, "source": "synthetic", "camera": {k: cond[k] for k in ("profile", "cam_h", "hbin", "pitch_deg", "hfov", "lens", "look")},
                               "conditions": {k: cond[k] for k in ("site", "seed", "tod", "weather", "pose", "occlusion", "calibration") if k in cond}})
                for b in boxes:
                    if (namer is None and b["class_id"] not in KEEP) or (b.get("visibility") is not None and b["visibility"] < min_vis):
                        continue
                    x0, y0, x1, y1 = b["box2d"]
                    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(w, x1), min(h, y1)
                    if body is not None and fieldlook.hidden_share((x0, y0, x1, y1), body) > 0.7:
                        continue   # mostly behind the robot's own wheel
                    if x1 - x0 < min_px or y1 - y0 < min_px:
                        continue
                    name = namer(b) if namer else ("fence_damage" if b.get("change") == "fence_cut" else KEEP[b["class_id"]])
                    if name is None:
                        continue
                    coco[s]["annotations"].append({"id": ann_id, "image_id": img_id, "category_id": cats.index(name), "bbox": [x0, y0, x1 - x0, y1 - y0],
                                                   "area": (x1 - x0) * (y1 - y0), "iscrowd": 0})
                    if b.get("distance_m") is not None:
                        dist[s][ann_id] = round(float(b["distance_m"]), 1)
                    ann_id += 1
                    counts[name] += 1
    if test_site and not heldout_site_found:
        raise SystemExit(f"[coco] --test-site {test_site!r} was not found in any source capture; refusing a misleading holdout")
    for s, d in coco.items():
        with open(os.path.join(dst, s, "_annotations.coco.json"), "w") as f:
            json.dump(d, f)
        with open(os.path.join(dst, s, "_conditions.json"), "w") as f:
            json.dump(conds[s], f)
        with open(os.path.join(dst, s, "_distances.json"), "w") as f:   # annotation id -> metres from the camera
            json.dump(dist[s], f)
        with open(os.path.join(dst, s, "_manifest.jsonl"), "w") as f:   # per-frame provenance
            f.writelines(json.dumps(x) + "\n" for x in man[s])
    rfs = None
    if rfs_t:   # after the manifests are written: they list the unique frames, a repeat is the same frame
        rfs = repeat_factor(dst, rfs_t, rfs_max)
        print(f"[coco] repeat factor sampling on train: {rfs['images_before']} -> {rfs['images_after']} images; factors {rfs['repeat_factor']}")
    from collections import Counter
    split_sha = {s: sha256_file(os.path.join(dst, s, "_manifest.jsonl")) for s in coco}
    card = {"schema": "fsp.dataset-card/0.1", "source": "synthetic", "label": "SIM: rendered frames with exact labels; no field data",
            "made": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "renderer": "FSP browser simulator (three.js), batch API",
            "classes": cats, "class_map_note": ("classes and mapping from gym/v6_classes.py (boxes whose kind has no class are dropped, never guessed)" if namer else "7 FSP classes; a partner detector may use a different class list; no mapping is assumed until that list is shared (open question)"),
            "filters": {"min_visibility": min_vis, "min_box_px": min_px}, "split_rule": "sha1(site|seed|scenario) % 100: <80 train, <90 valid, else test; all camera views of one scene stay together; a calibration capture stays out of train, valid and test" + (f"; site {test_site} held out" if test_site else "") + (f"; scenes containing profile {test_profile} held out with all views" if test_profile else ""),
            "sources": [src] + ([extra] if extra else []), "extra_seeds": extra_seeds,
            "images": {s: len(d["images"]) for s, d in coco.items()}, "boxes": counts,
            "repeat_factor_sampling": rfs,
            "by_profile": {s: dict(Counter(m["camera"]["profile"] for m in man[s])) for s in man},
            "by_height_bin": {s: dict(Counter(m["camera"]["hbin"] for m in man[s])) for s in man},
            "manifest_sha256": split_sha, "camera_profiles_sha256": sha256_file(cameras.PROFILES_FILE),
            "captures": caps}
    with open(os.path.join(dst, "dataset_card.json"), "w") as f:
        json.dump(card, f, indent=1)
    print({s: len(d["images"]) for s, d in coco.items()}, counts)
    print("by camera profile:", card["by_profile"])
    print("by height bin:", card["by_height_bin"])
    return counts


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("src"); ap.add_argument("dst")
    ap.add_argument("--test-site", default=None, help="put every capture of this site in test, none in train (unseen-site test)")
    ap.add_argument("--test-profile", default=None, help="put every capture of this camera profile in test (unseen-camera test)")
    ap.add_argument("--extra", default=None, help="another capture folder to add (for example the older fixed-camera set)")
    ap.add_argument("--extra-seeds", default=None, help="only these seeds from --extra, e.g. 1-60")
    ap.add_argument("--rfs-t", type=float, default=0.0, help="repeat factor sampling threshold on the train split (0 = off), e.g. 0.1")
    ap.add_argument("--rfs-max", type=float, default=3.0, help="largest repeat factor")
    ap.add_argument("--classes10", action="store_true", help="v6: the 10-class list and mapping of gym/v6_classes.py instead of the 7 FSP classes")
    ap.add_argument("--clutter-other", default="object", choices=["object", "ignore"], help="with --classes10: other clutter props and left items become 'object' (ASSUMED) or stay unlabelled")
    a = ap.parse_args()
    nm = ct = None
    if a.classes10:
        import v6_classes
        nm, ct = (lambda b: v6_classes.synth_name(b, a.clutter_other)), v6_classes.CLASSES
    main(a.src, a.dst, namer=nm, cats=ct, test_site=a.test_site, extra=a.extra, extra_seeds=a.extra_seeds, test_profile=a.test_profile, rfs_t=a.rfs_t, rfs_max=a.rfs_max)
