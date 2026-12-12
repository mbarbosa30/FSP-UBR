/* ---------- batch API: lets a script (gym/make_dataset.py) capture labelled data without clicking ---------- */
window.fspBatch = {
  version: 2,
  beats: () => ORDER.map(b => ({ id: b.id, site: b.sc.id, pov: !!b.pov })),
  /* camera profiles: the camera is a per-robot parameter, never a constant. h = lens height (m), fwd = offset ahead of the rover (m), lookH = aim height (m), hfov = horizontal field of view (deg) or null for the default.
     All values are ASSUMED until a real robot publishes its own measured profile. */
  cams: { fsp: { fwd: .78, h: .52, lookH: .9, hfov: null },
          'low-019': { fwd: .86, h: .19, lookH: .19, hfov: 90 },
          'low-025-rgbd': { fwd: .86, h: .25, lookH: .2, hfov: 79.2 },
          'tall-060': { fwd: .78, h: .6, lookH: .9, hfov: 90 } },
  profile(cam) { const c = this.cams[cam]; if (!c) throw new Error('unknown camera profile "' + cam + '"; use one of ' + Object.keys(this.cams).join(', ')); return c; },
  async capture({ beat, seed = 1, frames = 4, pairs = true, robot = true, faults = true, cam = 'fsp', extras = false, hold = null } = {}) {
    if (beat && (!cur || cur.id !== beat)) { await go(beat); await simWait(1.5); }
    while (busy || GT.busy) await frameWait();
    Object.assign(POVCFG, { jit: 0, roll: 0 }, this.profile(cam)); layout();
    if (robot) { setPOV(true); povUpdate(); }
    DR.faults = hold ? false : !!faults; DR.extras = hold ? false : !!extras; DR.hold = hold; drApply(seed >>> 0); DR.hold = null; await simWait(1.0);
    GT.frames = Math.max(1, Math.min(24, frames | 0)); GT.pairs = !!pairs;
    await gtCapture();
    if (!GT.blob) throw new Error('capture failed');
    const b64 = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(GT.blob); });
    return { name: GT.name, b64, frames: GT.frames, seed: DR.seed, site: cur.sc.id, cam };
  },
  /* which planted changes each seed puts in front of the robot camera (cheap: no rendering), for tuning the generator */
  async probe({ beat, seeds = [1, 2, 3], cam = 'low-025-rgbd', extras = false } = {}) {
    if (beat && (!cur || cur.id !== beat)) { await go(beat); await simWait(1.2); }
    Object.assign(POVCFG, { jit: 0, roll: 0 }, this.profile(cam)); layout(); setPOV(true); povUpdate();
    const out = [];
    for (const s of seeds) {
      DR.faults = true; DR.extras = !!extras; drApply(s >>> 0); pov.updateMatrixWorld();
      const fr = new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(pov.projectionMatrix, pov.matrixWorldInverse));
      for (const g of DR.dyn) { const k = g.userData.kind; if (!k) continue; const p = g.position.clone(); p.y += .3; out.push({ seed: s, thing: k, inView: fr.containsPoint(p), dist: +p.distanceTo(pov.position).toFixed(1) }); }
      for (const c of DR.changes) { const p = c.root.position.clone(); p.y += .6; out.push({ seed: s, kind: c.kind, inView: fr.containsPoint(p), dist: +p.distanceTo(pov.position).toFixed(1) }); }
    }
    return out;
  }
};

/* camera profile buttons: change the robot-camera lens height and field of view (all profiles are assumptions, shown as such) */
$$('[data-cam]').forEach(b => b.addEventListener('click', () => {
  Object.assign(POVCFG, { jit: 0, roll: 0 }, window.fspBatch.profile(b.dataset.cam)); layout();
  $$('[data-cam]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  toast({ en: 'Robot camera: ' + b.textContent + ' (assumed profile). Open the robot view to see it.', pt: 'Câmara do robô: ' + b.textContent + ' (perfil assumido). Abre a vista do robô para ver.' });
}));
