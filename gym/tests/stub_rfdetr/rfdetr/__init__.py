"""A stand-in for the rfdetr package so train_detector.py and eval_detector.py run in tests without a GPU.
It detects nothing, and its training writes a metrics.csv and a checkpoint file. Numbers from it mean nothing."""
import csv, json, os

__version__ = "stub"


class _Det:
    def __init__(self, boxes):
        self.xyxy = [b[1] for b in boxes]; self.class_id = [b[0] for b in boxes]; self.confidence = [b[2] if len(b) > 2 else 0.9 for b in boxes]


class _Cfg:
    resolution = 512   # the class default, like RFDETRSmall


class _Params:
    def parameters(self):
        class P:
            def numel(self):
                return 1_000_000
        return [P()]


class _Base:
    def __init__(self, pretrain_weights=None, trust_checkpoint=False, resolution=None, num_classes=None, **kw):
        self.model_config = _Cfg()
        if resolution:
            self.model_config.resolution = resolution
        if os.environ.get("STUB_LOG"):   # tests read the input size every load actually used
            open(os.environ["STUB_LOG"], "a").write(json.dumps({"resolution": self.model_config.resolution, "weights": os.path.basename(str(pretrain_weights))}) + "\n")
        self.model = type("M", (), {"model": _Params()})()
        self._gt = None

    def optimize_for_inference(self):
        pass

    def predict(self, img, threshold=0.5):
        """STUB_PREDS = a json file {first pixel value of the image: [[class, [x1,y1,x2,y2], score], ...]}; else detects nothing."""
        if os.environ.get("STUB_PREDS"):
            table = json.load(open(os.environ["STUB_PREDS"]))
            return _Det([b for b in table.get(str(img.getpixel((0, 0))[0]), []) if b[2] >= threshold])
        return _Det([])

    def train(self, dataset_dir, epochs, output_dir, **kw):
        with open(os.path.join(output_dir, "metrics.csv"), "w", newline="") as f:
            w = csv.writer(f); w.writerow(["epoch", "step", "val/mAP_50", "val/mAP_50_95", "train/loss"])
            for e in range(epochs):
                w.writerow([e, e * 10, 0.5 + 0.1 * e, 0.3 + 0.05 * e, 2.0 - 0.1 * e])
        open(os.path.join(output_dir, "checkpoint_best_total.pth"), "wb").write(b"stub weights")


RFDETRNano = RFDETRSmall = RFDETRMedium = RFDETRBase = _Base


def _export(self, output_dir="output", shape=None, **kw):
    """Stub export: writes a placeholder file named like rfdetr's (not a loadable ONNX graph)."""
    os.makedirs(output_dir, exist_ok=True)
    open(os.path.join(output_dir, "inference_model.onnx"), "wb").write(b"stub onnx " + str(shape).encode())


_Base.export = _export
