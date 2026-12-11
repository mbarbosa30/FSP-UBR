"""Split a noise corpus into a train half and a gate half that cannot overlap.

The gate half is the one the false-alarm test is allowed to see. Training may use
only the train half. Names are the split key, so the same file always lands in
the same half.
"""
import hashlib


def split_noise(names):
    train, gate = [], []
    for name in sorted(set(names)):
        bucket = hashlib.sha256(name.encode()).hexdigest()
        (train if bucket[0] in "01234567" else gate).append(name)
    if not train or not gate:
        raise ValueError("noise split collapsed: need files in both halves")
    if set(train) & set(gate):
        raise ValueError("noise split overlapped")
    return train, gate
