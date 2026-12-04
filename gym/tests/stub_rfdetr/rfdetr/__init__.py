"""A stand-in for the rfdetr package so train_detector.py and eval_detector.py run in tests without a GPU.
It detects nothing, and its training writes a metrics.csv and a checkpoint file. Numbers from it mean nothing."""
import csv, os

__version__ = "stub"


class _Det:
    def __init__(self, boxes):
        self.xyxy = [b[1] for b in boxes]; self.class_id = [b[0] for b in boxes]; self.confidence = [0.9 for _ in boxes]


class _Cfg:
    resolution = 640


class _Params:
    def parameters(self):
        class P:
            def numel(self):
                return 1_000_000
        return [P()]


class _Base:
    def __init__(self, pretrain_weights=None, trust_checkpoint=False, resolution=None, num_classes=None, **kw):
        self.model_config = _Cfg(); self.model = type("M", (), {"model": _Params()})()
        self._gt = None

    def optimize_for_inference(self):
        pass

    def predict(self, img, threshold=0.5):
        return _Det([])

    def train(self, dataset_dir, epochs, output_dir, **kw):
        with open(os.path.join(output_dir, "metrics.csv"), "w", newline="") as f:
            w = csv.writer(f); w.writerow(["epoch", "step", "val/mAP_50", "val/mAP_50_95", "train/loss"])
            for e in range(epochs):
                w.writerow([e, e * 10, 0.5 + 0.1 * e, 0.3 + 0.05 * e, 2.0 - 0.1 * e])
        open(os.path.join(output_dir, "checkpoint_best_total.pth"), "wb").write(b"stub weights")


RFDETRNano = RFDETRSmall = RFDETRMedium = RFDETRBase = _Base
