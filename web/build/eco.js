(() => {
const $ = s => document.querySelector(s) || document.createElement('div'), esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tip = $('#tip'); document.addEventListener('mousemove', e => { const t = e.target.closest('[data-tip]'); if (!t) { tip.style.opacity = 0; return; } tip.innerHTML = t.dataset.tip; tip.style.opacity = 1; const x = Math.min(e.clientX + 14, innerWidth - 300); tip.style.left = x + 'px'; tip.style.top = (e.clientY + 16) + 'px'; });

/* ---------- 01 the stack: m = maturity of 5 cells, f full, h half */
const L = [
  { n: 'Missions and outcomes', s: 'safety, prevention, protection', m: 'ffh..', what: 'What the site owner actually buys: fewer incidents, earlier warnings, faster and calmer responses, and an audit trail. Missions are written as measurable goals, such as every fence segment seen at least every 20 minutes, or a person near a hazard flagged within 10 seconds.',
    today: ['Patrol rounds and threat scenarios T1 to T7 in the <a href="/sim/">simulator</a>', 'Mission goals written as testable suites on the <a href="/hub/#/bench/fsp/threat-suite-v0">gym</a>'], plug: ['Operators: mission templates and site rules', 'Insurers and auditors: what evidence counts'], next: ['Mission editor that compiles into scenario suites', 'Outcome reports per week and per site'] },
  { n: 'Fleet strategy and coordination', s: 'who goes where, who helps whom', m: 'fh...', what: 'Turning a mission into routes, schedules and hand-offs across robots of different kinds: a drone verifies, a quadruped climbs, a fixed mast watches the gate. Coverage, freshness and battery are planned together, and the plan adapts when something happens.',
    today: ['Patrol network and segment freshness in the scenario layer', 'Multi-robot scenes with UGV, quadruped and UAV in the <a href="/sim/">simulator</a>'], plug: ['Planning and task-allocation teams', 'Multi-agent RL researchers'], next: ['Heterogeneous patrol policies trained in simulation', 'Hand-off protocol between robot classes'] },
  { n: 'Communication', s: 'mesh, cellular, long range, fallbacks', m: 'h....', what: 'Robots talk to each other and to the operator through whatever works on that site: private 5G or LTE, Wi-Fi mesh, long-range low-rate links, and store-and-forward when nothing works. Messages are small, typed and prioritised: an alert beats a map update.',
    today: ['Radio coverage and link quality simulated per site', 'Compact sighting events designed for low bandwidth'], plug: ['Radio and mesh vendors', 'Edge networking teams'], next: ['Link-aware patrol planning', 'Priority queues and degraded-mode tests'] },
  { n: 'Autonomy and decision', s: 'navigate, judge, escalate', m: 'fh...', what: 'Each robot drives itself safely, decides what is worth reporting and when to ask a person. Decisions follow explicit rules first (keep-outs, speed limits, privacy zones), then learned judgement inside those rules.',
    today: ['Rule layer: keep-outs, speed limits and privacy masks in scenarios', 'Escalation paths in the threat suite'], plug: ['Navigation stacks (ROS 2, Nav2 and others)', 'Behaviour and policy teams'], next: ['Learned escalation scored against operator labels', 'Explanations attached to every escalation'] },
  { n: 'Robot brain', s: 'edge compute and models', m: 'ffh..', what: 'The computer on the robot and the models it runs: a fast detector for every frame, an anomaly model for what changed, a compact vision-language model to describe and reason, and over time action models that close the loop. Each brain fits its body\'s power and heat budget.',
    today: ['RF-DETR detector trained on the DGX in one command', 'Scores per class, light, weather and distance in the <a href="/hub/#/">Gym</a>', '<a href="/hub/#/watch">Watch</a> what the model sees'], plug: ['Model builders: detectors, VLMs, VLAs', 'Edge silicon and quantisation teams'], next: ['Export to the robot computer with measured latency and watts', 'Change detection and a reporting VLM'] },
  { n: 'Perception and fusion', s: 'see, hear, range, agree', m: 'fh...', what: 'Camera, thermal, radar, LiDAR and audio turned into one consistent picture: synchronised clocks, one map frame, calibrated sensors, normalised units and an uncertainty on every detection. Fusion is where false alarms die.',
    today: ['RGB, depth, thermal, LiDAR and radio simulated with exact labels', 'One event schema for every sighting'], plug: ['Sensor makers: drivers into the common schema', 'Fusion and tracking teams'], next: ['Radar and audio channels in training data', 'Cross-robot track fusion'] },
  { n: 'Body: mechanics and power', s: 'mobility, endurance, assembly', m: 'h....', what: 'Wheels, legs, rotors or a mast; batteries, docks and thermal design; how sensors are mounted and protected. The body sets what the brain can carry and how long it can work.',
    today: ['Robot cards with mass, speed, sensor mounts and provenance', 'Mount positions used by the simulator cameras'], plug: ['Robot makers: a card per platform', 'Dock, battery and payload makers'], next: ['Measured endurance and power curves on cards', 'Payload kits with known calibration'] },
  { n: 'Worlds: simulation and twins', s: 'rehearse before the real thing', m: 'ffh..', what: 'Sites rebuilt as digital twins, from public geometry to surveyed detail, with weather, light, people, vehicles and planted changes. Every scenario is seeded, so a failure can be replayed exactly. Confidential twins stay on the owner\'s machines.',
    today: ['Five patrol sites in the browser <a href="/sim/">simulator</a>', 'Headless batch mode that renders labelled data at scale', 'Twin cards with provenance on the <a href="/hub/#/explore">gym</a>'], plug: ['Simulation and world-model teams', 'Site owners: private twins that never leave'], next: ['World-model upscaling for photoreal frames', 'Scenario layers on top of private twins'] },
  { n: 'Data, training and evidence', s: 'learn, test, prove', m: 'fff..', what: 'Datasets with known origin, training runs that report live, and benchmark suites whose verdicts carry confidence intervals. The gym keeps cards and numbers; the data and the weights stay where they were made.',
    today: ['Synthetic patrol datasets with exact labels', 'Live runs, machine load and leaderboards in the <a href="/hub/#/">Gym</a>', 'Provenance levels on every card value'], plug: ['Dataset owners, labelling teams', 'Anyone with a GPU and a suite to run'], next: ['Real-data fine-tunes and A/B comparisons', 'Shared benchmark suites for outside teams'] },
].map((x, i, a) => ({ ...x, i: a.length - i }));
let cur = 4;
const mat = m => `<span class="mat">${[...m].map(c => `<span class="${c === 'f' ? 'f' : c === 'h' ? 'h' : ''}"></span>`).join('')}</span>`;
function drawStack() {
  $('#layers').innerHTML = L.map((l, k) => `<button class="ly${k === cur ? ' on' : ''}" data-k="${k}"><i>L${l.i}</i><span><b>${esc(l.n)}</b><small>${esc(l.s)}</small></span>${mat(l.m)}</button>`).join('');
  const l = L[cur];
  $('#ldetail').innerHTML = `<span class="k">Layer ${l.i} of 9</span><h3>${esc(l.n)}</h3><p>${l.what}</p><div class="cols3"><div><h5>Working today</h5><ul>${l.today.map(x => `<li>${x}</li>`).join('')}</ul></div><div><h5>Who plugs in</h5><ul>${l.plug.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div><div><h5>Next</h5><ul>${l.next.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div></div>`;
  document.querySelectorAll('.ly').forEach(b => b.onclick = () => { cur = +b.dataset.k; drawStack(); });
}
drawStack();

/* ---------- 02 robot brains */
const CAP = [['vision', 'Daylight camera detection'], ['night', 'Thermal and low light'], ['radar', 'Radar: range and motion through rain and fog'], ['audio', 'Microphones: glass, shouts, machinery'], ['reach', 'Where it can go: stairs, roofs, rough ground'], ['endurance', 'Hours of work per charge'], ['compute', 'On-board compute for models'], ['autonomy', 'How much it decides alone'], ['relay', 'Can carry messages for others'], ['intervene', 'Can act: deter, guide, manipulate']];
const R = [
  { id: 'rover', n: 'Small ground rover', c: '#c77d00', v: [3, 2, 1, 2, 2, 4, 2, 3, 2, 1], why: { vision: 'low camera sees under vehicles and along fences', reach: 'paved and gravel ground, no stairs', endurance: 'small body, efficient wheels, docks to charge' },
    roles: ['scout', 'persistent patrol', 'close look'], comp: 'Small edge module, 10 to 25 W', sense: ['RGB-D camera', 'IMU', 'wheel odometry', 'optional thermal'], models: ['fast detector', 'change detector', 'path follower'], comms: 'Wi-Fi mesh or LTE; store and forward', fuse: 'Detections in the site map frame, with distance from depth', help: 'Covers ground routes on a schedule; checks fence lines, gates and parked vehicles up close' },
  { id: 'quad', n: 'Quadruped', c: '#2f7fd1', v: [4, 3, 2, 3, 5, 2, 4, 3, 2, 2], why: { reach: 'stairs, curbs, rubble, plant rooms', audio: 'listens to machinery for faults', endurance: 'legs cost energy' },
    roles: ['inspector', 'verifier', 'indoor patrol'], comp: 'Mid edge module, 25 to 60 W', sense: ['stereo and RGB cameras', 'LiDAR', 'thermal', 'microphones'], models: ['detector', 'thermal anomaly', 'audio events', 'compact VLM'], comms: 'Mesh plus cellular', fuse: 'LiDAR map plus camera and thermal fused per track', help: 'Goes where wheels cannot: stairs, plant rooms, hazardous areas; listens for faults' },
  { id: 'uav', n: 'Aerial drone', c: '#7a5cc7', v: [4, 4, 1, 0, 5, 1, 2, 3, 4, 1], why: { reach: 'anywhere in seconds, from above', endurance: '20 to 40 minutes per flight', relay: 'altitude gives line of sight for radio' },
    roles: ['first look', 'overwatch', 'radio relay'], comp: 'Light edge module, under 15 W', sense: ['zoom RGB', 'thermal', 'GNSS', 'altimeter'], models: ['small-object detector', 'person tracker'], comms: 'Long-range link; relays for ground robots', fuse: 'Geo-registered boxes projected onto the site map', help: 'Verifies an alarm from above within a minute, follows movement, relays radio for robots in dead zones' },
  { id: 'human', n: 'Humanoid', c: '#1f8f4e', v: [4, 3, 1, 3, 3, 2, 5, 2, 1, 5], why: { intervene: 'opens doors, carries, guides people', compute: 'largest brain: full vision-language-action models', autonomy: 'acts near people, so a human approves more' },
    roles: ['responder', 'guide', 'manipulator'], comp: 'Large edge module, 60 to 130 W', sense: ['head cameras', 'depth', 'force and touch', 'microphones'], models: ['vision-language-action', 'whole-body control', 'speech'], comms: 'Wi-Fi or 5G; operator teleoperation fallback', fuse: 'Scene understanding plus touch for manipulation', help: 'Handles what needs hands: closing a valve, checking a door, guiding visitors to an exit' },
  { id: 'mast', n: 'Fixed sentinel', c: '#5d6562', v: [4, 4, 4, 3, 0, 5, 3, 4, 3, 1], why: { radar: 'radar and PTZ on a mast watch an area all the time', reach: 'does not move', endurance: 'mains or solar powered' },
    roles: ['always on', 'tripwire', 'relay node'], comp: 'Edge box, 15 to 40 W', sense: ['PTZ camera', 'thermal', 'radar', 'microphone'], models: ['detector', 'radar tracker', 'audio events'], comms: 'Wired backhaul; mesh anchor', fuse: 'Radar tracks cued to the camera for confirmation', help: 'Watches gates and perimeters without pause, cues mobile robots to where it saw movement' },
  { id: 'c2', n: 'Command post', c: '#15191a', v: [0, 0, 0, 0, 0, 5, 5, 2, 5, 3], why: { compute: 'site server or cloud: largest models, fleet planning', autonomy: 'the person on the loop sits here', intervene: 'acts through people and building systems' },
    roles: ['coordinator', 'human on the loop', 'memory'], comp: 'Site server or GPU node', sense: ['everything the fleet reports'], models: ['fleet planner', 'reporting VLM', 'retrieval over past events'], comms: 'Hub of all links', fuse: 'Tracks from all robots merged into one site picture', help: 'Plans and re-plans the fleet, shows evidence to the operator, writes the incident record' },
];
let rb = 0;
function drawMatrix() {
  const lw = 92, cw = 64, rh = 30, top = 112, W = lw + R.length * cw + 80, H = top + CAP.length * rh + 10;
  let g = '';
  R.forEach((r, j) => { const x = lw + j * cw; g += `<g class="col${j === rb ? ' on' : ''}" data-j="${j}"><rect class="bg" x="${x}" y="0" width="${cw}" height="${H}" rx="10" fill="transparent"/><text x="${x + cw / 2}" y="${top - 14}" transform="rotate(-38 ${x + cw / 2} ${top - 14})" style="fill:var(--ink);font-family:var(--f);font-size:12.5px">${esc(r.n)}</text><circle cx="${x + cw / 2}" cy="${top - 4}" r="3" fill="${r.c}"/>`;
    CAP.forEach(([k, lab], i) => { const v = r.v[i], y = top + i * rh + rh / 2, why = r.why[k] ? ' · ' + r.why[k] : ''; g += `<circle cx="${x + cw / 2}" cy="${y}" r="${v ? 2 + v * 2.2 : 2}" fill="${v ? r.c : 'none'}" stroke="${v ? 'none' : 'var(--line2)'}" opacity="${v ? .25 + v * .15 : 1}" data-tip="${esc(r.n)}: ${esc(lab.toLowerCase())} ${v}/5${esc(why)}"/>`; });
    g += '</g>'; });
  CAP.forEach(([k, lab], i) => { const y = top + i * rh + rh / 2; g += `<line x1="${lw - 6}" x2="${W}" y1="${y + rh / 2}" y2="${y + rh / 2}" stroke="var(--line)"/><text x="${lw - 14}" y="${y + 4}" text-anchor="end" data-tip="${esc(lab)}">${esc(k)}</text>`; });
  $('#matrix').innerHTML = `<svg viewBox="0 0 ${W} ${H}" style="min-width:480px;width:100%">${g}</svg>`;
  document.querySelectorAll('#matrix .col').forEach(c => c.onclick = () => { rb = +c.dataset.j; drawMatrix(); drawBrain(); });
}
function drawBrain() {
  const r = R[rb];
  $('#bcard').innerHTML = `<span class="k" style="color:${r.c}">Brain profile</span><h3>${esc(r.n)}</h3><div class="role">${r.roles.map(x => `<span>${esc(x)}</span>`).join('')}</div>
  <dl class="kv"><dt>compute</dt><dd>${esc(r.comp)}</dd><dt>senses</dt><dd>${r.sense.map(x => `<span class="chip">${esc(x)}</span>`).join('')}</dd><dt>models</dt><dd>${r.models.map(x => `<span class="chip">${esc(x)}</span>`).join('')}</dd><dt>fusion</dt><dd>${esc(r.fuse)}</dd><dt>channels</dt><dd>${esc(r.comms)}</dd><dt>helps by</dt><dd>${esc(r.help)}</dd></dl>`;
}
drawMatrix(); drawBrain();


/* ---------- 02b brain builder: indicative component library */
const BODY = { rover: ['Small ground rover', 300, 35, 6, 30], quad: ['Quadruped', 500, 180, 8, 60], uav: ['Aerial drone', 250, 380, 1.5, 15], humanoid: ['Humanoid', 900, 350, 5, 130], mast: ['Fixed sentinel', 0, 0, 25, 60] };   // name, battery Wh (0 = mains), motion W, payload kg, compute W allowed
const SENS = { rgb: ['RGB camera', 2, .1, 0, { day: 3, range: 2 }], rgbd: ['RGB-D camera', 4, .2, 5, { day: 3, d3: 2, range: 1 }], thermal: ['Thermal camera', 1.5, .1, 3, { night: 4, smoke: 3 }], radar: ['mmWave radar', 4, .3, 4, { weather: 4, range: 3, motion: 3 }], lidar: ['LiDAR', 9, .3, 8, { d3: 4, night: 2, range: 2 }], mic: ['Microphone array', 1, .05, 2, { audio: 4 }], ptz: ['Zoom PTZ', 12, 1.5, 4, { range: 4, day: 2 }], gnss: ['GNSS and IMU', 1, .05, 0, { nav: 3 }] };   // name, W, kg, load units, capabilities
const COMP = { micro: ['Micro NPU', 26, 3, 'about 26 TOPS'], small: ['Small edge module', 67, 15, 'up to 67 TOPS'], mid: ['Mid edge module', 157, 25, 'up to 157 TOPS'], large: ['Large edge module', 275, 45, 'up to 275 TOPS'], xl: ['Robot superchip', 2000, 100, '2,000+ TFLOPS (FP4)'] };   // name, capacity units, typical W, label
const MOD = { det: ['Fast detector', 12, 'micro', { see: 2 }], track: ['Tracker and filters', 3, 'micro', { see: 1 }], change: ['Change detection', 10, 'small', { change: 3 }], thermalm: ['Thermal anomaly', 8, 'small', { heat: 3 }], radart: ['Radar tracking', 5, 'micro', { motion: 2 }], audio: ['Audio events', 4, 'micro', { audio: 2 }], slam: ['Mapping (SLAM)', 20, 'small', { map: 3 }], vlm: ['Compact VLM', 90, 'mid', { reason: 3 }], vla: ['Action model (VLA)', 600, 'xl', { act: 4 }] };   // name, load units, minimum tier, skills
const LINK = { mesh: ['Wi-Fi mesh', 6, 20000, '20 Mbit/s'], cell: ['Private 5G or LTE', 5, 50000, '50 Mbit/s'], lora: ['LoRa', .5, 5, '5 kbit/s'], sat: ['Satellite', 30, 5000, '5 Mbit/s'], wire: ['Wired', 2, 100000, '100 Mbit/s'] };   // name, W, kbit/s, label
const TIER = ['micro', 'small', 'mid', 'large', 'xl'];
const PRE = { 'Patrol rover': { body: 'rover', s: ['rgbd', 'thermal', 'gnss', 'mic'], c: 'small', m: ['det', 'track', 'change', 'thermalm'], l: ['mesh', 'cell'], video: false },
  'Inspection quadruped': { body: 'quad', s: ['rgbd', 'thermal', 'lidar', 'mic', 'gnss'], c: 'large', m: ['det', 'track', 'thermalm', 'audio', 'slam', 'vlm'], l: ['mesh'], video: false },
  'Overwatch drone': { body: 'uav', s: ['rgb', 'thermal', 'gnss'], c: 'small', m: ['det', 'track'], l: ['cell'], video: true },
  'Sentinel mast': { body: 'mast', s: ['ptz', 'thermal', 'radar', 'mic'], c: 'mid', m: ['det', 'track', 'radart', 'audio', 'change'], l: ['wire', 'mesh'], video: true },
  'Responder humanoid': { body: 'humanoid', s: ['rgbd', 'mic', 'gnss'], c: 'xl', m: ['det', 'track', 'slam', 'vlm', 'vla'], l: ['mesh', 'cell'], video: false } };
let B = JSON.parse(JSON.stringify(PRE['Patrol rover']));
const tog = (arr, k) => arr.includes(k) ? arr.filter(x => x !== k) : [...arr, k];
function bbPick() {
  const o = (on, k, label, sm, grp) => `<button class="opt${on ? ' on' : ''}" data-g="${grp}" data-k="${k}" aria-pressed="${on}">${esc(label)}${sm ? ` <small>${esc(sm)}</small>` : ''}</button>`;
  $('#bbpick').innerHTML = `<div class="presets">${Object.keys(PRE).map(k => `<button data-p="${esc(k)}">${esc(k)}</button>`).join('')}</div>
    <h5>Body</h5><div class="opts">${Object.entries(BODY).map(([k, b]) => o(B.body === k, k, b[0], b[1] ? b[1] + ' Wh' : 'mains', 'body')).join('')}</div>
    <h5>Senses</h5><div class="opts">${Object.entries(SENS).map(([k, x]) => o(B.s.includes(k), k, x[0], x[1] + ' W', 's')).join('')}</div>
    <h5>Computer</h5><div class="opts">${Object.entries(COMP).map(([k, x]) => o(B.c === k, k, x[0], x[3], 'c')).join('')}</div>
    <h5>Models</h5><div class="opts">${Object.entries(MOD).map(([k, x]) => o(B.m.includes(k), k, x[0], '', 'm')).join('')}</div>
    <h5>Radio links</h5><div class="opts">${Object.entries(LINK).map(([k, x]) => o(B.l.includes(k), k, x[0], x[3], 'l')).join('')}</div>
    <h5>Send to the operator</h5><div class="opts">${o(!B.video, 'ev', 'Events and snapshots', '~2 kbit/s', 'v')}${o(B.video, 'vid', 'Live video', '~2,500 kbit/s', 'v')}</div>`;
  document.querySelectorAll('#bbpick .opt').forEach(b => b.onclick = () => { const g = b.dataset.g, k = b.dataset.k;
    if (g === 'body') B.body = k; else if (g === 'c') B.c = k; else if (g === 'v') B.video = k === 'vid'; else B[g] = tog(B[g], k); bbPick(); bbOut(); });
  document.querySelectorAll('#bbpick [data-p]').forEach(b => b.onclick = () => { B = JSON.parse(JSON.stringify(PRE[b.dataset.p])); bbPick(); bbOut(); });
}
function bbOut() {
  const body = BODY[B.body], comp = COMP[B.c], ti = TIER.indexOf(B.c);
  const sensW = B.s.reduce((a, k) => a + SENS[k][1], 0), sensKg = B.s.reduce((a, k) => a + SENS[k][2], 0), linkW = B.l.reduce((a, k) => a + LINK[k][1], 0);
  const load = B.s.reduce((a, k) => a + SENS[k][3], 0) + B.m.filter(k => TIER.indexOf(MOD[k][2]) <= ti).reduce((a, k) => a + MOD[k][1], 0), util = load / comp[1];
  const compW = comp[2] * Math.min(1, .45 + .55 * Math.min(util, 1)), motion = body[2] * (B.body === 'mast' ? 0 : .7), total = motion + sensW + compW + linkW;
  const hours = body[1] ? body[1] / total : Infinity, kg = sensKg + (ti >= 3 ? 1.2 : .4), up = B.video ? 2500 : 2, cap = Math.max(0, ...B.l.map(k => LINK[k][2]));
  const caps = {}; B.s.forEach(k => Object.entries(SENS[k][4]).forEach(([c, v]) => caps[c] = Math.max(caps[c] || 0, v)));
  const sk = {}; B.m.forEach(k => { if (TIER.indexOf(MOD[k][2]) <= ti) Object.entries(MOD[k][3]).forEach(([c, v]) => sk[c] = Math.max(sk[c] || 0, v)); });
  const mobile = { rover: 3, quad: 4, uav: 5, humanoid: 3, mast: 0 }[B.body], c = x => Math.min(5, x || 0);
  const score = f => Math.round(Math.max(0, Math.min(100, f * 20)));
  const cov = [['Safety', score((c(caps.day) + c(caps.night) + c(sk.see) + c(sk.act) * .8 + c(caps.audio) * .5 + c(sk.reason) * .5) / 3.4)],
    ['Prevention', score((c(sk.change) + c(sk.heat) + c(caps.night) * .6 + c(caps.audio) * .6 + mobile * .6 + c(sk.reason) * .4) / 3.2)],
    ['Protection', score((c(caps.day) + c(caps.night) + c(caps.range) * .8 + c(caps.weather) * .6 + c(sk.see) + c(sk.motion) * .6) / 4)],
    ['Defense', score((c(caps.range) + c(caps.weather) + c(caps.night) + c(sk.motion) + (B.l.includes('mesh') || B.l.includes('sat') ? 3 : 1) * .6) / 4)],
    ['Exploration', score((c(caps.d3) + c(sk.map) + mobile + c(caps.nav) * .5 + c(sk.reason) * .5) / 3.2)]];
  const warn = [];
  B.m.forEach(k => { if (TIER.indexOf(MOD[k][2]) > ti) warn.push(`${MOD[k][0]} needs at least a ${COMP[MOD[k][2]][0].toLowerCase()}; it will not run here.`); });
  if (util > 1) warn.push(`The computer is over capacity (${Math.round(util * 100)} %): drop a model, lower frame rates or move up a tier.`);
  else if (util > .8) warn.push('Little headroom left on the computer: real models rarely reach peak ratings.');
  if (compW > body[4]) warn.push(`This computer draws more than the body can comfortably power and cool (about ${body[4]} W).`);
  if (kg > body[3]) warn.push(`Payload ${kg.toFixed(1)} kg is over the body's ${body[3]} kg limit.`);
  if (!B.l.length) warn.push('No radio link: the robot can only report when it returns.');
  else if (up > cap) warn.push(`The links carry ${cap >= 1000 ? cap / 1000 + ' Mbit/s' : cap + ' kbit/s'}: not enough for live video; send events and snapshots instead.`);
  if (!caps.night) warn.push('No night sense: at night it is nearly blind.');
  if (!B.m.includes('det')) warn.push('No detector: nothing turns pixels into sightings.');
  if (B.body === 'uav' && hours < .7) warn.push('Under 40 minutes of flight: plan docks or swaps.');
  if (!warn.length) warn.push('No conflicts found. Measure it on the real robot next.');
  const seg = [['motion', motion, '#9aa09d'], ['senses', sensW, '#2f7fd1'], ['computer', compW, '#ffb000'], ['radio', linkW, '#7a5cc7']];
  const bar = (v, max, col) => `<div class="meter2"><i style="width:${Math.min(100, v / max * 100)}%;background:${col}"></i></div>`;
  const ring = (v, lab) => { const r = 30, C2 = 2 * Math.PI * r, col = v >= 70 ? 'var(--ok)' : v >= 40 ? 'var(--amb2)' : '#d9534a'; return `<div><svg viewBox="0 0 80 80" role="img" aria-label="${lab} ${v} of 100"><circle cx="40" cy="40" r="${r}" fill="none" stroke="var(--p2)" stroke-width="7"/><circle cx="40" cy="40" r="${r}" fill="none" stroke="${col}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${C2 * v / 100} ${C2}" transform="rotate(-90 40 40)"/><text x="40" y="45" text-anchor="middle" style="font:500 16px var(--f);fill:var(--ink)">${v}</text></svg><span>${lab}</span></div>`; };
  $('#bbout').innerHTML = `<span class="k">Budget · ${esc(body[0])}</span>
    <div class="row"><b>Power</b><div class="meter2">${seg.map(([n, v, col]) => `<i style="width:${v / Math.max(total, 1) * 100}%;background:${col}" data-tip="${n}: ${v.toFixed(1)} W"></i>`).join('')}</div><span class="v">${total.toFixed(0)} W</span></div>
    <div class="row"><b>Endurance</b>${body[1] ? bar(Math.min(hours, 8), 8, 'var(--ok)') : '<span class="mut" style="font-size:13px">mains or solar power</span>'}<span class="v">${body[1] ? (hours >= 1 ? hours.toFixed(1) + ' h' : Math.round(hours * 60) + ' min') : '∞'}</span></div>
    <div class="row"><b>Computer</b><div class="meter2"><i style="width:${Math.min(100, util * 100)}%;background:${util > 1 ? '#d9534a' : util > .8 ? 'var(--amb2)' : 'var(--ink)'}"></i></div><span class="v">${Math.round(util * 100)} %</span></div>
    <div class="row"><b>Uplink</b>${bar(Math.min(up, cap || 1), cap || 1, up > cap ? '#d9534a' : 'var(--blu)')}<span class="v">${up >= 1000 ? (up / 1000).toFixed(1) + ' Mb/s' : up + ' kb/s'}</span></div>
    <div class="row"><b>Payload</b>${bar(Math.min(kg, body[3]), body[3], kg > body[3] ? '#d9534a' : 'var(--vio)')}<span class="v">${kg.toFixed(1)} kg</span></div>
    <div class="legend" style="margin-top:10px">${seg.map(([n, , col]) => `<span><i style="background:${col}"></i>${n}</span>`).join('')}</div>
    <h5 class="k" style="margin:22px 0 0">What it can serve</h5><div class="cov">${cov.map(([l, v]) => ring(v, l)).join('')}</div>
    <ul class="warn">${warn.map(w => `<li style="--c:${/No conflicts/.test(w) ? 'var(--ok)' : /over|not run|nearly blind|No detector|No radio/.test(w) ? '#d9534a' : 'var(--amb2)'}">${esc(w)}</li>`).join('')}</ul>`;
}
bbPick(); bbOut();

/* ---------- 03 working together: swimlanes */
const steps = [['Detect', 'something changes'], ['Verify', 'a second look'], ['Decide', 'person on the loop'], ['Act', 'respond in proportion'], ['Learn', 'event becomes data']];
const lanes = [['Fixed sentinel', '#5d6562', [0, 1]], ['Small ground rover', '#c77d00', [0, 1, 4]], ['Aerial drone', '#7a5cc7', [1, 3]], ['Quadruped', '#2f7fd1', [1, 3]], ['Humanoid', '#1f8f4e', [3]], ['Command post', '#15191a', [2, 3, 4]]];
const acts = { '0-0': 'radar track at the fence', '0-1': 'PTZ zooms on the track', '1-0': 'sees a cut in the fence', '1-1': 'closes in, takes depth', '1-4': 'frames saved, labelled', '2-1': 'overflies in under a minute', '2-3': 'follows, lights, speaks', '3-1': 'checks behind the fence', '3-3': 'holds position at the gap', '4-3': 'guides staff to safety', '5-2': 'operator sees fused evidence', '5-3': 'calls security, logs incident', '5-4': 'joins the next training run' };
(() => { const lw = 170, cw = 190, rh = 46, top = 54, W = lw + steps.length * cw, H = top + lanes.length * rh + 8; let g = '';
  steps.forEach(([a, b], j) => { const x = lw + j * cw; g += `<text x="${x + 10}" y="20" style="font:500 14px var(--f);fill:var(--ink)">${j + 1} · ${a}</text><text x="${x + 10}" y="38" style="font:400 12px var(--f);fill:var(--dim)">${b}</text>`; if (j) g += `<line x1="${x}" x2="${x}" y1="${top - 6}" y2="${H}" stroke="var(--line)"/>`; });
  lanes.forEach(([n, c, on], i) => { const y = top + i * rh; g += `<line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="var(--line)"/><circle cx="8" cy="${y + rh / 2}" r="4" fill="${c}"/><text x="20" y="${y + rh / 2 + 4}" style="font:400 13px var(--f);fill:var(--ink)">${n}</text>`;
    on.forEach(j => { const t = acts[i + '-' + j]; g += `<rect x="${lw + j * cw + 8}" y="${y + 8}" width="${cw - 16}" height="${rh - 16}" rx="8" fill="${c}" opacity=".12"/><text x="${lw + j * cw + 18}" y="${y + rh / 2 + 4}" style="font:400 12px var(--f);fill:var(--ink)">${esc(t)}</text>`; }); });
  g += `<path d="M ${lw + 20} ${H - 2} H ${W - 20}" stroke="var(--amb)" stroke-width="1.5" marker-end="url(#ar)" fill="none" opacity=".6"/>`;
  $('#lanes').innerHTML = `<svg viewBox="0 0 ${W} ${H + 6}" style="min-width:900px;width:100%"><defs><marker id="ar" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="var(--amb)"/></marker></defs>${g}</svg>`; })();
$('#tri').innerHTML = [['Safety', 'Protect the people who work there.', 'var(--ok)', ['person down or in distress', 'someone too close to a hazard', 'missing protective equipment', 'guidance to exits in an emergency']],
  ['Prevention', 'Catch the problem before it becomes an incident.', 'var(--amb2)', ['leaks, spills and hot spots', 'open gates, doors left ajar', 'damaged fences and lighting', 'machinery that sounds wrong']],
  ['Protection', 'Keep the site and its assets intact.', 'var(--blu)', ['intrusion and loitering', 'vehicles where they should not be', 'objects left behind', 'tampering with equipment']]].map(([t, d, c, li]) => `<div class="card"><div class="bar" style="background:${c}"></div><h4>${t}</h4><p>${d}</p><ul>${li.map(x => `<li>${x}</li>`).join('')}</ul></div>`).join('');


/* ---------- 03b missions */
const MI = [
  { n: 'Security', d: 'keep people out who should not be in', c: 'var(--blu)', who: ['Fixed sentinels on gates and fence lines', 'Ground rovers on unpredictable rounds', 'Drones to verify alarms from above'], need: ['Person and vehicle detection by day and night', 'Fence damage and loitering', 'Privacy masks outside the site boundary'],
    kpi: [['Alarm verified', 'under 60 s'], ['Fence seen', 'every 20 min'], ['False alarms', 'under 1 per night'], ['Detection range, night', '15 m (assumed)']] },
  { n: 'Defense', d: 'protect bases and critical infrastructure', c: 'var(--ink)', who: ['Sentinel masts with radar for wide-area tracking', 'Quadrupeds and rovers where GNSS is jammed', 'Drones for overwatch and radio relay'], need: ['Navigation without GNSS, detection of spoofing', 'Links that survive jamming, store-and-forward', 'A person decides on every response; robots observe and report'],
    kpi: [['Position error, GNSS denied', 'under 2 m'], ['Link loss handled', '100 % of tests'], ['Human approval', 'every action'], ['Export check', 'per release']] },
  { n: 'Prevention', d: 'catch problems before they become incidents', c: 'var(--amb2)', who: ['Quadrupeds in plant rooms and on stairs', 'Rovers along pipes, tanks and cables', 'Sentinels on hot spots that never move'], need: ['Thermal anomalies, leaks and spills', 'Machinery that sounds wrong', 'Changes since the last round: open doors, new objects'],
    kpi: [['Hot spot found', 'within one round'], ['Change detected', '≥ 90 % of planted'], ['Rounds completed', '≥ 98 %'], ['Report to maintenance', 'same shift']] },
  { n: 'Safety', d: 'look after the people who work there', c: 'var(--ok)', who: ['Rovers and quadrupeds near workers', 'Humanoids to guide and assist', 'Command post to call for help'], need: ['Person down, distress sounds, missing equipment', 'Hazard zones and safe distances', 'Clear voice and light guidance in an emergency'],
    kpi: [['Person down flagged', 'under 10 s'], ['Hazard proximity alert', 'under 5 s'], ['Evacuation guidance', 'all exits covered'], ['Privacy kept', 'faces blurred by default']] },
  { n: 'Landscape', d: 'understand and explore the land over time', c: 'var(--vio)', who: ['Drones for maps and elevation', 'Rovers and quadrupeds for ground truth', 'The command post for change over seasons'], need: ['3D maps and semantic labels: paths, water, vegetation', 'Change over weeks: erosion, fuel load, growth, damage', 'Open data for schools, researchers and planners'],
    kpi: [['Map refresh', 'weekly'], ['Change detected', 'over 0.5 m²'], ['Coverage', '≥ 95 % of area'], ['Data published', 'with provenance']] },
];
let mc = 0;
function drawMissions() {
  $('#mis').innerHTML = MI.map((m, i) => `<button class="mi${i === mc ? ' on' : ''}" data-i="${i}" style="--c:${m.c}"><i></i><b>${m.n}</b><span>${m.d}</span></button>`).join('');
  const m = MI[mc];
  $('#mdet').innerHTML = `<div><h5>Who does it</h5><ul>${m.who.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div><div><h5>What it needs</h5><ul>${m.need.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div><div><h5>How it is measured · target</h5><ul>${m.kpi.map(([a, b]) => `<li class="kpi2"><span>${esc(a)}</span><em>${esc(b)}</em></li>`).join('')}</ul></div>`;
  document.querySelectorAll('.mi').forEach(b => b.onclick = () => { mc = +b.dataset.i; drawMissions(); });
}
drawMissions();
(() => { const items = [['Monitor', 'health, battery, sensors'], ['Cover', 'neighbours take over routes'], ['Repair', 'dock, clean, swap, flag'], ['Update', 'models tested in sim first'], ['Review', 'people see the fleet state']];
  const cx = 290, cy = 150, R = 100; let g = `<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="var(--line2)" stroke-dasharray="3 5"/><circle cx="${cx}" cy="${cy}" r="44" fill="var(--p2)"/><text x="${cx}" y="${cy - 2}" text-anchor="middle" style="font:500 13px var(--f);fill:var(--ink)">the site</text><text x="${cx}" y="${cy + 15}" text-anchor="middle" style="font:400 11.5px var(--f);fill:var(--mut)">and its fleet</text>`;
  items.forEach(([a, b], i) => { const t = -Math.PI / 2 + i * 2 * Math.PI / items.length, x = cx + R * Math.cos(t), y = cy + R * Math.sin(t), right = Math.cos(t) >= -.1;
    g += `<circle cx="${x}" cy="${y}" r="7" fill="${i === 3 ? 'var(--amb2)' : 'var(--ink)'}"/><text x="${x + (right ? 14 : -14)}" y="${y - 2}" text-anchor="${right ? 'start' : 'end'}" style="font:500 13.5px var(--f);fill:var(--ink)">${a}</text><text x="${x + (right ? 14 : -14)}" y="${y + 14}" text-anchor="${right ? 'start' : 'end'}" style="font:400 12px var(--f);fill:var(--mut)">${b}</text>`; });
  $('#selfloop').innerHTML = `<svg viewBox="0 0 580 300" style="width:100%;max-width:620px" role="img" aria-label="Self-care loop: monitor, cover, repair, update, review">${g}</svg>`; })();

/* ---------- 04 fusion pipeline */
(() => { const sens = [['Camera', '30 Hz · pixels'], ['Thermal', '9–30 Hz · °C'], ['Radar', '10 Hz · range, speed'], ['LiDAR', '10 Hz · points'], ['Audio', '16 kHz · sound']];
  const stg = [['Sync', 'one clock'], ['Calibrate', 'one map, metres'], ['Detect', 'with confidence'], ['Associate', 'one object, one track'], ['Event', 'one sighting format']];
  const W = 1080, H = 300, x0 = 20, sw = 150, gx = 210; let g = '';
  sens.forEach(([a, b], i) => { const y = 24 + i * 54; g += `<rect x="${x0}" y="${y}" width="${sw}" height="40" rx="9" fill="var(--p2)"/><text x="${x0 + 12}" y="${y + 18}" style="font:500 13px var(--f);fill:var(--ink)">${a}</text><text x="${x0 + 12}" y="${y + 33}" style="font:400 11px var(--fm);fill:var(--dim)">${b}</text><path d="M ${x0 + sw} ${y + 20} C ${x0 + sw + 40} ${y + 20}, ${gx - 30} ${H / 2}, ${gx} ${H / 2}" stroke="var(--line2)" fill="none"/>`; });
  stg.forEach(([a, b], j) => { const x = gx + j * 150; g += `<rect x="${x}" y="${H / 2 - 34}" width="130" height="68" rx="12" fill="var(--p1)" stroke="var(--line2)"/><text x="${x + 14}" y="${H / 2 - 8}" style="font:500 14px var(--f);fill:var(--ink)">${j + 1} · ${a}</text><text x="${x + 14}" y="${H / 2 + 12}" style="font:400 11.5px var(--f);fill:var(--mut)">${b}</text>${j < stg.length - 1 ? `<line x1="${x + 130}" x2="${x + 150}" y1="${H / 2}" y2="${H / 2}" stroke="var(--amb)" stroke-width="1.5"/>` : ''}`; });
  const ex = gx + stg.length * 150 - 20; g += `<line x1="${ex}" x2="${ex + 30}" y1="${H / 2}" y2="${H / 2}" stroke="var(--amb)" stroke-width="1.5"/><circle cx="${ex + 44}" cy="${H / 2}" r="14" fill="var(--amb2)"/><text x="${ex + 44}" y="${H / 2 + 34}" text-anchor="middle" style="font:500 12px var(--f);fill:var(--ink)">alert</text><text x="${ex + 44}" y="${H / 2 + 50}" text-anchor="middle" style="font:400 11px var(--f);fill:var(--dim)">with evidence</text>`;
  g += `<text x="${gx}" y="${H - 18}" style="font:400 12px var(--f);fill:var(--mut)">Every stage keeps the uncertainty: an event says what was seen, where, when, by which sensors, how sure, and which frames prove it.</text>`;
  $('#fuse').innerHTML = `<svg viewBox="0 0 ${W} ${H}" style="min-width:900px;width:100%">${g}</svg>`; })();

/* ---------- 05 future */
const SH = [
  ['Models that act, not only describe', 'Vision-language-action models matured in 2026, and compact versions of a few billion parameters now run on the robot itself.', 'Interesting Engineering', 'https://interestingengineering.com/ai-robotics/physical-ai-gave-machines-eyes-touch', 'Brains get layered: a fast detector on every frame, a compact VLM to explain, action models only where a body must act.'],
  ['Open models and world simulators', 'Large vendors now publish open robot models, world models for synthetic data and policy testing, and evaluation frameworks.', 'The Robot Report', 'https://www.therobotreport.com/nvidia-releases-new-physical-ai-models-plus-autonomous-vehicle-tools/', 'Nobody needs to train from scratch. The value moves to site data, scenarios and evidence: exactly what the hub holds.'],
  ['Edge compute steps up', 'New robot computers spread high-end edge AI to cheaper modules, and edge world models can be post-trained for a new body and sensor set in about a day.', 'NVIDIA', 'https://blogs.nvidia.com/blog/2026/07/15/jetson-thor-robotics-edge-ai-agent/', 'Each robot class gets a brain sized to its power budget, and every model card should carry measured watts and latency.'],
  ['Open data at scale', 'Community robot datasets on the Hugging Face hub grew from about a thousand at the end of 2024 to more than 58,000 by May 2026.', 'Tech Times', 'https://www.techtimes.com/articles/317129/20260525/lerobot-hugging-face-robot-datasets-58000.htm', 'Manipulation data is plentiful; patrol and safety data is not. Seeded synthetic patrol data with exact labels fills a real gap.'],
  ['From model skill to system skill', 'Analysts see the focus moving from raw model capability to turning models, data and compute into reliable task performance, and warn that data volume is not the same as useful training signal.', 'Counterpoint Research', 'https://counterpointresearch.com/cn/insights/physical-ai', 'Evaluation becomes the product: scores by condition and distance, with confidence intervals, decide what ships.'],
  ['Teams of different robots', 'Research on mixed air and ground fleets reports learned coordination and GPS-denied mapping moving toward mission readiness, and patrol studies show mixed teams resolve competing tasks better.', 'arXiv, 2026', 'https://arxiv.org/html/2603.28831v1', 'The fleet, not the robot, is the unit of value: roles, hand-offs and coverage are what to optimise.'],
  ['Rules that reward evidence', 'In the EU, AI inside machinery will be handled mainly through the Machinery Regulation, which applies from 20 January 2027, with AI safety requirements added by delegated acts.', 'Intertek', 'https://www.intertek.com/blog/2026/09-10-what-eu-ai-act-omnibus-means-for-machinery-manufacturers/', 'Provenance, test suites and evidence packs become the fastest way to a safety case and to market.'],
];
$('#shifts').innerHTML = SH.map(([t, p, s, u, us], i) => `<div class="shift rv"><i>0${i + 1}</i><h4>${esc(t)}</h4><p>${esc(p)}</p><span class="so">source · <a href="${u}">${esc(s)}</a></span><div class="us"><b>Here:</b> ${esc(us)}</div></div>`).join('');
(() => { const ev = [['2024-12', 'Open robot datasets ~1k', 0], ['2026-01', 'Open VLA and world models at scale', 1], ['2026-05', 'Open robot datasets 58k+', 0], ['2026-07', 'Mainstream edge robot computers', 1], ['2026-09', 'Cyber Resilience Act reporting starts', 2], ['2027-01', 'EU Machinery Regulation applies', 2], ['2027-06', 'FSP field evidence (target)', 3]];
  const col = ['var(--vio)', 'var(--blu)', 'var(--ok)', 'var(--amb)'], lab = ['data', 'models and compute', 'rules', 'this project'];
  const t = s => { const [y, m] = s.split('-').map(Number); return y + (m - 1) / 12; }, a = 2024.8, b = 2027.7, W = 1080, X = v => 30 + (v - a) / (b - a) * (W - 60);
  const AY = 86, tiers = [-62, 34, -38, 58], n = ev.length;
  let g = `<line x1="30" x2="${W - 30}" y1="${AY}" y2="${AY}" stroke="var(--line2)"/>`;
  for (let y = 2025; y <= 2027; y++) g += `<line x1="${X(y)}" x2="${X(y)}" y1="${AY - 5}" y2="${AY + 5}" stroke="var(--line2)"/><text x="${X(y) + 4}" y="${AY - 8}" style="font:400 11.5px var(--fm);fill:var(--dim)">${y}</text>`;
  ev.forEach(([d, s, k], i) => { const x = X(t(d)), dy = tiers[i % 4], ty = AY + dy, anc = i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
    g += `<line x1="${x}" x2="${x}" y1="${AY}" y2="${ty + (dy < 0 ? 20 : -14)}" stroke="${col[k]}" opacity=".45"/><circle cx="${x}" cy="${AY}" r="5" fill="${col[k]}"/><text x="${x}" y="${ty}" text-anchor="${anc}" style="font:400 12.5px var(--f);fill:var(--ink)">${esc(s)}</text><text x="${x}" y="${ty + 14}" text-anchor="${anc}" style="font:400 11.5px var(--fm);fill:var(--dim)">${d}</text>`; });
  g += lab.map((l, i) => `<circle cx="${40 + i * 170}" cy="182" r="4" fill="${col[i]}"/><text x="${50 + i * 170}" y="186" style="font:400 11.5px var(--fm);fill:var(--mut)">${l}</text>`).join('');
  $('#timeline').innerHTML = `<svg viewBox="0 0 ${W} 196" style="min-width:860px;width:100%">${g}</svg>`; })();


/* ---------- 05b measures */
const MS = {
  'Model': [
    ['Calibration gap', 'live', 'When it says 80 % sure, is it right 80 % of the time?', 'Σ bins (share) × |confidence − accuracy|', 'An over-confident robot raises alarms people learn to ignore; an honest one can be trusted to escalate.'],
    ['Robustness', 'live', 'How much worse is it in its worst light and weather?', 'recall(worst condition) ÷ recall(best)', 'A site is only as safe as its foggiest night.'],
    ['Range at 50 %', 'live', 'How far away does it still find a person, by day and by night?', 'nearest distance band where recall < 50 %', 'Sets robot spacing and route density; checks the claimed detection range.'],
    ['Unseen-site drop', 'ready', 'What happens at a site it never trained on?', 'score(new site) ÷ score(known sites)', 'The honest preview of a new customer’s first night.'],
    ['Sim-to-real gap', 'next', 'Do simulator results predict the field?', 'field pass rate − twin pass rate, with interval', 'Tells how far simulator evidence can be trusted, scenario by scenario.'],
    ['Invented objects', 'next', 'Does the report writer mention things that were not there?', 'objects named in reports and absent in ground truth ÷ reports', 'A false report costs more trust than a missed one.'],
  ],
  'Hardware': [
    ['Energy per answer', 'live', 'How many joules does one image, and one confirmed sighting, cost?', 'average watts × seconds per image', 'Turns model choice into battery hours.'],
    ['Photon to alert', 'next', 'How long from the moment light hits the camera to an operator seeing the alert?', 'p95 of exposure → detection → fusion → radio → screen', 'The number an intruder races against.'],
    ['Compute headroom', 'ready', 'How much of the robot computer is left after all its models?', '1 − load ÷ capacity, measured on the robot', 'Headroom is what absorbs a busy scene without dropping frames.'],
    ['Thermal endurance', 'next', 'How long at full load before the computer slows itself down?', 'minutes until clock throttling, by outside temperature', 'Summer afternoons in a closed robot body are where specs fail.'],
    ['Patrol km per kWh', 'next', 'How far does the robot patrol on one unit of energy, brain included?', 'distance ÷ (motion + sensors + compute + radio energy)', 'The efficiency number buyers can compare across robots.'],
  ],
  'Intelligence': [
    ['Time to know', 'next', 'How long from an event starting to the fleet confirming it?', 'seconds from onset to a verified sighting, any robot', 'The fleet-level version of reaction time.'],
    ['Worst-case staleness', 'next', 'What is the longest any stretch of fence goes unseen?', 'max over segments of time since last seen', 'Averages hide the gap an intruder will find.'],
    ['Self-awareness', 'next', 'Does the robot know when it is blind?', 'degraded-sensor moments it flagged itself ÷ all such moments', 'A robot that says "I cannot see" is safer than one that guesses.'],
    ['Escalation quality', 'next', 'Does it call people when it should, and only then?', 'precision and recall of escalations against operator review', 'Measures assistance, not autonomy: the core of assisted surveillance.'],
    ['Graceful degradation', 'next', 'How smoothly does performance fall as GNSS, radio and sensors fail?', 'area under the score curve as failures are added', 'Good systems bend; bad ones snap.'],
    ['Route unpredictability', 'next', 'Can an intruder learn the patrol timing?', 'entropy of visit times per segment', 'Predictable patrols are an open invitation.'],
    ['Operator minutes', 'next', 'How much human attention does the site cost per day?', 'minutes spent reviewing alerts and reports ÷ day', 'The true running cost of assisted surveillance.'],
  ],
  'Data': [
    ['Learning from data', 'live', 'Does more data still help?', 'test score against training images, across runs', 'Shows when to stop rendering more of the same and add new kinds of data.'],
    ['Condition coverage', 'ready', 'Which mixes of class, light, weather and distance are missing?', 'cells with ≥ 30 examples ÷ all cells', 'Gaps in coverage become gaps in safety.'],
    ['Provenance score', 'ready', 'How much of a robot or site card is measured rather than assumed?', 'measured + derived values ÷ all values', 'Evidence is only as good as the numbers it rests on.'],
    ['Synthetic leverage', 'next', 'How many real labelled images does simulator data save?', 'real images needed for the same score, with and without pre-training', 'Puts a price on the simulator.'],
    ['Novelty yield', 'next', 'How many new field frames actually change the model?', 'frames that move the score ÷ frames labelled', 'Labelling budget goes where it teaches most.'],
  ],
};
let mg = 'Model';
function drawMeasures() {
  const all = Object.values(MS).flat(), c = k => all.filter(x => x[1] === k).length;
  $('#mcount').innerHTML = `<span><b>${all.length}</b>indicators</span><span><b style="color:var(--ok)">${c('live')}</b>live</span><span><b style="color:var(--amb)">${c('ready')}</b>ready</span><span><b>${c('next')}</b>next</span>`;
  $('#mtabs').innerHTML = Object.keys(MS).map(k => `<button class="opt${k === mg ? ' on' : ''}" data-m="${k}" aria-pressed="${k === mg}">${k} <small>${MS[k].length}</small></button>`).join('');
  $('#mgrid').innerHTML = MS[mg].map(([n, st, q, f, w]) => `<div class="mcard"><div class="top"><b>${esc(n)}</b><span class="stt ${st}"><i></i>${st}</span></div><q>${esc(q)}</q><code>${esc(f)}</code><span class="why">${esc(w)}</span></div>`).join('');
  document.querySelectorAll('#mtabs .opt').forEach(b => b.onclick = () => { mg = b.dataset.m; drawMeasures(); });
}
drawMeasures();

/* ---------- 06 builders */
const ic = p => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#15191a" stroke-width="1.6" stroke-linecap="round">${p}</svg>`;
$('#entry').innerHTML = [
  ['Bring a robot', 'Publish a card for your platform: body, sensors and mounts, compute, power, with the provenance of each value. Add a small adapter that speaks the common event format.', 'Your robot in every simulated site and every suite', ic('<rect x="5" y="7" width="14" height="10" rx="3"/><circle cx="9.5" cy="12" r="1"/><circle cx="14.5" cy="12" r="1"/><path d="M12 3v4"/>')],
  ['Bring a sensor', 'A driver that turns your sensor into time-stamped, calibrated detections in the site frame, plus a simulated version so models can train on it.', 'Fusion with every other sensor, measured value per alert', ic('<circle cx="12" cy="12" r="3"/><path d="M5 12a7 7 0 0 1 14 0M2 12a10 10 0 0 1 20 0"/>')],
  ['Bring a dataset', 'Real or synthetic, in a documented format with a card: where it came from, what is labelled, what it may be used for. Keep it on your machines if you need to.', 'Models trained on it, credited to you', ic('<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3 3 7 3s7-1.3 7-3"/>')],
  ['Bring a model', 'Detector, anomaly model, VLM or action model. Run it through the Gym on your GPU or ours and get the same scores as everyone else.', 'A fair place on the leaderboard, by condition and distance', ic('<path d="M4 17l5-5 4 4 7-8"/><path d="M15 8h5v5"/>')],
  ['Bring a world', 'A site, a weather model, a crowd model or a scenario. Public twins join the simulator; private twins stay home and receive the tests.', 'Your world used to train and test every robot', ic('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>')],
  ['Bring a test', 'A benchmark suite: scenarios, a pass rule and a target. The gym runs it against every model and robot and keeps the evidence.', 'Your definition of good becomes a shared standard', ic('<path d="M9 11l3 3 8-8"/><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/>')],
].map(([t, p, g, i]) => `<div class="ent"><div class="ic">${i}</div><h4>${t}</h4><p>${p}</p><div class="gets"><em>You get</em> · ${g}</div></div>`).join('');


/* ---------- 06b commons: architecture + flywheel */
(() => { const W = 1080, H = 350; let g = '';
  const box = (x, y, w, h, t, sub, fill = 'var(--p1)', stroke = 'var(--line2)') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${fill}" stroke="${stroke}"/><text x="${x + 16}" y="${y + 26}" style="font:500 14px var(--f);fill:var(--ink)">${t}</text>${sub.map((l, i) => `<text x="${x + 16}" y="${y + 46 + i * 17}" style="font:400 12px var(--f);fill:var(--mut)">${l}</text>`).join('')}`;
  g += box(20, 110, 230, 120, 'People', ['browse cards and leaderboards', 'watch runs live', 'request gated data']);
  g += box(400, 70, 280, 200, 'The hub', ['cards and provenance', 'runs, results, evidence', 'job queue and allow-list', 'small edge hosting:', 'about $10 a month to start'], 'var(--p2)', 'var(--ink)');
  [['Team GPU machine', 'trains on its own data'], ['Partner GPU machine', 'reproduces results'], ['Site owner machine', 'private twin stays here']].forEach(([t, sub], i) => { g += box(830, 22 + i * 100, 230, 82, t, [sub]); });
  const arrow = (x1, y1, x2, y2, lab, dy = -8) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--amb)" stroke-width="1.5" marker-end="url(#ar2)"/><text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 + dy}" text-anchor="middle" style="font:400 11.5px var(--fm);fill:var(--mut)">${lab}</text>`;
  g += arrow(250, 160, 396, 160, 'read') + arrow(396, 190, 254, 190, 'live numbers', 18);
  [63, 163, 263].forEach((y, i) => { g += `<path d="M 826 ${y} C 760 ${y}, 760 ${140 + i * 30}, 684 ${140 + i * 30}" fill="none" stroke="var(--amb)" stroke-width="1.5" marker-end="url(#ar2)"/>`; });
  g += `<text x="1060" y="${H - 14}" text-anchor="end" style="font:400 11.5px var(--fm);fill:var(--mut)">machines reach out: pull jobs, send numbers with a token · <tspan style="fill:var(--ok);font-weight:500">raw data never leaves</tspan></text>`;
  $('#arch').innerHTML = `<svg viewBox="0 0 ${W} ${H}" style="min-width:880px;width:100%" role="img" aria-label="Architecture: people read the gym; GPU machines pull jobs and send numbers with a token; raw data stays on the machines"><defs><marker id="ar2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="var(--amb)"/></marker></defs>${g}</svg>`; })();
(() => { const st = ['Cheap entry', 'Shared format', 'Credit by name', 'Better models', 'More teams'], cx = 260, cy = 170, R = 115; let g = '';
  st.forEach((t, i) => { const a = -Math.PI / 2 + i * 2 * Math.PI / st.length, b = a + 2 * Math.PI / st.length, x = cx + R * Math.cos(a), y = cy + R * Math.sin(a);
    const m = (a + b) / 2, x2 = cx + R * Math.cos(b - .32), y2 = cy + R * Math.sin(b - .32), x1 = cx + R * Math.cos(a + .32), y1 = cy + R * Math.sin(a + .32);
    g += `<path d="M ${x1} ${y1} A ${R} ${R} 0 0 1 ${x2} ${y2}" fill="none" stroke="var(--amb)" stroke-width="1.6" marker-end="url(#ar3)"/>`;
    const right = Math.cos(a) > .1, left = Math.cos(a) < -.1; g += `<circle cx="${x}" cy="${y}" r="6" fill="var(--ink)"/><text x="${x + (right ? 14 : left ? -14 : 0)}" y="${y + (Math.abs(Math.cos(a)) <= .1 ? -14 : 5)}" text-anchor="${right ? 'start' : left ? 'end' : 'middle'}" style="font:500 13.5px var(--f);fill:var(--ink)">${t}</text>`; });
  g += `<text x="${cx}" y="${cy - 4}" text-anchor="middle" style="font:500 14px var(--f);fill:var(--ink)">the flywheel</text><text x="${cx}" y="${cy + 14}" text-anchor="middle" style="font:400 12px var(--f);fill:var(--mut)">each turn makes joining</text><text x="${cx}" y="${cy + 30}" text-anchor="middle" style="font:400 12px var(--f);fill:var(--mut)">more worth it</text>`;
  $('#fly').innerHTML = `<svg viewBox="0 0 520 330" class="fly" role="img" aria-label="Community flywheel"><defs><marker id="ar3" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="var(--amb)"/></marker></defs>${g}</svg>`; })();

/* ---------- 07 value table */
const V = [['Site owners and operators', 'Fewer incidents, earlier warnings, an audit trail, cost per patrolled hectare', 'L9 missions · L8 fleet · L6 autonomy'],
  ['Robot makers', 'Their platform tested in many sites before shipping; a fleet role, not a solo sale', 'L3 body · L5 brain · L4 fusion'],
  ['Model and AI builders', 'Realistic data, fair benchmarks, a path to deployment on real robots', 'L1 data · L2 worlds · L5 brain'],
  ['Integrators and security firms', 'Mixed fleets that work together through open formats, without vendor lock-in', 'L7 comms · L8 fleet · L4 fusion'],
  ['Insurers, auditors and regulators', 'Evidence with confidence intervals and provenance, ready for a safety case', 'L1 evidence · cross-cutting rail']];
$('#vt').innerHTML = `<tr><th>Who</th><th>What they get</th><th>From which layers</th></tr>` + V.map(([a, b, c]) => `<tr><td>${a}</td><td>${b}</td><td class="mono" style="font-size:12.5px;color:var(--mut)">${c}</td></tr>`).join('');

/* ---------- 08 live */
fetch('/api/summary').then(r => r.json()).then(d => {
  const ty = t => d.items.filter(i => i.type === t).length, fr = d.items.filter(i => i.type === 'dataset').reduce((a, x) => a + (x.card?.frames || 0), 0), tr = d.results.reduce((a, r) => a + r.trials, 0);
  $('#live').innerHTML = [[ty('robot'), 'robot cards'], [ty('twin'), 'worlds'], [ty('scenario'), 'scenarios'], [ty('model'), 'models'], [fr.toLocaleString('en'), 'training images'], [tr.toLocaleString('en'), 'objects tested']].map(([v, l]) => `<div><b>${v}</b><span>${l}${d.demo ? ' · demo' : ''}</span></div>`).join('');
}).catch(() => { $('#live').innerHTML = '<div><b>–</b><span>gym not reachable</span></div>'; });

const io = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(x => { if (x.isIntersecting) { x.target.classList.add('in'); io.unobserve(x.target); } }), { rootMargin: '0px 0px -6% 0px' }) : null;
document.querySelectorAll('.rv').forEach(e => io ? io.observe(e) : e.classList.add('in'));
})();