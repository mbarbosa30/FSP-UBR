/* ---------- batch API: lets a script (gym/make_dataset.py) capture labelled data without clicking ---------- */
window.fspBatch = {
  version: 2,
  beats: () => ORDER.map(b => ({ id: b.id, site: b.sc.id, pov: !!b.pov })),
  cams: { fsp: { fwd: .78, h: .52, lookH: .9, hfov: null }, ubr001: { fwd: .86, h: .25, lookH: .2, hfov: 79.2 } },   // ubr001: RGB-D camera ~0.25 m up, 79.2° HFOV (ASSUMED until confirmed); set just ahead of the sim rover's nose so its body stays out of view
  async capture({ beat, seed = 1, frames = 4, pairs = true, robot = true, faults = true, cam = 'fsp' } = {}) {
    if (beat && (!cur || cur.id !== beat)) { await go(beat); await simWait(1.5); }
    while (busy || GT.busy) await frameWait();
    Object.assign(POVCFG, this.cams[cam] || this.cams.fsp); layout();
    if (robot) { setPOV(true); povUpdate(); }
    DR.faults = !!faults; drApply(seed >>> 0); await simWait(1.0);
    GT.frames = Math.max(1, Math.min(24, frames | 0)); GT.pairs = !!pairs;
    await gtCapture();
    if (!GT.blob) throw new Error('capture failed');
    const b64 = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(GT.blob); });
    return { name: GT.name, b64, frames: GT.frames, seed: DR.seed, site: cur.sc.id, cam };
  },
  /* which planted changes each seed puts in front of the robot camera (cheap: no rendering), for tuning the generator */
  async probe({ beat, seeds = [1, 2, 3], cam = 'ubr001' } = {}) {
    if (beat && (!cur || cur.id !== beat)) { await go(beat); await simWait(1.2); }
    Object.assign(POVCFG, this.cams[cam] || this.cams.fsp); layout(); setPOV(true); povUpdate();
    const out = [];
    for (const s of seeds) {
      DR.faults = true; drApply(s >>> 0); pov.updateMatrixWorld();
      const fr = new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(pov.projectionMatrix, pov.matrixWorldInverse));
      for (const c of DR.changes) { const p = c.root.position.clone(); p.y += .6; out.push({ seed: s, kind: c.kind, inView: fr.containsPoint(p), dist: +p.distanceTo(pov.position).toFixed(1) }); }
    }
    return out;
  }
};
