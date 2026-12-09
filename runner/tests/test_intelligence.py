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
        hub.publish_intelligence("unknown", "record", {})
    except ValueError:
        pass
    else:
        raise AssertionError("unknown kind must fail before network I/O")
