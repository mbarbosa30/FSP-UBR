# gym/native

Offline ingest for UBR robot-brain native rover exports (site S01 pilot). Self-contained: stdlib only, no network, no hub,
no import from the rest of gym/. Meant to move into UBR's private robot-gym repo as it is.

    python3 -m native ingest /data/shared/field/s01-native/<date>     # run from gym/
    python3 -m native ingest <dir> --replay                            # plus one offline replay HTML per boot
    python3 -m native replay ~/fsp-native/<date>                       # replay from ingest output
    python3 -m native score --labels labelset/annotations.json detections.jsonl
    sh native/build_pyz.sh                                             # one file, native-ingest.pyz
    python3 -m pytest native/tests                                     # synthetic fixtures only

Format assumptions and what to confirm: docs/native-ingest.md (in this repo; copy it along when moving).
