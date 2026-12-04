"""Silence third-party library noise during gym runs, unless VERBOSE=1.

Keeps our own [eval]/[fix]/[post]/[gym]/[compare]/[rfdetr]/[quickstart] lines and real errors and tracebacks.
The noise this exists for (seen on the 4 Dec rescore): torch.jit FutureWarnings, TracerWarnings from compile,
rfdetr deprecation warnings when from_checkpoint walks every class, transformers `loss_type=None`, and the
rf-detr "Model is not optimized for inference" warning, which fires when the source model's predict is used
(the parity check) even after inference(compile) has already been built.

Call apply() as early as possible, before importing torch, rfdetr or transformers. Idempotent. VERBOSE=1
(or true/yes) leaves everything as it was, or restores the logger filters if apply() already ran.
"""
import logging, os, warnings

_VERBOSE = {"1", "true", "yes", "on"}
_APPLIED = False
_SAVED_SHOW = None
_FILTERS = []   # (logger, filter) we attached, so VERBOSE can take them off

# messages we drop from third-party loggers (substring match). anything else, including ERROR, still prints.
_DROP_LOG = (
    "Model is not optimized for inference",
    "loss_type=None",
    "is unrecognized. Using the default loss",
)

_WARN_MESSAGE = (
    r"torch\.jit\.(script|trace|trace_method|freeze) is deprecated",
    r"Use a size-specific (class|segmentation class)",
    r"The `RFDETRLargeDeprecated` was deprecated",
    r"is_gradient_checkpointing is deprecated",
    r"Converting a tensor to a Python (boolean|integer) might cause the trace",
)

_DROP_TEXT = (
    "torch.jit.script is deprecated",
    "torch.jit.trace is deprecated",
    "torch.jit.trace_method is deprecated",
    "torch.jit.freeze is deprecated",
    "is_gradient_checkpointing is deprecated",
    "Use a size-specific",
    "RFDETRLargeDeprecated",
    "size-specific segmentation",
    "might cause the trace to be incorrect",
    "Model is not optimized for inference",
)

_LIB_PATH = ("/torch/", "/rfdetr/", "/transformers/", "site-packages/torch", "site-packages/rfdetr", "site-packages/transformers")


def verbose():
    return os.environ.get("VERBOSE", "").strip().lower() in _VERBOSE


class _DropKnown(logging.Filter):
    def filter(self, rec):
        try:
            msg = rec.getMessage()
        except Exception:
            return True
        return not any(s in msg for s in _DROP_LOG)


def apply():
    """Install the filters, or undo the logger filters when VERBOSE is set."""
    global _APPLIED, _SAVED_SHOW
    if verbose():
        restore()
        return False
    if _APPLIED:
        return True
    for pat in _WARN_MESSAGE:
        warnings.filterwarnings("ignore", message=pat)
    try:
        from torch.jit import TracerWarning
        warnings.filterwarnings("ignore", category=TracerWarning)
    except Exception:
        pass
    for mod in (r"torch(\.|$)", r"torch\.jit", r"rfdetr(\.|$)", r"transformers(\.|$)"):
        warnings.filterwarnings("ignore", category=FutureWarning, module=mod)
        warnings.filterwarnings("ignore", category=DeprecationWarning, module=mod)
    _SAVED_SHOW = warnings.showwarning
    warnings.showwarning = _showwarning
    for name in ("rf-detr", "rfdetr", "transformers", "transformers.modeling_utils", "transformers.configuration_utils"):
        log = logging.getLogger(name)
        f = _DropKnown()
        log.addFilter(f)
        _FILTERS.append((log, f))
    _APPLIED = True
    return True


def restore():
    """Take off the showwarning hook and logger filters. warnings.filterwarnings stays (start a new process for VERBOSE)."""
    global _APPLIED, _SAVED_SHOW
    if not _APPLIED:
        return
    if _SAVED_SHOW is not None:
        warnings.showwarning = _SAVED_SHOW
        _SAVED_SHOW = None
    for log, f in _FILTERS:
        try:
            log.removeFilter(f)
        except Exception:
            pass
    _FILTERS.clear()
    _APPLIED = False


def _showwarning(message, category, filename, lineno, file=None, line=None):
    """Drop TracerWarning even when torch was imported after apply(), and the listed messages by text."""
    if category.__name__ == "TracerWarning":
        return
    text = str(message)
    path = (filename or "").replace("\\", "/")
    if any(s in text for s in _DROP_TEXT) and any(p in path for p in _LIB_PATH):
        return
    if _SAVED_SHOW is not None:
        return _SAVED_SHOW(message, category, filename, lineno, file=file, line=line)


def hush_source_predict(model):
    """Stop the source model's predict() from logging 'not optimized for inference' during the parity check.
    We already built the optimized predictor; this flag only marks the warning as already issued."""
    if model is not None and hasattr(model, "_has_warned_about_not_being_optimized_for_inference"):
        try:
            model._has_warned_about_not_being_optimized_for_inference = True
        except Exception:
            pass
