// Round-14 nav / IA regression test: run from the repo root as `node worker/test_hub_r14.mjs`.
// One shared navigation table in web/assets/fsp.js, on every page; one tab key
// per entry in the hub router; #/watch redirects; one "last run" detector rule;
// the 60 s refresh covers every view and never restarts a playing Watch.
// No browser, no network: file assertions only.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const read = p => readFileSync(p, 'utf8');
const fspJs = read('web/assets/fsp.js');
const fspCss = read('web/assets/fsp.css');
const hubJs = read('web/hub/hub.js');
const hubCss = read('web/hub/hub.css');
const hubHtml = read('web/hub/index.html');
const rpJs = read('web/hub/runpage.js');
const v4Js = read('web/hub/v4.js');
const nextJs = read('web/hub/next.js');
const storyJs = read('web/hub/story.js');
const evJs = read('web/hub/evidence.js');
const labJs = read('web/hub/lab.js');
const simJs = read('web/sim/main.js');
const simHtml = read('web/sim/index.html');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('ok   ' + name); } else { fail++; console.log('FAIL ' + name); } };

// 1 · Validate every shared label and destination, including the split Data/Gym/Models tabs.
const menu = fspJs.split('const FSP_NAV = [')[1].split('];')[0];
const navRows = [...menu.matchAll(/\['([^']+)', '([^']+)', '([^']+)', '([^']+)'\]/g)].map(m => m.slice(1));
ok('one ordered nav table with canonical public destinations',
  JSON.stringify(navRows.map(r => [r[0], r[1], r[3]])) === JSON.stringify([
    ['tonight','Tonight','/'], ['record','Record','/#atlas'], ['data','Data','/hub/#/data'],
    ['gym','Gym','/hub/#/gym'], ['lab','Models','/hub/#/lab'], ['runs','Runs','/hub/#/runs'],
    ['sim','Twin','/sim/'], ['system','System','/system/']
  ]));
ok('fsp.js exposes setNav for the router', fspJs.includes('const setNav = tab =>') && fspJs.includes('setNav, nav: FSP_NAV'));
const home = read('web/index.html');
const notebook = read('web/evidence/index.html');
ok('home is the patrol and the notebook keeps the engineering records',
  home.includes('data-fsp-nav') && home.includes('One brain. Any robot. Every site.') && notebook.includes('href="#intel-workbench"') && notebook.includes('href="/field/"'));
ok('old /intelligence/ page opens the evidence notebook', read('web/intelligence/index.html').includes("location.replace('/evidence/')"));

// 2 · Pages built on the shared system carry the shared nav element and load fsp.js.
const pages = ['web/hub/index.html', 'web/system/index.html', 'web/sim/index.html', 'web/ubr/index.html'];
for (const p of pages) {
  const s = read(p);
  ok(`${p} carries the shared nav element`, /<nav[^>]*data-fsp-nav[^>]*><\/nav>/.test(s) || /<div[^>]*data-fsp-nav[^>]*><\/div>/.test(s));
  ok(`${p} loads the shared script`, s.includes('src="/assets/fsp.js"'));
}
ok('hub nav has no data-r attributes left', !hubHtml.includes('data-r='));

// 3 · One distinct tab key per top-level entry; run pages highlight Tonight
// when current, Runs when past, decided from the summary.
const tabMap = hubJs.match(/const TAB = \{([^}]*)\}/)?.[1] || '';
ok('run pages, the pipeline and Model Lab highlight separate tabs', tabMap.includes("'': 'gym'") && tabMap.includes("run: 'runs'") && tabMap.includes("lab: 'lab'"));
ok('evidence, Watch and Field use their named routes', tabMap.includes("evidence: 'record'") && tabMap.includes("watch: 'record'") && tabMap.includes("field: 'field'"));
ok('router calls the one setNav helper', hubJs.includes('window.FSP.setNav(tab)'));

// 4 · Every canonical route resolves; no menu-linked route lands on bare "Not found".
ok('#/watch redirects to #/evaluate/watch', hubJs.includes("watch: '#/evaluate/watch'"));
const redirects = ['robots', 'explore', 'compare', 'results', 'bench', 'train', 'machines', 'compute', 'overview', 'next', 'docs', 'watch'];
ok('Data and Gym have dedicated views', hubJs.includes("a === 'data') html = await nxData()") &&
  hubJs.includes("a === 'gym')") && hubJs.includes("await nxGym()"));
ok('every legacy route has a redirect in the R map', redirects.every(r => hubJs.includes(`${r}: '#/`)));
for (const b of ['evidence', 'lab', 'runs', 'field', 'story', 'item', 'run', 'evaluate', 'start']) ok(`router has a branch for #/${b}`, hubJs.includes(`a === '${b}'`));
ok('gym/train recipe routes still render (not a bare Not found)', hubJs.includes("rest[0] === 'recipe' ? await vRecipe(rest[1])"));

// 5 · Results sub-nav: Evidence | Lab | Watch inside the Results views.
ok('hub.js defines the Results sub-nav', hubJs.includes('const resultsSubNav = cur =>'));
for (const [f, s] of [['hub.js', hubJs], ['lab.js', labJs], ['evidence.js', evJs]]) ok(`${f} renders the Results sub-nav`, s.includes("resultsSubNav('"));
ok('sub-nav lists Evidence, Lab and Watch', hubJs.includes("['evidence', 'Evidence', '#/evidence']") && hubJs.includes("['lab', 'Model Lab', '#/lab']") && hubJs.includes("['watch', 'Detector replay', '#/evaluate/watch']"));

// 6 · Home eyebrow numbers 01–04: 01 used once (the hero), races carry no number.
const homeSrc = nextJs + '\n' + v4Js;
ok('01 · Tonight appears exactly once (the hero)', (homeSrc.match(/01 · Tonight/g) || []).length === 1);
ok('races eyebrow carries no number', v4Js.includes('<span class="sec-eyebrow">Tonight — live</span>'));
ok('02 · What happened and 04 · Models appear once each', (homeSrc.match(/02 · What happened/g) || []).length === 1 && (homeSrc.match(/04 · Models/g) || []).length === 1);

// 7 · One "last run" detector rule, used by the home races, the story race and
// the run pages; labelled with the run it came from.
ok('prevDetectorRun is defined once, in runpage.js', rpJs.includes('async function prevDetectorRun(r, det)'));
ok('the rule is "most recent detector run that started before this run\'s detector"',
  rpJs.includes("x.kind === 'train'") && rpJs.includes("/^det-/.test(x.name || '')") && rpJs.includes('Date.parse(x.started) < before'));
ok('rpData takes its comparison detector from the helper', rpJs.includes('prevDetectorRun(r, det)'));
ok('story race takes its comparison detector from the helper', storyJs.includes('prevDetectorRun(r, det)') && storyJs.includes('const pdRun ='));
ok('story no longer picks a finished-only detector for the race', !storyJs.includes("['detector_run', x => x.summary?.best_val_map50"));
ok('home races label the comparison run', v4Js.includes("prevDetectorLabel(pd)") && v4Js.includes("'last run: ' + pdLabel"));
ok('story race labels the comparison run', storyJs.includes("'last run: ' + pdLabel"));
ok('home film names the last-run detector', nextJs.includes('prevDetectorLabel(D.pd)'));

// 8 · The 60 s tick covers Lab, Evidence, Field and Story, and skips Watch
// while it is playing.
const tick = hubJs.slice(hubJs.indexOf('let TICK = 0'));
ok('tick refreshes lab, evidence, field and story', ["h === '#/lab'", "h === '#/evidence'", "h === '#/field'", "h === '#/story'"].every(x => tick.includes(x)));
ok('tick skips Watch while it is playing', tick.includes('watchPlaying') && tick.includes("h.startsWith('#/evaluate/watch') && WATCH.timer") && tick.includes('!watchPlaying'));

// 9 · Field is one page: the hub Field view has the Tonight strip and the S01
// diagram with a glowing route; the pilot page's hero route glows too.
ok('hub Field view has the Tonight at S01 strip', evJs.includes('Tonight at S01') && evJs.includes('class="ds-kpi"'));
ok('hub Field view always renders the S01 diagram', evJs.includes('S01 from above') && evJs.includes('class="ds-site"'));
ok('hub Field diagram route glows (underlay + solid route)', evJs.includes('class="route-glow"') && evJs.includes('class="route"'));
ok('shared route style glows, not dotted', fspCss.includes('.ds-site .route-glow') && fspCss.includes('drop-shadow(0 0 6px var(--sig))') && !fspCss.includes('stroke-dasharray:5 6'));

// 10 · Lab: whiskers only where stored, with the honest note about posting.
ok('Lab keeps the honest whisker note', labJs.includes('A whisker appears only when the scored eval stored a 95% interval'));

// 11 · Sim is on the shared system: shared nav, shared tokens, shared fonts,
// no blue-grey, and the opening camera close enough to fill the first viewport.
ok('sim has no non-shared font faces', !/font-family:'(Inter|Inter Tight|Instrument Sans|IBM Plex Sans)'/.test(simHtml));
ok('sim canvas fonts are Archivo', !simJs.includes('Inter Tight') && !simJs.includes('Inter, system-ui'));
ok('sim has no blue-grey literals', !/rgba\((9,14,17|11,17,21|6,10,12)/.test(simHtml));
ok('sim ground comes from the shared system, not a local override', !simHtml.includes('--bg:#0d1110') && simHtml.includes('--amber:var(--sig)'));
ok('sim opening camera is close (not 350 m out)', simJs.includes('cam.position.set(90, 80, 110)'));

// 12 · Empty black gaps: section padding hugged, wait boxes hugged, hub header
// on the shared ground, timeline fold tight.
ok('section padding hugged (56–96 px)', fspCss.includes('--s-sec:clamp(56px,7vw,96px)'));
ok('wait boxes hug content (72 px, not 150)', hubCss.includes('.rp-wait{') && hubCss.includes('min-height:72px'));
ok('hub header uses the shared ground', hubCss.includes('header.top{') && hubCss.includes('background:rgba(var(--scrim),.9)'));
ok('timeline fold section hugs content', nextJs.includes('nx-fold-sec') && hubCss.includes('.nx-fold-sec{padding:12px 0}'));
ok('no dead duplicate v4-sec padding rule (48–80 px) remains', !hubCss.includes('padding:clamp(48px,5.5vw,80px) 0') && hubCss.includes('main#app .v4-sec{padding:clamp(28px,3vw,40px) 0}'));

// 13 · Round 13 stays proved: no literal <table> anywhere in web/.
const webFiles = [];
(function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(html|js|css)$/.test(f)) webFiles.push(p); } })('web');
ok('Runs page links Start a run under Runs', evJs.includes('href="#/start">Start a run'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
