"""v6 versus the v5 engine on real S01 clips. Scores stay unread until the pass rule is locked.

The incumbent is robot-brain's models/rfdetr_s640_10class_v5_fp16.plan. v6 is not in that
repo yet. Two arms share the same clips: real_only, and sim_pretrained. This module does
not open images, does not copy a session, and does not invent the pass bar.
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_RULE = os.path.join(HERE, "v6_pass_rule.json")
INCUMBENT = "rfdetr_s640_10class_v5_fp16.plan"
ARMS = ("real_only", "sim_pretrained")


def load_rule(path=DEFAULT_RULE):
    with open(path) as fh:
        rule = json.load(fh)
    if rule.get("schema") != "fsp.v6-pass-rule/v1":
        raise ValueError("pass rule schema is not fsp.v6-pass-rule/v1")
    return rule


def rule_locked(rule):
    return bool(rule) and rule.get("locked") is True and rule.get("status") == "locked" and isinstance(rule.get("candidate_minus_incumbent_min"), (int, float))


def compare(rule, incumbent_recall, arms):
    """Return a result. Scores are not interpreted unless rule_locked(rule).

    incumbent_recall is one number. arms maps real_only and sim_pretrained to recall numbers.
    """
    if not rule_locked(rule):
        return {"ran": False, "reason": "pass rule not locked", "winner": None, "scores_read": False, "incumbent": INCUMBENT}
    missing = [name for name in ARMS if name not in (arms or {})]
    if missing or not isinstance(incumbent_recall, (int, float)):
        return {"ran": False, "reason": "scores incomplete", "winner": None, "scores_read": False, "incumbent": INCUMBENT}
    bar = float(rule["candidate_minus_incumbent_min"])
    gains = {name: float(arms[name]) - float(incumbent_recall) for name in ARMS}
    passed = {name: gains[name] >= bar for name in ARMS}
    winner = None
    if passed["sim_pretrained"] and not passed["real_only"]:
        winner = "sim_pretrained"
    elif passed["real_only"] and not passed["sim_pretrained"]:
        winner = "real_only"
    elif passed["sim_pretrained"] and passed["real_only"]:
        winner = "sim_pretrained" if gains["sim_pretrained"] > gains["real_only"] else "real_only"
    return {
        "ran": True,
        "reason": "pass rule locked",
        "winner": winner,
        "scores_read": True,
        "gains": gains,
        "passed": passed,
        "incumbent": rule.get("incumbent") or INCUMBENT,
        "bar": bar,
    }


def main():
    rule = load_rule()
    result = compare(rule, None, None)
    print(json.dumps(result))
    return 0 if result["ran"] is False and result["reason"] == "pass rule not locked" else 2


if __name__ == "__main__":
    raise SystemExit(main())
