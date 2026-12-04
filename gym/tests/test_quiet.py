"""Library noise is hidden by default; our [eval]/[fix]/[post] lines and real errors still print. VERBOSE=1 restores it."""
import os, subprocess, sys

GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

PROBE = r"""
import logging, sys, warnings, os
sys.path.insert(0, os.environ["GYM"])
import quiet
quiet.apply()
print("[eval] input 640x640")
warnings.warn("torch.jit.script is deprecated. Please switch to torch.compile", FutureWarning)
class TracerWarning(Warning):
    pass
warnings.warn("Converting a tensor to a Python boolean might cause the trace to be incorrect", TracerWarning)
log = logging.getLogger("rf-detr")
h = logging.StreamHandler(sys.stderr)
h.setFormatter(logging.Formatter("[WARNING] rf-detr - %(message)s"))
log.addHandler(h); log.setLevel(logging.WARNING); log.propagate = False
log.warning("Model is not optimized for inference. Latency may be higher than expected. Create predictor = native_model.inference(...)")
log.warning("a real rfdetr problem")
log.error("a real rfdetr error")
tlog = logging.getLogger("transformers")
th = logging.StreamHandler(sys.stderr)
th.setFormatter(logging.Formatter("[transformers] %(message)s"))
tlog.addHandler(th); tlog.setLevel(logging.WARNING); tlog.propagate = False
tlog.warning("`loss_type=None` was set in the config but it is unrecognized. Using the default loss: `ForCausalLMLoss`.")
print("[fix] 3/4 checking")
print("[post] done")
"""


def run(verbose=False, extra=""):
    env = dict(os.environ, GYM=GYM)
    env.pop("PYTHONWARNINGS", None)
    if verbose:
        env["VERBOSE"] = "1"
    else:
        env.pop("VERBOSE", None)
    r = subprocess.run([sys.executable, "-c", PROBE + extra], capture_output=True, text=True, env=env)
    return r.returncode, r.stdout, r.stderr


def test_hides_library_noise_keeps_our_lines_and_real_errors():
    code, out, err = run()
    assert code == 0, err
    assert "[eval] input 640x640" in out and "[fix] 3/4 checking" in out and "[post] done" in out
    blob = out + err
    assert "torch.jit.script is deprecated" not in blob
    assert "might cause the trace to be incorrect" not in blob
    assert "Model is not optimized for inference" not in blob
    assert "loss_type=None" not in blob
    assert "a real rfdetr problem" in err
    assert "a real rfdetr error" in err


def test_verbose_restores_library_warnings():
    code, out, err = run(verbose=True)
    assert code == 0, err
    assert "[eval] input 640x640" in out
    blob = out + err
    assert "torch.jit.script is deprecated" in blob
    assert "Model is not optimized for inference" in blob
    assert "loss_type=None" in blob


def test_real_traceback_is_not_swallowed():
    env = dict(os.environ, GYM=GYM)
    env.pop("PYTHONWARNINGS", None); env.pop("VERBOSE", None)
    r = subprocess.run(
        [sys.executable, "-c", "import os,sys; sys.path.insert(0, os.environ['GYM']); import quiet; quiet.apply(); 1/0"],
        capture_output=True, text=True, env=env,
    )
    assert r.returncode != 0
    assert "ZeroDivisionError" in r.stderr and "Traceback" in r.stderr


def test_hush_source_predict_sets_the_flag():
    import quiet
    class M:
        _has_warned_about_not_being_optimized_for_inference = False
    quiet.hush_source_predict(M())
    m = M(); quiet.hush_source_predict(m)
    assert m._has_warned_about_not_being_optimized_for_inference is True
    quiet.hush_source_predict(None)  # must not raise
