"""The gym's own Clopper-Pearson (eval_detector.clopper_pearson, no scipy at run time) against scipy's exact interval."""
import pytest

scipy_stats = pytest.importorskip("scipy.stats")
import eval_detector

CASES = [(0, 1), (1, 1), (0, 10), (10, 10), (1, 10), (9, 10), (5, 10), (3, 59), (59, 59), (58, 59), (30, 100), (87, 100), (460, 512),
         (1279, 1390), (1, 1390), (1389, 1390), (7, 41), (64, 91), (298, 299)]


@pytest.mark.parametrize("k,n", CASES)
def test_clopper_pearson_matches_scipy(k, n):
    lo, hi = eval_detector.clopper_pearson(k, n)
    ci = scipy_stats.binomtest(k, n).proportion_ci(confidence_level=0.95, method="exact")
    assert lo == pytest.approx(ci.low, abs=1.5e-4)   # the gym rounds to 4 decimals
    assert hi == pytest.approx(ci.high, abs=1.5e-4)


def test_zero_trials_has_no_interval():
    assert eval_detector.clopper_pearson(0, 0) == (None, None)
