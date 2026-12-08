import base64, json, os, subprocess, sys
import pytest
import sign, provenance

GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def test_rfc8032_vector_1_pure_python():
    seed = bytes.fromhex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")
    pub = bytes.fromhex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a")
    sig = bytes.fromhex("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b")
    assert sign.py_public(seed) == pub
    assert sign.py_sign(seed, b"") == sig
    assert sign.py_verify(pub, b"", sig)
    assert not sign.py_verify(pub, b"x", sig)


def test_pure_python_and_cryptography_agree():
    pytest.importorskip("cryptography")
    seed = os.urandom(32); msg = b"fsp manifest"
    assert sign.public_from_seed(seed) == sign.py_public(seed)
    assert sign.verify_bytes(sign.py_public(seed), msg, sign.py_sign(seed, msg))
    assert sign.py_verify(sign.public_from_seed(seed), msg, sign.sign_bytes(seed, msg))


def test_keygen_is_private_and_not_overwritten(fsp_home):
    k = str(fsp_home / "signing.key")
    sign.keygen(k)
    assert oct(os.stat(k).st_mode & 0o777) == "0o600"
    with pytest.raises(SystemExit):
        sign.keygen(k)


def test_sign_verify_round_trip_and_tamper(tmp_path, fsp_home):
    sign.keygen(sign.KEY_FILE)
    out = tmp_path / "run"; out.mkdir()
    (out / "model.pth").write_bytes(b"weights" * 100)
    (out / "eval.json").write_text(json.dumps({"map50": 0.8}))
    att = provenance.attest(str(out), "eval", [str(out / "eval.json"), str(out / "model.pth")], label="SIM")
    assert att["signed"] and att["key_id"] and att["manifest_b64"]
    man = base64.b64decode(att["manifest_b64"])
    assert sign.verify_bytes(base64.b64decode(att["pubkey"]), man, base64.b64decode(att["sig"]))
    assert "/" not in json.loads(man)["products"][0]["path"]   # names only, no absolute paths
    ok, lines = provenance.verify_dir(str(out)); assert ok, lines
    # an artefact changed after signing
    (out / "eval.json").write_text(json.dumps({"map50": 0.99}))
    ok, lines = provenance.verify_dir(str(out)); assert not ok and any("TAMPERED eval.json" in l for l in lines)
    # the manifest itself edited (to hide the change)
    mp = out / "fsp-manifest-eval.json"; m = json.loads(mp.read_text())
    m["products"][0]["sha256"] = provenance.sha256_file(str(out / "eval.json")); mp.write_text(json.dumps(m))
    good, why = sign.verify_file(str(mp)); assert not good and "changed after signing" in why
    # a signature from another key
    good, why = sign.verify_file(str(mp), pubkey_b64=base64.b64encode(sign.py_public(os.urandom(32))).decode()); assert not good


def test_unsigned_without_key(tmp_path):
    (tmp_path / "a.json").write_text("{}")
    att = provenance.attest(str(tmp_path), "eval", [str(tmp_path / "a.json")])
    assert att["signed"] is False and att["manifest_sha256"]


def test_attest_refuses_a_missing_artefact_instead_of_dropping_it(tmp_path):
    (tmp_path / "a.json").write_text("{}")
    import pytest
    with pytest.raises(ValueError, match="missing artefact"):
        provenance.attest(str(tmp_path), "eval", [str(tmp_path / "a.json"), str(tmp_path / "gone.pth")],
                          [str(tmp_path / "gone.json")])
    assert not (tmp_path / "fsp-manifest-eval.json").exists()   # no manifest that omits the missing files


def test_verify_dir_checks_materials_and_the_chain(tmp_path, fsp_home):
    import json as _json
    mat = tmp_path / "train.json"; mat.write_text("{}")
    prod = tmp_path / "eval.json"; prod.write_text("{}")
    provenance.attest(str(tmp_path), "eval", [str(prod)], [str(mat)])
    ok, lines = provenance.verify_dir(str(tmp_path)); assert ok, lines
    assert any("hash chain" in l for l in lines)
    mat.write_text('{"changed": true}')   # a material swapped after attesting
    ok, lines = provenance.verify_dir(str(tmp_path)); assert not ok and any("TAMPERED material" in l for l in lines)


def test_hash_chain_links_and_detects_edits(tmp_path):
    for i in range(3):
        (tmp_path / f"f{i}").write_text(str(i))
        provenance.attest(str(tmp_path), f"step{i}", [str(tmp_path / f"f{i}")])
    ok, why = provenance.chain_verify(); assert ok and why.startswith("3 entries"), why
    p = provenance.chain_path(); lines = open(p).read().splitlines()
    e = json.loads(lines[1]); e["step"] = "forged"; lines[1] = json.dumps(e, sort_keys=True)
    open(p, "w").write("\n".join(lines) + "\n")
    ok, why = provenance.chain_verify(); assert not ok and "edited" in why
    del lines[1]; open(p, "w").write("\n".join(l for l in lines) + "\n")
    ok, why = provenance.chain_verify(); assert not ok


def test_cli_verify_dir_exit_codes(tmp_path, fsp_home):
    env = dict(os.environ)
    subprocess.run([sys.executable, os.path.join(GYM, "sign.py"), "keygen"], check=True, env=env, capture_output=True)
    (tmp_path / "x.onnx").write_bytes(b"onnx")
    provenance.attest(str(tmp_path), "train", [str(tmp_path / "x.onnx")], key=str(fsp_home / "signing.key"))
    r = subprocess.run([sys.executable, os.path.join(GYM, "sign.py"), "verify-dir", str(tmp_path)], env=env, capture_output=True, text=True)
    assert r.returncode == 0 and "signature OK" in r.stdout, r.stdout + r.stderr
    (tmp_path / "x.onnx").write_bytes(b"onnx2")
    r = subprocess.run([sys.executable, os.path.join(GYM, "sign.py"), "verify-dir", str(tmp_path)], env=env, capture_output=True, text=True)
    assert r.returncode == 1 and "TAMPERED" in r.stdout
