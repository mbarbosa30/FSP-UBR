'use strict';
// huggingJorge statistics: pure functions, no DOM, no network. Loaded by index.html before hub.js and by the tests
// (node worker/test_hub_stats.mjs checks every function here against scipy and statsmodels).
//   cp(k, n)            Clopper-Pearson exact two-sided 95 % interval for k successes in n trials
//   lower1(k, n)        one-sided 95 % lower bound (the claim test)
//   wilson(k, n)        Wilson score interval
//   newcombe(k1,n1,k2,n2)  Newcombe hybrid-score 95 % interval for p1 - p2 (method 10 of Newcombe 1998), returned as [lo, hi, p1 - p2].
//                       It treats the two samples as independent. Two models scored on the same test objects are paired, so
//                       this interval is a little wider than a paired one would be (cautious); objects in one image are
//                       correlated, which makes any per-object interval a little too narrow. Both caveats are shown on the hub.
function betacf(a, b, x) { let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < 1e-30) d = 1e-30; d = 1 / d; let h = d;
  for (let m = 1; m <= 200; m++) { const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-12) break; } return h; }
function lgamma(z) { const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5]; let x = z, y = z, t = x + 5.5; t -= (x + 0.5) * Math.log(t); let s = 1.000000000190015; for (const c of g) s += c / ++y; return -t + Math.log(2.5066282746310005 * s / x); }
function ibeta(x, a, b) { if (x <= 0) return 0; if (x >= 1) return 1; const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b; }
function invb(p, a, b) { let lo = 0, hi = 1; for (let i = 0; i < 64; i++) { const m = (lo + hi) / 2; ibeta(m, a, b) < p ? lo = m : hi = m; } return (lo + hi) / 2; }
function cp(k, n, al = 0.05) { if (!n) return [0, 1]; return [k === 0 ? 0 : invb(al / 2, k, n - k + 1), k === n ? 1 : invb(1 - al / 2, k + 1, n - k)]; }
const zeroFail = (target, al = 0.05) => Math.ceil(Math.log(al) / Math.log(target));   // 0.95 → 59, 0.99 → 299
const lower1 = (k, n, al = 0.05) => k === 0 || !n ? 0 : invb(al, k, n - k + 1);           // one-sided 95% lower bound: the claim test
function verdict(k, n, target) { const [, hi] = cp(k, n); const lo = lower1(k, n); if (lo >= target - 1e-9) return ['proven', 'var(--ok)']; if (hi < target) return ['below target', 'var(--bad)']; return ['needs more tries', 'var(--amb)']; }

function wilson(k, n, z = 1.959964) { if (!n) return [0, 1]; const p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return [Math.max(0, c - h), Math.min(1, c + h)]; }
function newcombe(k1, n1, k2, n2) {   // 95 % interval for the difference of two rates (new minus reference), Newcombe's hybrid score method
  if (!n1 || !n2) return null;
  const p1 = k1 / n1, p2 = k2 / n2, [l1, u1] = wilson(k1, n1), [l2, u2] = wilson(k2, n2), d = p1 - p2;
  return [d - Math.sqrt((p1 - l1) ** 2 + (u2 - p2) ** 2), d + Math.sqrt((u1 - p1) ** 2 + (p2 - l2) ** 2), d];
}
if (typeof module !== 'undefined' && module.exports) module.exports = { betacf, lgamma, ibeta, invb, cp, zeroFail, lower1, verdict, wilson, newcombe };
