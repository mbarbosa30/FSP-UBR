/* Browser port of gym/rule_core.py. The golden file is the Python decisions. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FSPPack = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function neighbours(graph) {
    const nbr = {};
    graph.nodes.forEach(n => { nbr[n.id] = []; });
    graph.edges.forEach(e => {
      nbr[e.a].push(e);
      nbr[e.b].push({ a: e.b, b: e.a, t: e.t, wh: e.wh });
    });
    Object.keys(nbr).forEach(k => nbr[k].sort((p, q) => p.b - q.b));
    return nbr;
  }

  function pathNext(graph, start, goals) {
    const goal = {};
    (goals || []).forEach(g => { goal[g] = true; });
    if (goal[start] || !(goals || []).length) return start;
    const nbr = neighbours(graph);
    const dist = {};
    const prev = {};
    dist[start] = 0;
    const heap = [[0, start]];
    let found = null;
    while (heap.length) {
      heap.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const [du, x] = heap.shift();
      if (du > (dist[x] == null ? 1e18 : dist[x])) continue;
      if (goal[x]) { found = x; break; }
      nbr[x].forEach(e => {
        const w = du + e.t;
        const y = e.b;
        if (dist[y] == null || w < dist[y]) {
          dist[y] = w;
          prev[y] = x;
          heap.push([w, y]);
        }
      });
    }
    if (found == null) return start;
    let x = found;
    while (prev[x] != null && prev[x] !== start) x = prev[x];
    return x;
  }

  function seen(graph, kind, idx) {
    const item = (graph[kind] || []).find(row => row.id === idx);
    return item ? item.seen_from.slice() : [];
  }

  function decide(graph, state) {
    const i = +state.rover;
    const pos = +state.pos;
    const bat = +state.bat_wh;
    const frac = bat / graph.battery_wh;
    const chargers = graph.nodes.filter(n => n.charger).map(n => n.id);
    const returning = new Set(state.returning || []);
    let target = state.target == null ? null : state.target;
    const targets = state.targets || {};
    const at = chargers.indexOf(pos) >= 0;
    if (at && (returning.has(i) || frac < graph.reserve + 0.15) && frac < 0.95) {
      returning.add(i);
      return out(pos, 'charging', returning, target);
    }
    if (frac >= 0.95 && returning.has(i)) returning.delete(i);
    const dist = graph.dist_charger_wh[String(pos)];
    if ((bat - dist) / graph.battery_wh < graph.reserve + 0.05 || returning.has(i)) {
      returning.add(i);
      return out(pathNext(graph, pos, chargers), 'going to charge', returning, null);
    }
    const taken = new Set();
    Object.keys(targets).forEach(k => {
      if (+k !== i && targets[k] != null && targets[k] !== '') taken.add(targets[k]);
    });
    const cues = state.cues || [];
    const cueTaken = cues.some(g => taken.has(g));
    if (cues.length && !cueTaken) {
      let seg = cues[0];
      let best = 1e9;
      cues.forEach(g => {
        const step = pathNext(graph, pos, seen(graph, 'segs', g));
        const hop = step === pos ? 0 : 1;
        if (hop < best) { best = hop; seg = g; }
      });
      const nxt = pathNext(graph, pos, seen(graph, 'segs', seg));
      if (nxt !== pos) return out(nxt, 'checking an alert', returning, seg);
    }
    const t = +state.t;
    const keySeen = state.key_seen || [];
    const due = [];
    (graph.keys || []).forEach(key => {
      const k = key.id;
      const stale = t - +(k < keySeen.length ? keySeen[k] : 0);
      if (stale > graph.key_due * graph.max_stale_s && !taken.has('k' + k)) due.push([-stale, k]);
    });
    due.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const keyish = typeof target === 'string' && target.indexOf('k') === 0;
    if (due.length && (target == null || keyish || !cues.length)) {
      const k = due[0][1];
      if (seen(graph, 'keys', k).indexOf(pos) < 0) {
        const nxt = pathNext(graph, pos, seen(graph, 'keys', k));
        if (nxt !== pos) return out(nxt, 'key spot', returning, 'k' + k);
      }
    }
    const last = state.last_seen || [];
    const staleOrder = [];
    graph.segs.forEach(seg => {
      const g = seg.id;
      if (taken.has(g) || taken.has('s' + g)) return;
      const stale = t - +(g < last.length ? last[g] : 0);
      staleOrder.push([-stale, g]);
    });
    staleOrder.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let seg = typeof target === 'number' ? target : null;
    const seenHere = seg != null && seen(graph, 'segs', seg).indexOf(pos) >= 0;
    if (seg == null || seenHere || taken.has(seg)) seg = staleOrder.length ? staleOrder[0][1] : 0;
    const nxt = pathNext(graph, pos, seen(graph, 'segs', seg));
    if (nxt === pos) return out(pos, 'watching', returning, null);
    return out(nxt, 'stalest fence', returning, seg);
  }

  function out(nxt, why, returning, target) {
    return { next: +nxt, why: why, returning: [...returning].sort((a, b) => a - b), target: target };
  }

  const STANDING = 'simulated twin, not yet checked against field data';

  function load(base) {
    const root = base.replace(/\/$/, '');
    const get = rel => fetch(root + '/' + rel, { credentials: 'omit' }).then(r => {
      if (!r.ok) throw new Error(rel);
      return r.json();
    });
    return Promise.all([get('manifest.json'), get('rule.json'), get('features.json'), get('routes.json'), get('scores.json')]).then(([manifest, rule, features, routes, scores]) => {
      if (manifest.policy_kind !== 'rule') {
        return { ok: false, manifest: manifest, line: 'This pack is an ONNX policy. This page runs the rule pack only.' };
      }
      const body = { schema: features.schema, names: features.names, width: features.width, normalisation: features.normalisation };
      return sha256(JSON.stringify(sortKeys(body))).then(hash => {
        if (hash !== features.sha256) return { ok: false, manifest: manifest, line: 'Feature schema hash does not match this pack.' };
        return { ok: true, manifest: manifest, rule: rule, routes: routes, scores: scores, line: STANDING };
      });
    });
  }

  function sortKeys(obj) {
    if (Array.isArray(obj)) return obj.map(sortKeys);
    if (obj && typeof obj === 'object') {
      const out = {};
      Object.keys(obj).sort().forEach(k => { out[k] = sortKeys(obj[k]); });
      return out;
    }
    return obj;
  }

  function sha256(text) {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const data = new TextEncoder().encode(text);
      return crypto.subtle.digest('SHA-256', data).then(buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join(''));
    }
    return Promise.resolve('');
  }

  function fromPoints(points) {
    const nodes = [], edges = [], segs = [];
    points.forEach((p, i) => {
      nodes.push({ id: i, charger: i === 0, x: p[0], z: p[1] });
      if (i) segs.push({ id: i - 1, seen_from: [i] });
    });
    for (let i = 0; i < points.length; i++) {
      const j = (i + 1) % points.length;
      const dist = Math.hypot(points[j][0] - points[i][0], points[j][1] - points[i][1]);
      edges.push({ a: i, b: j, t: Math.round(dist * 1000) / 1000, wh: Math.round(dist * 0.05 * 10000) / 10000 });
    }
    const graph = { reserve: 0.2, battery_wh: 133, max_stale_s: 900, key_due: 2, nodes: nodes, edges: edges, segs: segs, keys: [] };
    graph.dist_charger_wh = distWh(graph, neighbours(graph));
    return graph;
  }

  function distWh(graph, nbr) {
    const chargers = graph.nodes.filter(n => n.charger).map(n => n.id);
    const dist = {};
    graph.nodes.forEach(n => { dist[n.id] = chargers.indexOf(n.id) >= 0 ? 0 : null; });
    const heap = chargers.map(c => [0, c]);
    while (heap.length) {
      heap.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const [du, x] = heap.shift();
      if (du > dist[x]) continue;
      nbr[x].forEach(e => {
        const w = du + e.wh;
        if (dist[e.b] == null || w < dist[e.b]) { dist[e.b] = w; heap.push([w, e.b]); }
      });
    }
    const out = {};
    Object.keys(dist).forEach(k => { out[String(k)] = dist[k]; });
    return out;
  }

  return { decide: decide, pathNext: pathNext, load: load, fromPoints: fromPoints, standing: STANDING };
});
