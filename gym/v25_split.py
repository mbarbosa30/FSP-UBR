"""Time split for a native session. The fit reads the first 70% only.

Blocks are contiguous in time. First 70% train, next 10% tune, last 20% sealed.
Tune and sealed blocks are never returned to a fit. A marker in the sealed
window is a failure if a fit reads it.
"""

TRAIN = 0.70
TUNE = 0.80


def split_by_time(frames):
    """frames are dicts with t (seconds) and id. Returns train, tune, sealed lists.

    Boundaries follow the session clock, not a random frame draw. A frame whose
    time is inside a later block stays in that block.
    """
    if not frames:
        return [], [], []
    ordered = sorted(frames, key=lambda frame: (float(frame["t"]), str(frame["id"])))
    start = float(ordered[0]["t"])
    end = float(ordered[-1]["t"])
    span = end - start
    if span <= 0:
        return list(ordered), [], []
    train_end = start + TRAIN * span
    tune_end = start + TUNE * span
    train, tune, sealed = [], [], []
    for frame in ordered:
        t = float(frame["t"])
        if t < train_end or (t == start and train_end == start):
            train.append(frame)
        elif t < tune_end:
            tune.append(frame)
        else:
            sealed.append(frame)
    if ordered and ordered[0] not in train:
        train.insert(0, ordered[0])
    return train, tune, sealed


class Fit:
    """Reads train frames only. Tune and sealed ids are refused."""

    def __init__(self, frames):
        self.train, self.tune, self.sealed = split_by_time(frames)
        self.read_ids = []
        self._open = {frame["id"] for frame in self.train}

    def read(self, frame_id):
        if frame_id not in self._open:
            raise RuntimeError("fit refused a frame outside the train blocks: " + str(frame_id))
        self.read_ids.append(frame_id)
        return next(frame for frame in self.train if frame["id"] == frame_id)

    def frames(self):
        for frame in self.train:
            self.read(frame["id"])
        return list(self.train)
