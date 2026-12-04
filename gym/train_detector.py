"""Train or fine-tune an RF-DETR detector on a COCO dataset, and log the run to huggingJorge.

    python train_detector.py --data ~/fsp-coco --name "det-B synth pre-train" --epochs 30
    python train_detector.py --data <real-coco> --init runs/det-b-synth/checkpoint_best_total.pth --name "det-B real fine-tune"

The A/B comparison: A = real data only; B = synthetic pre-train, then the same real fine-tune. Compare their validation
mAP on the same real validation split. Logging to the hub is optional: it happens only when HJ_URL and HJ_RUNNER_TOKEN
are set, and only numbers are sent. Metrics are always written to <out>/hj_metrics.jsonl as well.
"""
import argparse, json, os, re, sys, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "runner"))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True, help="COCO folder with train/ valid/ (test/)")
    ap.add_argument("--name", default="detector run")
    ap.add_argument("--size", default="nano", choices=["nano", "small", "medium", "base"])
    ap.add_argument("--init", default=None, help="checkpoint to start from (fine-tune)")
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--accum", type=int, default=2)
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--out", default=None)
    ap.add_argument("--model-id", default="hj/patrol-det")
    ap.add_argument("--dataset-id", default="fsp/patrol-synth-v1")
    ap.add_argument("--public", action="store_true", help="make the run visible without sign-in")
    a = ap.parse_args()
    slug = re.sub(r"[^a-z0-9]+", "-", a.name.lower()).strip("-")
    out = a.out or os.path.join("runs", slug)
    os.makedirs(out, exist_ok=True)

    import rfdetr
    cls = {"nano": "RFDETRNano", "small": "RFDETRSmall", "medium": "RFDETRMedium", "base": "RFDETRBase"}[a.size]
    Model = getattr(rfdetr, cls)
    if a.init and os.path.isdir(a.init):
        from eval_detector import find_ckpt
        a.init = find_ckpt(a.init); print(f"[gym] starting from {a.init}")
    model = Model(pretrain_weights=a.init, trust_checkpoint=True) if a.init else Model()

    run = None
    if os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN"):
        from hj import Hub
        hub = Hub()
        cfg = {"size": a.size, "epochs": a.epochs, "batch": a.batch, "grad_accum": a.accum, "lr": a.lr, "init": os.path.basename(a.init) if a.init else "coco"}
        run = hub.start_run(a.name, kind="train", model_id=a.model_id, dataset_id=a.dataset_id, config=cfg, visibility="public" if a.public else "private")
        print(f"[gym] logging to huggingJorge as {run.id}")

    log = open(os.path.join(out, "hj_metrics.jsonl"), "a")
    best = {"map50": 0.0, "map": 0.0}
    t0 = time.time()

    # RF-DETR (PyTorch Lightning) writes <out>/metrics.csv; a small thread forwards each finished epoch.
    import csv, threading
    sent, stop = set(), threading.Event()

    def forward():
        path = os.path.join(out, "metrics.csv")
        rows = []
        if os.path.exists(path):
            with open(path, newline="") as f:
                rows = list(csv.DictReader(f))
        by_epoch = {}
        for r in rows:
            ep = r.get("epoch")
            if ep in (None, ""):
                continue
            d = by_epoch.setdefault(int(float(ep)), {})
            for k, v in r.items():
                try:
                    if v not in (None, "") and k not in ("epoch", "step"):
                        d[k] = float(v)
                except ValueError:
                    pass
        done_epochs = sorted(by_epoch)[:-1] if not stop.is_set() else sorted(by_epoch)   # the last one may still be filling
        for ep in done_epochs:
            if ep in sent:
                continue
            d = by_epoch[ep]
            vals = {k: v for k, v in d.items() if "/" in k and ("loss" in k or "mAP" in k or "lr" in k)}
            m50 = d.get("val/ema_mAP_50", d.get("val/mAP_50"))
            m = d.get("val/ema_mAP_50_95", d.get("val/mAP_50_95"))
            if m50 is not None:
                vals["val/map50"] = m50; best["map50"] = max(best["map50"], m50)
            if m is not None:
                vals["val/map"] = m; best["map"] = max(best["map"], m)
            loss = next((v for k, v in d.items() if k.startswith("train/loss")), None)
            if loss is not None:
                vals["train/loss"] = loss
            vals["time/epoch_min"] = (time.time() - t0) / 60 / (ep + 1)
            log.write(json.dumps({"epoch": ep, **vals}) + "\n"); log.flush()
            if run:
                run.log(ep, dict(list(vals.items())[:60]))
            sent.add(ep)
            print(f"[gym] epoch {ep}: map50 {vals.get('val/map50', float('nan')):.4f} loss {vals.get('train/loss', float('nan')):.4f}")

    def watch():
        while not stop.wait(30):
            try:
                forward()
            except Exception as e:
                print(f"[gym] metrics watcher: {e}")

    threading.Thread(target=watch, daemon=True).start()
    ok = False
    try:
        model.train(dataset_dir=a.data, epochs=a.epochs, batch_size=a.batch, grad_accum_steps=a.accum, lr=a.lr, output_dir=out)
        ok = True
    finally:
        stop.set()
        try:
            forward()
        except Exception:
            pass
        hours = (time.time() - t0) / 3600
        summary = {"best_val_map50": round(best["map50"], 4), "best_val_map": round(best["map"], 4), "best_map50": round(best["map50"], 4), "split": "valid", "source": "synthetic", "gpu_hours": round(hours, 2)}   # best_map50 kept for old readers
        json.dump({**summary, "run_id": run.id if run else None}, open(os.path.join(out, "summary.json"), "w"), indent=1)
        if run:
            run.finish("done" if ok else "failed", summary)
        print(f"[gym] {'done' if ok else 'stopped'}: {summary} · checkpoints in {out}")


if __name__ == "__main__":
    main()
