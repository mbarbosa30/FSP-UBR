/* ---------- batch API: lets a script (gym/make_dataset.py) capture labelled data without clicking ---------- */
window.fspBatch = {
  version: 1,
  beats: () => ORDER.map(b => ({ id: b.id, site: b.sc.id, pov: !!b.pov })),
  async capture({ beat, seed = 1, frames = 4, pairs = true, robot = true, faults = true } = {}) {
    if (beat && (!cur || cur.id !== beat)) { await go(beat); await simWait(1.5); }
    while (busy || GT.busy) await frameWait();
    if (robot) setPOV(true);
    DR.faults = !!faults; drApply(seed >>> 0); await simWait(1.0);
    GT.frames = Math.max(1, Math.min(24, frames | 0)); GT.pairs = !!pairs;
    await gtCapture();
    if (!GT.blob) throw new Error('capture failed');
    const b64 = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(GT.blob); });
    return { name: GT.name, b64, frames: GT.frames, seed: DR.seed, site: cur.sc.id };
  }
};
