from runner.hj import Hub


def make_hub(field=False):
    hub = Hub(url="https://example.invalid", token="test-token")
    hub.field = field
    sent = []
    hub.ingest = lambda body: sent.append(body) or {"ok": True}
    return hub, sent


def test_sim_world_snapshot_can_be_explicitly_public():
    hub, sent = make_hub()
    hub.publish_world_snapshot({"snapshot_id":"s1","evidence_class":"SIM","visibility":"public"})
    assert sent[0]["kind"] == "world_snapshot"
    assert sent[0]["snapshot"]["visibility"] == "public"
    assert sent[0]["snapshot"]["evidence_class"] == "SIM"


def test_field_client_forces_every_record_private_and_field_labelled():
    hub, sent = make_hub(field=True)
    hub.publish_engram({"engram_id":"e1","evidence_class":"SIM","visibility":"public"})
    assert sent[0]["kind"] == "engram"
    assert sent[0]["engram"]["evidence_class"] == "FIELD"
    assert sent[0]["engram"]["visibility"] == "private"


def test_qualified_evidence_is_never_public():
    hub, sent = make_hub()
    hub.publish_patrol_evaluation({"evaluation_id":"p1","evidence_class":"QUALIFIED","visibility":"public"})
    assert sent[0]["evaluation"]["visibility"] == "private"


def test_clock_calibration_and_capability_use_canonical_ingest_kinds():
    hub, sent = make_hub()
    hub.publish_clock_calibration({"id":"c1","evidence_class":"FIELD","visibility":"public"})
    hub.publish_robot_capability({"robot_id":"r1","evidence_class":"REPLAY","visibility":"public"})
    assert sent[0]["kind"] == "clock_calibration"
    assert sent[0]["calibration"]["visibility"] == "private"
    assert sent[1]["kind"] == "robot_capability"
    assert sent[1]["profile"]["visibility"] == "public"


def test_unknown_intelligence_kind_is_rejected_locally():
    hub, _ = make_hub()
    try:
        hub.publish_intelligence("unknown", {})
    except ValueError:
        pass
    else:
        raise AssertionError("unknown kind must fail before network I/O")


def test_synthetic_training_runs_default_public_but_unclassified_and_field_stay_private():
    hub, sent = make_hub()
    hub.start_run("synthetic patrol", kind="train", config={"source": "synthetic", "recipe": "policy"})
    assert sent[0]["run"]["visibility"] == "public"

    hub_sim, sent_sim = make_hub()
    hub_sim.start_run("sim source", kind="train", source="SIM")
    assert sent_sim[0]["run"]["visibility"] == "public"

    hub_label, sent_label = make_hub()
    hub_label.start_run("sim label", kind="train", config={"label": "SIM"})
    assert sent_label[0]["run"]["visibility"] == "public"

    hub2, sent2 = make_hub()
    hub2.start_run("unclassified hardware run", kind="train")
    assert sent2[0]["run"]["visibility"] == "private"

    hub3, sent3 = make_hub()
    hub3.start_run("field recording", kind="train", config={"source": "field"})
    assert sent3[0]["run"]["visibility"] == "private"
    assert sent3[0]["run"]["config"]["label"] == "FIELD"

    hub4, sent4 = make_hub()
    hub4.start_run("explicitly private synthetic run", kind="train", visibility="private", config={"source": "synthetic"})
    assert sent4[0]["run"]["visibility"] == "private"
