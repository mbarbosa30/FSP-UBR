/* ---------- realism pass: land that rises around each site, ground cover, wear and grime, real-world light,
   per-filter sensor physics, suspension and gusts ----------
   Everything here is derived from the scene as built: whatever stands on the ground keeps it level, the land
   between and beyond rises into hills with a slope-aware surface, and the robots feel that ground. */

/* ---------- 1. terrain ---------- */
const vq = (x, z) => { const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi, u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = zf * zf * zf * (zf * (zf * 6 - 15) + 10); return lerp(lerp(hash2(xi, zi), hash2(xi + 1, zi), u), lerp(hash2(xi, zi + 1), hash2(xi + 1, zi + 1), u), v); };
const fbmT = (x, z, o = 5) => { let s = 0, a = .5, f = 1; for (let i = 0; i < o; i++) { s += a * vq(x * f + i * 17.3, z * f - i * 9.1); a *= .5; f *= 2.03; } return s; };
const ridT = (x, z, o = 5) => { let s = 0, a = .5, f = 1, w = 1; for (let i = 0; i < o; i++) { let n = 1 - Math.abs(vq(x * f + i * 31.7, z * f + i * 7.9) * 2 - 1); n *= n * w; w = clamp(n * 1.6, 0, 1); s += a * n; a *= .5; f *= 2.1; } return s; };
const keyOf = m => (m && matKeys().get(Array.isArray(m) ? m[0] : m)) || '';
const lay = (base, fn) => pixTex(512, (u, v, o) => { const k = fn(u, v); o[0] = clamp(base[0] * k, 0, 255); o[1] = clamp(base[1] * k, 0, 255); o[2] = clamp(base[2] * k, 0, 255); });
const terTex = () => tex('terTex', () => ({
  g: lay([60, 80, 40], (u, v) => .55 + fbm(u * 24, v * 24, 4, 24) * .55 + (Math.random() - .5) * .3 + (fbm(u * 90, v * 8, 2, 90) > .62 ? .2 : 0)),
  d: lay([146, 124, 78], (u, v) => .55 + fbm(u * 20, v * 20, 4, 20) * .5 + (Math.random() - .5) * .26 + (fbm(u * 110, v * 9, 2, 110) > .6 ? .16 : 0)),
  s: lay([96, 82, 64], (u, v) => .5 + fbm(u * 16, v * 16, 4, 16) * .55 + (Math.random() < .035 ? .45 : 0) + (Math.random() - .5) * .16),
  r: lay([122, 118, 110], (u, v) => { const n = fbm(u * 8, v * 8, 5, 8), c = Math.abs(fbm(u * 14 + 3, v * 14, 3, 14) - .5) < .025 ? .45 : 1; return (.5 + n * .65 + (Math.random() - .5) * .12) * c; }),
  m: pixTex(256, (u, v, o) => { o[0] = 255 * fbm(u * 6, v * 6, 5, 6); o[1] = 255 * fbm(u * 9 + 3, v * 9, 4, 9); o[2] = 255 * fbm(u * 4, v * 4 + 5, 4, 4); }, false)
}));
const TU = { uWet: { value: 0 } };
const terrainMat = () => MAT.grass_terrain || (MAT.grass_terrain = (() => {
  const m = new T.MeshStandardMaterial({ color: 0xffffff, roughness: .95, metalness: 0 }), TX = terTex();
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { tG: { value: TX.g }, tD: { value: TX.d }, tS: { value: TX.s }, tR: { value: TX.r }, tM: { value: TX.m }, uWet: TU.uWet });
    sh.vertexShader = 'attribute float aEdge; varying float vEdge; varying vec3 vWP; varying vec3 vWN;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vEdge = aEdge; vWP = (modelMatrix * vec4(transformed, 1.)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = `uniform sampler2D tG, tD, tS, tR, tM; uniform float uWet; varying float vEdge; varying vec3 vWP; varying vec3 vWN;
vec3 perturbN(vec3 p, vec3 n, vec2 dH, float fd){ vec3 sx = normalize(dFdx(p)), sy = normalize(dFdy(p)); vec3 r1 = cross(sy, n), r2 = cross(n, sx); float det = dot(sx, r1) * fd; vec3 g = sign(det) * (dH.x * r1 + dH.y * r2); return normalize(abs(det) * n - g); }
` + sh.fragmentShader
      .replace('#include <map_fragment>', `vec2 wp = vWP.xz; vec3 mac = texture2D(tM, wp / 520.).rgb, mac2 = texture2D(tM, wp / 83. + .37).rgb;
  float slope = 1. - clamp(normalize(vWN).y, 0., 1.);
  vec3 cG = texture2D(tG, wp / 3.4).rgb * .6 + texture2D(tG, wp / 16.).rgb * .4, cD = texture2D(tD, wp / 4.1).rgb * .6 + texture2D(tD, wp / 19.).rgb * .4, cS = texture2D(tS, wp / 2.6).rgb;
  vec3 bw = pow(abs(normalize(vWN)), vec3(4.)); bw /= (bw.x + bw.y + bw.z);
  vec3 cR = texture2D(tR, vWP.zy / 6.).rgb * bw.x + texture2D(tR, vWP.xz / 6.).rgb * bw.y + texture2D(tR, vWP.xy / 6.).rgb * bw.z;
  float wDry = smoothstep(.4, .68, mac.r + vWP.y * .006 + (mac2.g - .5) * .25);
  vec3 col = mix(cG, cD, wDry);
  float wSoil = max(smoothstep(.64, .82, mac2.r) * .7, (1. - smoothstep(.0, .5, vEdge)) * .8); col = mix(col, cS, wSoil);
  float wRock = smoothstep(.3, .55, slope + (mac2.b - .5) * .2); col = mix(col, cR, wRock);
  col *= (.74 + .5 * mac.b) * (1. - uWet * .3);
  diffuseColor.rgb *= col; float hgt = dot(col, vec3(.333));`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(mix(.97, .84, wRock), .5, uWet);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = perturbN(-vViewPosition, normal, vec2(dFdx(hgt), dFdy(hgt)) * (1.1 + 1.5 * wRock), faceDirection);');
  };
  m.customProgramCacheKey = () => 'fsp-terrain';
  return m;
})());
/* ground cover: grass tufts, shrubs and stones; tufts bend in the wind */
const gsway = (m, k = .12) => { m.onBeforeCompile = sh => { sh.uniforms.uWT = windU.uWT; sh.uniforms.uWind = windU.uWind; sh.vertexShader = 'uniform float uWT, uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  float gph = instanceMatrix[3].x * .21 + instanceMatrix[3].z * .17;
#else
  float gph = 0.;
#endif
  float gb = max(position.y, 0.) * ${k.toFixed(3)} * uWind; transformed.x += sin(uWT * 2.1 + gph) * gb; transformed.z += cos(uWT * 1.7 + gph * 1.3) * gb * .6;`); }; m.customProgramCacheKey = () => 'fsp-gsway' + k; return m; };
const bladeTex = () => tex('bladeT', () => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.clearRect(0, 0, 128, 128);
  for (let k = 0; k < 34; k++) { const x = 8 + Math.random() * 112, h = 50 + Math.random() * 76, lean = (Math.random() - .5) * 46, w = 1.6 + Math.random() * 2.2, r = Math.random(), dry = r < .4; const gr = g.createLinearGradient(0, 128, 0, 128 - h); gr.addColorStop(0, dry ? 'rgb(66,60,40)' : 'rgb(34,48,24)'); gr.addColorStop(1, dry ? `rgb(${170 + r * 40},${150 + r * 30},${100 + r * 20})` : `rgb(${86 + r * 40},${112 + r * 30},${52 + r * 16})`); g.fillStyle = gr; g.beginPath(); g.moveTo(x - w, 128); g.quadraticCurveTo(x + lean * .35 - w * .5, 128 - h * .55, x + lean, 128 - h); g.quadraticCurveTo(x + lean * .35 + w * .5, 128 - h * .55, x + w, 128); g.closePath(); g.fill(); }
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = MAXANISO; return t; });
const leafTex = () => tex('leafT', () => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.clearRect(0, 0, 256, 256);
  for (let k = 0; k < 700; k++) { const x = 16 + Math.random() * 224, y = 16 + Math.random() * 224; if (Math.hypot(x - 128, y - 128) > 118 && Math.random() < .8) continue; const s = Math.random(); g.fillStyle = `rgb(${40 + s * 54},${60 + s * 56},${28 + s * 22})`; g.save(); g.translate(x, y); g.rotate(Math.random() * 6.283); g.beginPath(); g.ellipse(0, 0, 5 + Math.random() * 4, 2.4 + Math.random() * 2, 0, 0, 6.283); g.fill(); g.restore(); }
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = MAXANISO; return t; });
function clump(n, r, h, size) {
  const gs = []; for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, d = Math.sqrt(Math.random()) * r, y = h * (.35 + Math.random() * .65), s = size * (.75 + Math.random() * .5); const g = new T.PlaneGeometry(s, s); g.rotateX(Math.random() * 6.28).rotateY(Math.random() * 6.28).translate(Math.cos(a) * d, y, Math.sin(a) * d); const nn = g.attributes.normal, p = g.attributes.position; for (let k = 0; k < p.count; k++) { tv.set(p.getX(k), p.getY(k) - h * .3, p.getZ(k)).normalize(); tv.y = tv.y * .6 + .4; tv.normalize(); nn.setXYZ(k, tv.x, tv.y, tv.z); } gs.push(g); }
  return X.mergeGeometries(gs);
}
function terrainize(sc) {
  if (sc.id === 'forest' && sc.group && !sc.land) { forestLand(sc); grime(sc); return; }
  if (!sc.group || sc.land || sc.id === 'lab' || sc.id === 'forest') return;
  const slabs = []; sc.group.traverse(o => { if (o.userData.slab) slabs.push(o); });
  const gs = slabs.filter(o => o.material === MAT.grass).sort((a, b) => b.userData.slab.w * b.userData.slab.d - a.userData.slab.w * a.userData.slab.d)[0];
  if (!gs) return;
  const S0 = gs.userData.slab, cs = mq.matches ? 4 : 2.5, nx = Math.round(S0.w / cs) + 1, nz = Math.round(S0.d / cs) + 1, dx = S0.w / (nx - 1), dz = S0.d / (nz - 1), x0 = S0.x - S0.w / 2, z0 = S0.z - S0.d / 2;
  /* 1. everything that stands on the ground keeps it level: rasterise footprints, then a chamfer distance transform */
  const D = new Float32Array(nx * nz).fill(1e9);
  const mark = (ax, az, bx, bz, g) => { const i0 = clamp(Math.floor((ax - g - x0) / dx), 0, nx - 1), i1 = clamp(Math.ceil((bx + g - x0) / dx), 0, nx - 1), j0 = clamp(Math.floor((az - g - z0) / dz), 0, nz - 1), j1 = clamp(Math.ceil((bz + g - z0) / dz), 0, nz - 1); if (bx + g < x0 || ax - g > x0 + S0.w || bz + g < z0 || az - g > z0 + S0.d) return; for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) D[j * nx + i] = 0; };
  sc.group.updateMatrixWorld(true);
  const bb = new T.Box3(), mt = new T.Matrix4(), drape = [];
  sc.group.traverse(o => {
    if (!o.isMesh || o === gs || o.userData.dr || o.userData.cls === 8) return;
    const sl = o.userData.slab; if (sl && sl.w * sl.d > 150000) { drape.push(o); return; }
    const m = o.material; if (m === MAT.pine || m === MAT.pineCard || m === MAT.hill || (m && m.alphaTest > 0 && m.map && !m.alphaMap)) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const add = M => { bb.copy(o.geometry.boundingBox).applyMatrix4(M); if (bb.min.y > 1.2 || bb.max.y < -1) return;
      if (sl || (bb.max.x - bb.min.x) * (bb.max.z - bb.min.z) < 6000) { mark(bb.min.x, bb.min.z, bb.max.x, bb.max.z, sl ? 1 : 2.2); return; }
      /* long merged things (fences, cable runs): mark each ground-touching triangle, not the whole rectangle they span */
      const pa = o.geometry.attributes.position, ix = o.geometry.index, n = ix ? ix.count : pa.count, A = new T.Vector3(), B = new T.Vector3(), C = new T.Vector3();
      for (let t = 0; t < n; t += 3) { const ia = ix ? ix.getX(t) : t, ib = ix ? ix.getX(t + 1) : t + 1, ic = ix ? ix.getX(t + 2) : t + 2; A.fromBufferAttribute(pa, ia).applyMatrix4(M); B.fromBufferAttribute(pa, ib).applyMatrix4(M); C.fromBufferAttribute(pa, ic).applyMatrix4(M); if (Math.min(A.y, B.y, C.y) > 1.2) continue; mark(Math.min(A.x, B.x, C.x), Math.min(A.z, B.z, C.z), Math.max(A.x, B.x, C.x), Math.max(A.z, B.z, C.z), 2.2); } };
    if (o.isInstancedMesh) for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, mt); mt.premultiply(o.matrixWorld); add(mt); } else add(o.matrixWorld);
  });
  const a = Math.min(dx, dz), b = Math.hypot(dx, dz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; let v = D[k]; if (i) v = Math.min(v, D[k - 1] + a); if (j) { v = Math.min(v, D[k - nx] + a); if (i) v = Math.min(v, D[k - nx - 1] + b); if (i < nx - 1) v = Math.min(v, D[k - nx + 1] + b); } D[k] = v; }
  for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const k = j * nx + i; let v = D[k]; if (i < nx - 1) v = Math.min(v, D[k + 1] + a); if (j < nz - 1) { v = Math.min(v, D[k + nx] + a); if (i < nx - 1) v = Math.min(v, D[k + nx + 1] + b); if (i) v = Math.min(v, D[k + nx - 1] + b); } D[k] = v; }
  /* 2. heights: level where built, a shallow drainage ditch, then rolling land and ridges further out */
  const amp = sc.landAmp ?? 1, seaFade = sc.id === 'port' ? z => sstep(24, -20, z) : () => 1;
  const Hg = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, x = x0 + i * dx, z = z0 + j * dz, d = Math.min(D[k], 400), far = sstep(6, 80, d), near = sstep(2, 9, d);
    const hills = 30 * ridT(x / 360 + 7, z / 360 - 3) + 10 * (fbmT(x / 130, z / 130) - .5) + 2.4 * (fbmT(x / 26, z / 26) - .5);
    const micro = .45 * (fbmT(x / 7, z / 7) - .5) + .18 * (fbmT(x / 2.2, z / 2.2) - .5);
    Hg[k] = (Math.max(0, hills - 5) * far * amp + micro * near - .5 * Math.exp(-((d - 6) ** 2) / 6) * near) * seaFade(z);
  }
  const Hs = (x, z) => { const fx = (x - x0) / dx, fz = (z - z0) / dz; if (fx < 0 || fz < 0 || fx > nx - 1 || fz > nz - 1) return 0; const i = Math.min(nx - 2, Math.floor(fx)), j = Math.min(nz - 2, Math.floor(fz)), u = fx - i, v = fz - j, k = j * nx + i; return lerp(lerp(Hg[k], Hg[k + 1], u), lerp(Hg[k + nx], Hg[k + nx + 1], u), v); };
  const Ds = (x, z) => { const i = clamp(Math.round((x - x0) / dx), 0, nx - 1), j = clamp(Math.round((z - z0) / dz), 0, nz - 1); return D[j * nx + i]; };
  /* 3. the mesh */
  const geo = new T.PlaneGeometry(S0.w, S0.d, nx - 1, nz - 1).rotateX(-Math.PI / 2), P = geo.attributes.position, edge = new Float32Array(P.count), uv = geo.attributes.uv;
  for (let k = 0; k < P.count; k++) { const i = k % nx, j = Math.floor(k / nx); P.setY(k, S0.y + Hg[j * nx + i]); edge[k] = clamp(D[j * nx + i] / 12, 0, 1); uv.setXY(k, uv.getX(k) * S0.w / 8, uv.getY(k) * S0.d / 8); }
  geo.setAttribute('aEdge', new T.BufferAttribute(edge, 1)); geo.computeVertexNormals();
  const land = put(geo, terrainMat(), S0.x, 0, S0.z, .09, { cast: false, parent: sc.group }); land.receiveShadow = true;
  /* LiDAR and radio trace against a 6 m version of the same surface: a fifth of the triangles, the same shape at their scale */
  { const cn = Math.round(S0.w / 6), cm = Math.round(S0.d / 6), lg = new T.PlaneGeometry(S0.w, S0.d, cn, cm).rotateX(-Math.PI / 2), lp = lg.attributes.position; for (let k = 0; k < lp.count; k++) lp.setY(k, S0.y + Hs(lp.getX(k) + S0.x, lp.getZ(k) + S0.z)); land.userData.lidarGeo = lg; }
  gs.parent.remove(gs);
  /* 4. big fields (crops) follow the land instead of floating over it */
  for (const o of drape) { const s = o.userData.slab, ng = new T.PlaneGeometry(s.w, s.d, Math.ceil(s.w / 6), Math.ceil(s.d / 6)).rotateX(-Math.PI / 2), pp = ng.attributes.position, uu = ng.attributes.uv; for (let k = 0; k < pp.count; k++) { pp.setY(k, Hs(pp.getX(k) + s.x, pp.getZ(k) + s.z) + .03); uu.setXY(k, uu.getX(k) * s.w / s.s, uu.getY(k) * s.d / s.s); } ng.computeVertexNormals(); o.geometry.dispose(); o.geometry = ng; }
  /* 5. trees that were planted on the old flat field now stand on the land */
  sc.group.traverse(o => { if (!o.isInstancedMesh || (o.material !== MAT.pine && o.material !== MAT.pineCard)) return; for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, mt); mt.decompose(tv, tq, ts); tv.y += Hs(tv.x, tv.z); mt.compose(tv, tq, ts); o.setMatrixAt(i, mt); } o.instanceMatrix.needsUpdate = true; o.boundingSphere = null; ts.set(1, 1, 1); });
  /* 6. ground cover, seeded per site so every visit looks the same */
  cover(sc, (x, z) => S0.y + Hs(x, z), Ds, (x, z) => x > x0 + 2 && x < x0 + S0.w - 2 && z > z0 + 2 && z < z0 + S0.d - 2, { woods: true });
  /* the robots, people and the drive model feel this ground */
  const prev = sc.ground; sc.ground = (x, z) => { const h = Hs(x, z); return h > .06 ? S0.y + h : prev ? prev(x, z) : 0; };
  sc.land = { Hs, Ds, S0, rough: (x, z) => Hs(x, z) > .06 ? 1 : .15 };
  wear(sc, slabs);
  grime(sc);
}
/* grass tufts, shrubs, stones and (optionally) woods on whatever land a site has; Y gives the surface, Ds the distance to built ground */
function cover(sc, Y, Ds, inside, o = {}) {
  const rr = mulberry(sc.id.length * 7919 + 101), cx = o.cx ?? sc.shadow[0], cz = o.cz ?? sc.shadow[1], small = mq.matches, mt = new T.Matrix4();
  const slopeAt = (x, z) => Math.hypot(Y(x + 1, z) - Y(x - 1, z), Y(x, z + 1) - Y(x, z - 1)) / 2, Hs = (x, z) => Y(x, z), S0 = { y: 0 };
  const scatter = (n, R, ok) => { const out = []; for (let t = 0; t < n * 12 && out.length < n; t++) { const ang = rr() * 6.283, r = Math.sqrt(rr()) * R, x = cx + Math.cos(ang) * r, z = cz + Math.sin(ang) * r; if (!inside(x, z)) continue; const d = Ds(x, z); if (ok(x, z, d)) out.push([x, z, d]); } return out; };
  const tuftG = X.mergeGeometries([0, 1.05, 2.1].map(r => new T.PlaneGeometry(.9, .62).translate(0, .29, 0).rotateY(r)));
  const tufts = scatter(small ? 3000 : 9000, 230, (x, z, d) => d > 1.4 && rr() < .25 + .75 * Math.exp(-d / 30) && slopeAt(x, z) < .5);
  const tm = gsway(new T.MeshStandardMaterial({ map: bladeTex(), alphaTest: .45, side: T.DoubleSide, roughness: 1 })); MAT.shrubTuft = tm;
  const tI = new T.InstancedMesh(tuftG, tm, tufts.length);
  tufts.forEach(([x, z], i) => { const s = .55 + rr() * .7; mt.compose(tv.set(x, S0.y + Hs(x, z) - .04, z), tq.setFromAxisAngle(UP, rr() * 6.28), ts.set(s, s * (.7 + rr() * .6), s)); tI.setMatrixAt(i, mt); const k = .82 + rr() * .3; tI.setColorAt(i, tc.setRGB(k, k * (.96 + rr() * .08), k * (.88 + rr() * .1))); });
  ts.set(1, 1, 1); tI.receiveShadow = true; tI.userData.t = .1; tI.userData.nolidar = true; tI.userData.alphaTex = bladeTex(); sc.group.add(tI);
  const shrubs = scatter(small ? 260 : 700, 320, (x, z, d) => d > 3 && fbmT(x / 40 + 5, z / 40) > .45 && slopeAt(x, z) < .6);
  const sm = gsway(new T.MeshStandardMaterial({ map: leafTex(), alphaTest: .45, side: T.DoubleSide, roughness: .9 }), .04); MAT.shrubLeaf = sm;
  const sI = new T.InstancedMesh(clump(16, .8, 1.1, 1.05), sm, shrubs.length);
  shrubs.forEach(([x, z], i) => { const s = .6 + rr() * 1.1; mt.compose(tv.set(x, S0.y + Hs(x, z) - .1, z), tq.setFromAxisAngle(UP, rr() * 6.28), ts.set(s, s * (.7 + rr() * .5), s)); sI.setMatrixAt(i, mt); const sp = rr(); sI.setColorAt(i, sp < .08 ? tc.setRGB(1.9, 1.7, .5) : sp < .2 ? tc.setRGB(1.25, 1, .75) : tc.setRGB(.8 + rr() * .3, .85 + rr() * .3, .7 + rr() * .3)); });
  ts.set(1, 1, 1); sI.castShadow = !small; sI.receiveShadow = true; sI.userData.t = .12; sI.userData.alphaTex = leafTex(); sc.group.add(sI);
  const rocks = scatter(small ? 120 : 300, 360, (x, z, d) => d > 4 && (slopeAt(x, z) > .22 || rr() < .08));
  const rg = (() => { const g = new T.DodecahedronGeometry(1, 1).toNonIndexed(), p = g.attributes.position; for (let k = 0; k < p.count; k++) { const j = .75 + vq(p.getX(k) * 2 + 9, p.getZ(k) * 2 + p.getY(k)) * .5; p.setXYZ(k, p.getX(k) * j, p.getY(k) * j * .65, p.getZ(k) * j); } g.computeVertexNormals(); return g; })();
  const rI = new T.InstancedMesh(rg, mat('rock', { color: 0x8a857c, roughness: .9, flatShading: true }), rocks.length);
  rocks.forEach(([x, z], i) => { const s = .3 + rr() * 1.8; mt.compose(tv.set(x, S0.y + Hs(x, z) - s * .25, z), tq.setFromEuler(tEu.set(rr() * .5 - .25, rr() * 6.28, rr() * .5 - .25)), ts.set(s, s, s)); rI.setMatrixAt(i, mt); rI.setColorAt(i, tc.setHSL(.09, .05, .34 + rr() * .2)); });
  ts.set(1, 1, 1); rI.castShadow = !small; rI.receiveShadow = true; rI.userData.t = .12; sc.group.add(rI);
  /* woods on the hills: clustered, never on the level ground the site needs */
  if (o.woods) { const woods = scatter(small ? 110 : 300, 470, (x, z, d) => d > 28 && fbmT(x / 95 + 3, z / 95 - 8) > .52 && slopeAt(x, z) < .55);
    const g0 = G; G = sc.group; makeTrees(woods.map(([x, z]) => ({ x, y: S0.y + Hs(x, z) - .2, z, ry: rr() * 6.28, s: .85 + rr() * .8 })), .08); G = g0; }
}
/* the forest already has its own landform: give it the same surface physics and ground cover */
function forestLand(sc) {
  let fl = null; sc.group.traverse(o => { if (o.isMesh && o.material === MAT.floor && !fl) fl = o; }); if (!fl) return;
  const p = fl.geometry.attributes.position, edge = new Float32Array(p.count);
  for (let k = 0; k < p.count; k++) { const x = p.getX(k), z = p.getZ(k); edge[k] = clamp((Math.abs(z - rz(x)) - 4) / 10, 0, 1); }
  fl.geometry.setAttribute('aEdge', new T.BufferAttribute(edge, 1)); fl.material = terrainMat(); fl.userData.t = .21;
  cover(sc, hF, (x, z) => Math.abs(z - rz(x)) - 4.5, (x, z) => Math.abs(x) < 245 && Math.abs(z) < 245, { cx: -10, cz: 0 });
  sc.land = { forest: true, rough: (x, z) => Math.abs(z - rz(x)) > 4.6 ? 1 : .35 };
}

/* ---------- 2. wear on paved ground: oil stains, cracks, patch repairs, tyre marks ---------- */
const decalTex = kind => tex('decal_' + kind, () => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.clearRect(0, 0, 256, 256);
  if (kind === 'stain') { for (let k = 0; k < 14; k++) { const x = 128 + (Math.random() - .5) * 90, y = 128 + (Math.random() - .5) * 90, r = 20 + Math.random() * 60, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(10,10,12,.32)'); gr.addColorStop(1, 'rgba(10,10,12,0)'); g.fillStyle = gr; g.fillRect(0, 0, 256, 256); } }
  if (kind === 'crack') { g.strokeStyle = 'rgba(8,8,8,.85)'; g.lineCap = 'round'; const br = (x, y, a, l, w, d) => { if (d > 5 || l < 6) return; let px = x, py = y; g.lineWidth = w; g.beginPath(); g.moveTo(px, py); for (let s = 0; s < 8; s++) { a += (Math.random() - .5) * .7; px += Math.cos(a) * l / 8; py += Math.sin(a) * l / 8; g.lineTo(px, py); } g.stroke(); if (Math.random() < .7) br(px, py, a + (Math.random() - .5) * 1.6, l * .6, w * .7, d + 1); if (Math.random() < .5) br(px, py, a - (Math.random() - .5) * 1.6, l * .5, w * .6, d + 1); }; br(20, 128 + (Math.random() - .5) * 40, (Math.random() - .5) * .4, 150, 3.2, 0); }
  if (kind === 'patch') { g.fillStyle = 'rgba(18,19,20,.55)'; g.beginPath(); g.moveTo(30 + Math.random() * 20, 40); g.lineTo(220, 30 + Math.random() * 20); g.lineTo(226 - Math.random() * 20, 220); g.lineTo(28, 216 - Math.random() * 20); g.closePath(); g.fill(); g.strokeStyle = 'rgba(6,6,6,.5)'; g.lineWidth = 3; g.stroke(); }
  if (kind === 'tyre') { for (const o of [-34, 34]) { const gr = g.createLinearGradient(0, 128 + o - 16, 0, 128 + o + 16); gr.addColorStop(0, 'rgba(12,12,12,0)'); gr.addColorStop(.5, 'rgba(12,12,12,.42)'); gr.addColorStop(1, 'rgba(12,12,12,0)'); g.fillStyle = gr; g.beginPath(); for (let x = 0; x <= 256; x += 8) g.lineTo(x, 128 + o - 16 + Math.sin(x / 40) * 6); for (let x = 256; x >= 0; x -= 8) g.lineTo(x, 128 + o + 16 + Math.sin(x / 40) * 6); g.fill(); } }
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = MAXANISO; return t; });
const DECALS = [];
function wear(sc, slabs) {
  const rr = mulberry(sc.id.length * 3571 + 7), paved = slabs.filter(o => o.parent && /^(asph|conc|gravel|quay)/.test(keyOf(o.material)) && o.userData.slab.w * o.userData.slab.d < 150000);
  const kinds = [['stain', 110, [.7, 2.6], [.7, 2.6]], ['crack', 170, [1.2, 4.5], [.6, 1.6]], ['patch', 420, [1, 3.2], [.8, 2.4]], ['tyre', 300, [3, 8], [1.2, 1.8]]], pl = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  kinds.forEach(([kind, per, sx, sz], ki) => {
    const list = []; for (const o of paved) { const s = o.userData.slab, n = Math.min(240, Math.round(s.w * s.d / per)); for (let i = 0; i < n; i++) list.push([s.x + (rr() - .5) * (s.w - 2), s.y + .006 + ki * .0015, s.z + (rr() - .5) * (s.d - 2), rr() * 6.28, lerp(sx[0], sx[1], rr()), lerp(sz[0], sz[1], rr())]); }
    if (!list.length) return;
    const m = new T.MeshStandardMaterial({ map: decalTex(kind), transparent: true, depthWrite: false, roughness: kind === 'stain' ? .35 : .9, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2 - ki, polygonOffsetUnits: -2 - ki });
    const im = new T.InstancedMesh(pl, m, list.length);
    list.forEach(([x, y, z, r, a, b], i) => { tmpM.compose(tv.set(x, y, z), tq.setFromAxisAngle(UP, r), ts.set(a, 1, b)); im.setMatrixAt(i, tmpM); }); ts.set(1, 1, 1);
    im.receiveShadow = true; im.userData.keep = true; im.userData.nolidar = true; im.userData.decal = true; im.renderOrder = 1; sc.group.add(im); DECALS.push(im);
  });
}
/* ---------- 3. grime: dirt splash at the foot of walls, rain streaks below roofs, blotches ---------- */
function grime(sc) {
  const seen = new Set();
  sc.group.traverse(o => {
    if (!o.isMesh || o.userData.decal) return; const m = o.material;
    if (!m || Array.isArray(m) || !m.isMeshStandardMaterial || seen.has(m) || m.transparent || m.emissiveMap || m.alphaTest > 0) return;
    if (m.onBeforeCompile !== T.Material.prototype.onBeforeCompile) return;
    const k = keyOf(m), c = clsOf(o); if (c === 1 || c === 4 || c === 7 || c === 6 || /^(grass|rock|mark)/.test(k)) return;
    seen.add(m);
    m.onBeforeCompile = sh => {
      sh.vertexShader = 'varying vec3 vGW; varying vec3 vGN;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
  { vec4 gw = vec4(transformed, 1.);
  #ifdef USE_INSTANCING
    gw = instanceMatrix * gw;
  #endif
    vGW = (modelMatrix * gw).xyz; vGN = normalize(mat3(modelMatrix) * objectNormal); }`);
      sh.fragmentShader = 'varying vec3 vGW; varying vec3 vGN;\nfloat gh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); } float gn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(gh(i), gh(i + vec2(1, 0)), f.x), mix(gh(i + vec2(0, 1)), gh(i + vec2(1, 1)), f.x), f.y); }\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  { float vert = 1. - abs(vGN.y), hor = vGW.x * .7 + vGW.z * .7;
    float base = (1. - smoothstep(0., .9 + gn(vec2(hor * .8, 3.)) * 1., vGW.y)) * vert;
    float streak = smoothstep(.62, .95, gn(vec2(hor * 2.6, vGW.y * .07))) * smoothstep(.4, 3., vGW.y) * vert;
    float blot = smoothstep(.55, .92, gn(vGW.xz * .4 + vGW.y * .25 + hor * .1));
    diffuseColor.rgb *= 1. - .34 * base - .15 * streak - .07 * blot; }`);
    };
    m.customProgramCacheKey = () => 'fsp-grime'; m.needsUpdate = true;
  });
}

/* ---------- 4. real-world light: HDR skies for reflections and fill, AgX grading for daylight ---------- */
const HDRS = {}, HMAP = { night: 'night', dusk: 'sunset', day: 'city' }, HK = { night: .55, dusk: .85, day: 1 }, AGXK = 1.55;
if (X.EXRLoader) {
  const ex = new X.EXRLoader(); ex.setDataType(T.HalfFloatType);
  ['night', 'sunset', 'city'].forEach(n => fetch('hdr/' + n + '.txt').then(r => r.ok ? r.text() : Promise.reject(r.status)).then(b64 => {
    const bin = atob(b64.trim()), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const d = ex.parse(u.buffer), tx = new T.DataTexture(d.data, d.width, d.height, d.format, d.type); tx.colorSpace = d.colorSpace || T.LinearSRGBColorSpace; tx.minFilter = tx.magFilter = T.LinearFilter; tx.generateMipmaps = false; tx.flipY = false; tx.mapping = T.EquirectangularReflectionMapping; tx.needsUpdate = true;
    HDRS[n] = pmrem.fromEquirectangular(tx).texture; tx.dispose();
  }).catch(() => {}));
}
/* auto-exposure on the robot camera: meter a 48x27 linear render four times a second, adapt with a lag */
const AE = { k: 1, target: 1, t: 0, rt: new T.WebGLRenderTarget(48, 27, { type: T.HalfFloatType }), buf: new Uint16Array(48 * 27 * 4), ref: 0 };
function aeStep(dt) {
  const on = active === pov && sensor === 'camera';
  if (!on) { AE.k = lerp(AE.k, 1, 1 - Math.exp(-dt * 3)); return; }
  if ((AE.t += dt) > .25) {
    AE.t = 0; const tm = renderer.toneMapping, au = renderer.shadowMap.autoUpdate; renderer.toneMapping = T.NoToneMapping; renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(AE.rt); renderer.render(scene, pov); renderer.readRenderTargetPixels(AE.rt, 0, 0, 48, 27, AE.buf); renderer.setRenderTarget(null); renderer.toneMapping = tm; renderer.shadowMap.autoUpdate = au;
    let s = 0, n = 0, hi = 0; for (let i = 0; i < AE.buf.length; i += 4) { const l = .2126 * T.DataUtils.fromHalfFloat(AE.buf[i]) + .7152 * T.DataUtils.fromHalfFloat(AE.buf[i + 1]) + .0722 * T.DataUtils.fromHalfFloat(AE.buf[i + 2]); s += Math.log(1e-4 + l); n++; if (l > 4) hi++; }
    const avg = Math.exp(s / n); if (!AE.ref) AE.ref = { night: .03, dusk: .12, day: .35 };
    AE.target = clamp((AE.ref[todName] || .2) / Math.max(avg, 1e-4), .35, 2.2) * (hi > n * .12 ? .8 : 1);
  }
  AE.k = lerp(AE.k, AE.target, 1 - Math.exp(-dt * (AE.target < AE.k ? 2.2 : .9)));   /* darkens faster than it opens up, like a real camera */
}
/* called around composer.render(): the grade and the fog depend on the hour and the filter */
const LOOK = { fd: 0, ex: 0 };
function lookBegin() {
  const cam = sensor === 'camera', agx = cam && todName !== 'night';
  renderer.toneMapping = agx ? T.AgXToneMapping : T.ACESFilmicToneMapping;
  LOOK.fd = scene.fog.density; LOOK.ex = renderer.toneMappingExposure;
  if (agx) renderer.toneMappingExposure = LOOK.ex * AGXK;
  if (cam && active === pov) renderer.toneMappingExposure *= AE.k;
  bloom.threshold = .9 / Math.min(1, cam && active === pov ? AE.k : 1);   /* bloom is measured before exposure: a darker exposure must glow less */
  if (cam || sensor === 'ir') scene.fog.density = LOOK.fd * (todName === 'day' ? .42 : todName === 'dusk' ? .7 : 1);
  if (finish.uniforms.uSat) finish.uniforms.uSat.value = agx ? (todName === 'dusk' ? 1.08 : 1.18) : 1;
  const h = HDRS[HMAP[todName]]; if (h && (cam || sensor === 'ir')) { if (scene.environment !== h) scene.environment = h; scene.environmentIntensity = todNow.env * HK[todName]; }
}
function lookEnd() { scene.fog.density = LOOK.fd; renderer.toneMappingExposure = LOOK.ex; }

/* ---------- 5. physics: wheel suspension and chassis bounce on uneven ground, gusts on the drones, people on the land ---------- */
const SUSP = new Map();
function landStep(dt) {
  if (!cur) return;
  aeStep(dt);
  const gf = cur.sc.ground, k = 1 - Math.exp(-dt * 12), on = cur.sc.land;
  TU.uWet.value = lerp(TU.uWet.value, weather === 'rain' ? 1 : 0, 1 - Math.exp(-dt * .5));
  thU.uDay.value = lerp(thU.uDay.value, todName === 'day' ? 1 : todName === 'dusk' ? .45 : 0, 1 - Math.exp(-dt * 2)); thU.uSun.value.copy(todNow.sun);
  for (const d of DECALS) d.visible = sensor === 'camera' || sensor === 'ir';
  for (const r of ROVERS) {
    if (!r.g.visible) continue;
    let s = SUSP.get(r); if (!s) { s = { base: r.wheels.map(w => w.position.y), off: [0, 0, 0, 0], bz: 0, bv: 0, applied: 0, hPrev: null }; SUSP.set(r, s); }
    r.g.position.y -= s.applied;
    let twist = 0, hm = 0, rough = 0;
    if (gf) {
      r.g.updateMatrixWorld(true); const h = r.wheels.map(w => { w.getWorldPosition(tv); return gf(tv.x, tv.z); });
      twist = (h[0] + h[3] - h[1] - h[2]) / 4; hm = (h[0] + h[1] + h[2] + h[3]) / 4;
      rough = on && on.rough ? on.rough(r.g.position.x, r.g.position.z) : .15;
    }
    [1, -1, -1, 1].forEach((sg, i) => { s.off[i] = lerp(s.off[i], clamp(twist * sg, -.06, .06), k); r.wheels[i].position.y = s.base[i] + s.off[i]; });
    /* a damped spring between wheels and body, driven by changes in ground height and by surface roughness at speed */
    const dh = s.hPrev == null ? 0 : hm - s.hPrev; s.hPrev = hm;
    const exc = dh * 40 + (Math.random() - .5) * rough * Math.min(r.spd, 4) * .9;
    s.bv += (-140 * s.bz - 14 * s.bv + exc) * dt; s.bz += s.bv * dt; s.bz = clamp(s.bz, -.035, .035);
    s.applied = s.bz; r.g.position.y += s.applied;
  }
  const gust = weather === 'rain' ? 1.8 : weather === 'fog' ? .5 : 1;
  for (const d of [D1, HOST]) {
    if (!d.g.visible || !(d.flying || d === HOST)) { if (d.gApplied) { d.g.position.sub(d.gApplied); d.gApplied = null; } continue; }
    const t = simT + (d === HOST ? 40 : 0), off = new T.Vector3(Math.sin(t * .9) * .7 + Math.sin(t * 2.3 + 1) * .3, Math.sin(t * 1.3 + 2) * .25, Math.cos(t * .7) * .6 + Math.sin(t * 1.9) * .25).multiplyScalar(.18 * gust);
    if (d.gApplied) d.g.position.sub(d.gApplied); d.g.position.add(off); d.gApplied = off;
    d.g.rotation.z += (Math.sin(t * 2.1) * .02 + Math.sin(t * 5.3) * .008) * gust * k; d.g.rotation.x += Math.cos(t * 1.7) * .02 * gust * k;
  }
  if (gf && on) for (const a of actors.children) if (a.visible && a.userData.person) { const g = gf(a.position.x, a.position.z); if (Math.abs(a.position.y - g) < 4) a.position.y = g; }
}
