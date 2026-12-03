/* ---------- realism: planar sea reflections, filmic grade, cinematic mode ---------- */
const REAL = { film: false, lb: 0, split: .22, ca: .0012, refl: null, wet: 0 };
/* 1. finish pass: chromatic aberration, split-tone grade, gentle S-curve, letterbox (grain and vignette as before) */
Object.assign(finish.uniforms, { uLB: { value: 0 }, uSplit: { value: .22 }, uCA: { value: .0012 }, uSat: { value: 1 } });
finish.material.uniforms = finish.uniforms;
finish.material.fragmentShader = `uniform sampler2D tDiffuse; uniform float uTime, uGrain, uVig, uMono, uLB, uSplit, uCA, uSat; varying vec2 vUv;
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime) * 43758.5453); }
void main(){
  vec2 d = vUv - .5; float r2 = dot(d, d);
  vec4 c = texture2D(tDiffuse, vUv);
  if (uMono > .5) { float l = dot(c.rgb, vec3(.3, .59, .11)); l = pow(l, .85); c.rgb = vec3(l) * vec3(.9, 1., .94); }
  else {
    float ca = uCA * r2 * 4.; c.r = texture2D(tDiffuse, vUv + d * ca).r; c.b = texture2D(tDiffuse, vUv - d * ca).b;
    float l = dot(c.rgb, vec3(.3, .59, .11)); c.rgb = max(mix(vec3(l), c.rgb, uSat), 0.);
    c.rgb = mix(c.rgb, c.rgb * vec3(.9, 1., 1.08), uSplit * (1. - smoothstep(0., .45, l)));
    c.rgb = mix(c.rgb, c.rgb * vec3(1.07, 1., .9), uSplit * smoothstep(.4, 1., l));
    vec3 s = clamp(c.rgb, 0., 1.); c.rgb = mix(c.rgb, s * s * (3. - 2. * s), uSplit * .3);
  }
  c.rgb *= 1. - uVig * r2 * 1.7;
  c.rgb += (h(vUv * 917.) - .5) * uGrain;
  float bar = step(vUv.y, uLB) + step(1. - uLB, vUv.y);
  c.rgb = mix(c.rgb, vec3(0.), clamp(bar, 0., 1.));
  gl_FragColor = c;
}`;
finish.material.needsUpdate = true;

/* 2. depth of field for cinematic mode (desktop only, loaded on demand) */
let bokeh = null;
function ensureBokeh() {
  if (bokeh || mq.matches || !X.BokehPass) return bokeh;
  bokeh = new X.BokehPass(scene, cam, { focus: 30, aperture: .00045, maxblur: .006 });
  bokeh.enabled = false;
  const i = composer.passes.indexOf(bloom); composer.insertPass(bokeh, Math.max(1, i));
  return bokeh;
}
function setFilm(on) {
  REAL.film = on; ensureBokeh();
  if (bokeh) bokeh.enabled = on;
  controls.autoRotate = on;
  document.body.classList.toggle('film', on);
  $$('[data-film]').forEach(b => b.setAttribute('aria-pressed', String(on)));
  toast((on ? { en: 'Cinematic view: letterbox, depth of field and a slow camera. Drag any time to take over.', pt: 'Vista cinematográfica: formato de cinema, profundidade de campo e câmara lenta. Arrasta para assumir.' } : { en: 'Cinematic view off.', pt: 'Vista cinematográfica desligada.' }));
}
$$('[data-film]').forEach(b => b.addEventListener('click', () => setFilm(!REAL.film)));
controls.addEventListener('start', () => { if (REAL.film) controls.autoRotate = false; });
controls.addEventListener('end', () => { if (REAL.film) setTimeout(() => { if (REAL.film) controls.autoRotate = true; }, 2500); });

/* 3. planar reflections on the port's sea (mirror camera, clip at the water plane) */
const reflPlane = new T.Plane(new T.Vector3(0, 1, 0), 1.6), reflCam = new T.PerspectiveCamera(), reflTM = new T.Matrix4();
const reflRT = new T.WebGLRenderTarget(256, 256, { type: T.HalfFloatType });
const rN = new T.Vector3(), rP = new T.Vector3(), rV = new T.Vector3(), rT = new T.Vector3(), rU = new T.Vector3(), rLook = new T.Vector3();
function patchSea(sc) {
  const m = sc.seaMat; if (!m || m.userData.refl) return;
  m.userData.refl = true;
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev && prev(sh, r);
    sh.uniforms.tRefl = { value: reflRT.texture }; sh.uniforms.uRM = { value: reflTM }; sh.uniforms.uReflK = REAL.reflK || (REAL.reflK = { value: 1 });
    sh.vertexShader = 'uniform mat4 uRM; varying vec4 vRC;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vRC = uRM * modelMatrix * vec4(transformed, 1.);');
    sh.fragmentShader = 'uniform sampler2D tRefl; uniform float uReflK; varying vec4 vRC;\n' + sh.fragmentShader.replace('#include <opaque_fragment>',
      'vec4 rc = vRC; rc.xy += normal.xy * rc.w * .035; vec3 refl = texture2DProj(tRefl, rc).rgb; float fr = .04 + .96 * pow(1. - clamp(dot(normalize(vViewPosition), normal), 0., 1.), 5.); outgoingLight = mix(outgoingLight, refl, clamp(fr * 1.15 + .1, 0., .92) * uReflK);\n#include <opaque_fragment>');
  };
  m.needsUpdate = true;
}
function reflectStep() {
  const sc = cur && cur.sc; if (!sc || !sc.seaMat || !sc.sea || busy) return;
  patchSea(sc);
  const want = (sensor === 'camera' || sensor === 'ir') && active !== pov ? 1 : 0;
  if (REAL.reflK) REAL.reflK.value = want;
  if (!want) return;
  const w = Math.max(64, Math.round(W * dpr * (mq.matches ? .35 : .5))), h = Math.max(64, Math.round(H * dpr * (mq.matches ? .35 : .5)));
  if (reflRT.width !== w || reflRT.height !== h) reflRT.setSize(w, h);
  const c = active; c.updateMatrixWorld();
  rV.setFromMatrixPosition(c.matrixWorld); rLook.set(0, 0, -1).applyQuaternion(c.quaternion); rT.copy(rV).addScaledVector(rLook, 100);
  rV.y = -3.2 - rV.y; rT.y = -3.2 - rT.y; rU.set(0, 1, 0).applyQuaternion(c.quaternion); rU.y = -rU.y;
  reflCam.position.copy(rV); reflCam.up.copy(rU); reflCam.lookAt(rT);
  reflCam.fov = c.fov; reflCam.aspect = c.aspect; reflCam.near = c.near; reflCam.far = c.far;
  if (c.view && c.view.enabled) reflCam.setViewOffset(c.view.fullWidth, c.view.fullHeight, c.view.offsetX, -c.view.offsetY, c.view.width, c.view.height); else reflCam.clearViewOffset();
  reflCam.updateProjectionMatrix(); reflCam.updateMatrixWorld();
  reflTM.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(reflCam.projectionMatrix).multiply(reflCam.matrixWorldInverse);
  const vis = sc.sea.visible; sc.sea.visible = false;
  const old = renderer.getRenderTarget(), oc = renderer.clippingPlanes, au = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false; renderer.clippingPlanes = [reflPlane];
  renderer.setRenderTarget(reflRT); renderer.clear(); renderer.render(scene, reflCam);
  renderer.setRenderTarget(old); renderer.clippingPlanes = oc; renderer.shadowMap.autoUpdate = au;
  sc.sea.visible = vis;
}

/* 5. per-frame: grade targets, letterbox, focus distance */
function realStep(dt) {
  const k = Math.min(1, dt * 2.5), lbT = REAL.film ? Math.max(0, .5 - (W / H) / 2.39 / 2) : 0;
  REAL.lb += (lbT - REAL.lb) * k; finish.uniforms.uLB.value = REAL.lb;
  const th = sensor === 'thermal' || sensor === 'lidar';
  finish.uniforms.uSplit.value += ((th ? 0 : REAL.film ? .5 : .22) - finish.uniforms.uSplit.value) * k;
  finish.uniforms.uCA.value += ((th ? 0 : REAL.film ? .005 : .0012) - finish.uniforms.uCA.value) * k;
  if (bokeh && bokeh.enabled) {
    bokeh.camera = active; bokeh.renderScene = scene;
    const focusOn = drive.on ? drivenG() : R1.g;
    const f = active.position.distanceTo(focusOn.position);
    bokeh.uniforms.focus.value += (f - bokeh.uniforms.focus.value) * Math.min(1, dt * 3);
    bokeh.uniforms.aperture.value = active === pov ? 0 : .00045;
  }
}
