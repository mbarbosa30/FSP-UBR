// FSP v2 intelligence API and privacy contract tests. Run: node worker/test_intelligence_foundation.mjs
import { readFileSync } from 'node:fs';
let sqlite; try { sqlite = await import('node:sqlite'); } catch { console.log('node:sqlite unavailable'); process.exit(0); }
const W = (await import('./index.js')).default;
const raw = new sqlite.DatabaseSync(':memory:');
for (const f of ['0001_init.sql','0002_blobs.sql','0003_live.sql','0004_query_indexes.sql','0005_intelligence_foundation.sql']) raw.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8'));
class Stmt {
  constructor(sql, args = []) { this.sql = sql; this.args = args; }
  bind(...a) { return new Stmt(this.sql, a); }
  async first() { return raw.prepare(this.sql).get(...this.args) ?? null; }
  async all() { return { results: raw.prepare(this.sql).all(...this.args) }; }
  async run() { const r = raw.prepare(this.sql).run(...this.args); return { meta: { changes: Number(r.changes) } }; }
}
const DB = { prepare: s => new Stmt(s), batch: async xs => Promise.all(xs.map(x => x.run())) };
const env = { DB, RUNNER_TOKEN:'runner-t', ADMIN_TOKEN:'admin-t', ASSETS:{fetch:async()=>new Response('asset')} };
const call = async (path, body, token) => {
 const r = await W.fetch(new Request('https://x.test'+path, body ? {method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})}} : {headers:token?{authorization:'Bearer '+token}:{}}),env);
 return [r.status, await r.json().catch(()=>null)];
};
const post = b => call('/api/ingest',b,'runner-t');
let bad=0; const ok=(c,m)=>{console.log((c?'ok    ':'FAIL  ')+m);if(!c)bad++;};
const hash='a'.repeat(64), siteDemo='c'.repeat(24), sitePrivate='d'.repeat(24), now='2026-12-09T00:00:00.000Z';
await post({kind:'run_start',run:{id:'run-pib-1',name:'PIB fixture',visibility:'public',config:{source:'synthetic'}}});
await post({kind:'run_end',run_id:'run-pib-1',status:'done',summary:{source:'synthetic'}});
let [st,body]=await post({kind:'world_snapshot',snapshot:{snapshot_id:'snap-sim-1',site_ref:siteDemo,observed_at:now,evidence_class:'SIM',time_alignment:{status:'arrival_only',clock_domain:'sim-clock'},frame_id:'map',confidence:0.91,state:{tracks:2},uncertainty:{position_m:0.2},provenance:{source:'sim'},source_hash:hash,visibility:'public'}});
ok(st===200 && body.visibility==='public','SIM world snapshot accepted as explicitly public');
[st]=await post({kind:'world_snapshot',snapshot:{snapshot_id:'snap-bad-clock',site_ref:siteDemo,observed_at:now,evidence_class:'SIM',time_alignment:{status:'calibrated',clock_domain:'camera-clock'},frame_id:'map',state:{tracks:1},provenance:{},visibility:'public'}});
ok(st===400,'world snapshot cannot claim calibrated time without a calibration reference');
[st]=await post({kind:'engram',engram:{engram_id:'mem-bad-verify',site_ref:siteDemo,memory_type:'episodic',status:'verified',evidence_class:'SIM',confidence:0.9,content:{event:'claimed'},provenance:{source_refs:['snap-sim-1']},visibility:'public'}});
ok(st===400,'verified memory requires a named verification actor');
[st,body]=await post({kind:'world_snapshot',snapshot:{snapshot_id:'snap-field-1',site_ref:sitePrivate,observed_at:now,evidence_class:'FIELD',time_alignment:{status:'unknown',clock_domain:'camera-clock'},frame_id:'map',state:{tracks:1},provenance:{source:'field'},visibility:'public'}});
ok(st===200 && body.visibility==='private','FIELD world snapshot forced private even when public requested');
let [,pub]=await call('/api/world'); ok(pub.snapshots.length===1 && pub.snapshots[0].id==='snap-sim-1','public world API returns only public SIM/REPLAY snapshots');
let [,runner]=await call('/api/world',null,'runner-t'); ok(runner.snapshots.length===2,'runner can inspect private FIELD snapshots');
[st]=await post({kind:'world_snapshot',snapshot:{snapshot_id:'bad-confidence',site_ref:siteDemo,observed_at:now,evidence_class:'SIM',time_alignment:{status:'unknown',clock_domain:'c'},frame_id:'map',confidence:1.2,state:{},provenance:{}}});
ok(st===400,'world snapshot rejects out-of-range confidence');

[st,body]=await post({kind:'engram',engram:{engram_id:'mem-private-1',site_ref:siteDemo,memory_type:'episodic',status:'provisional',evidence_class:'SIM',confidence:0.6,content:{event:'test'},provenance:{source_refs:['snap-sim-1']}}});
ok(st===200 && body.visibility==='private','engram defaults to private');
[st,body]=await post({kind:'engram',engram:{engram_id:'mem-public-1',site_ref:siteDemo,memory_type:'spatial',status:'verified',evidence_class:'REPLAY',confidence:0.88,content:{zone:'north'},provenance:{source_refs:['snap-sim-1'],verified_by:'operator:review'},visibility:'public'}});
ok(st===200 && body.visibility==='public','explicitly public REPLAY engram accepted');
[st,body]=await post({kind:'engram',engram:{engram_id:'mem-location-1',site_ref:siteDemo,memory_type:'spatial',status:'provisional',evidence_class:'SIM',confidence:0.5,content:{latitude:41.5,zone:'north'},provenance:{source_refs:['snap-sim-1']},visibility:'public'}});
ok(st===200 && body.visibility==='private','location-bearing memories are kept private');
[st,body]=await post({kind:'engram',engram:{engram_id:'mem-sensitive-1',site_ref:siteDemo,memory_type:'episodic',status:'provisional',evidence_class:'SIM',confidence:0.5,content:{email:'person@example.com'},provenance:{source_refs:['snap-sim-1']},visibility:'public'}});
ok(st===400,'memory ingest rejects personal identifiers instead of storing them');
[st]=await post({kind:'engram',engram:{engram_id:'mem-raw-1',site_ref:siteDemo,memory_type:'episodic',status:'provisional',evidence_class:'SIM',confidence:0.5,content:{payload:'A'.repeat(2048)},provenance:{source_refs:['snap-sim-1']},visibility:'public'}});
ok(st===400,'memory ingest rejects embedded base64-like raw payloads');
let [,memory]=await call('/api/memory'); ok(memory.memories.length===1 && memory.memories[0].id==='mem-public-1','public memory API excludes private engrams');

const expiring = {engram_id:'short-lived',site_ref:siteDemo,memory_type:'episodic',status:'provisional',evidence_class:'SIM',confidence:0.6,
  content:{event:'fixture'},provenance:{source_refs:[]},visibility:'public'};
await post({kind:'engram',engram:{...expiring,retention_until:'2001-01-01T04:30:00+04:30'}});
await post({kind:'engram',engram:expiring});
for (const token of [null,'runner-t','admin-t']) {
  const [,list]=await call('/api/memory',null,token);
  ok(!list.memories.some(x=>x.id===expiring.engram_id),'expired memory stays unavailable after retry for '+(token||'public'));
}
const retention='/api/admin/memory-retention?site='+siteDemo;
const [,preview]=await call(retention,null,'admin-t');
ok(preview.expired===1 && preview.deleted===0 && preview.no_deadline>0,'retention preview distinguishes missing deadlines without deleting');
const del=async (url,token)=>W.fetch(new Request('https://x.test'+url,{method:'DELETE',headers:{authorization:'Bearer '+token}}),env);
ok((await del(retention+'&scope=expired','runner-t')).status===403,'runner cannot remove memories');
ok((await del(retention,'admin-t')).status===400,'an unscoped delete is rejected');
ok((await (await del(retention.replace(siteDemo,sitePrivate)+'&id=short-lived','admin-t')).json()).deleted===0,'memory id alone cannot cross the site boundary');
ok((await (await del(retention+'&scope=expired','admin-t')).json()).deleted===1 && (await (await del(retention+'&scope=expired','admin-t')).json()).deleted===0,'site expiry sweep is idempotent and preserves undated records');

[st]=await post({kind:'clock_calibration',calibration:{id:'clock-bad',session_id:'session-1',stream_id:'camera',clock_domain:'camera-clock',method:'cross-correlation',version:'v1',status:'calibrated',evidence_class:'FIELD',evidence:{}}});
ok(st===400,'calibrated clock record requires offset and uncertainty');
[st,body]=await post({kind:'clock_calibration',calibration:{id:'clock-1',session_id:'session-1',stream_id:'camera',clock_domain:'camera-clock',offset_ms:12.4,uncertainty_ms:2.1,method:'hardware-trigger',version:'v1',status:'calibrated',evidence_class:'FIELD',evidence:{samples:100}}});
ok(st===200 && body.visibility==='private','clock calibration is always private');
[st,body]=await post({kind:'world_snapshot',snapshot:{snapshot_id:'snap-calibrated-1',site_ref:sitePrivate,session_id:'session-1',observed_at:now,evidence_class:'FIELD',time_alignment:{status:'calibrated',clock_domain:'camera-clock',calibration_ref:'clock-1'},frame_id:'map',state:{tracks:1},provenance:{},visibility:'public'}});
ok(st===200 && body.visibility==='private','calibrated FIELD world snapshot is accepted only as private evidence');
let [,calibratedPrivate]=await call('/api/world',null,'runner-t');
ok(calibratedPrivate.snapshots.some(x=>x.id==='snap-calibrated-1' && x.calibration_ref==='clock-1'),'world snapshot retains its calibration provenance link');
let [clockPublic]=await call('/api/clock-calibrations'); ok(clockPublic===404,'anonymous cannot read clock calibration details');
let [clockRunner,clockData]=await call('/api/clock-calibrations',null,'runner-t'); ok(clockRunner===200 && clockData.calibrations.length===1,'runner can read calibration records');

[st]=await post({kind:'robot_capability',profile:{robot_id:'ugv-test',profile_version:'v1',hardware_fingerprint:'b'.repeat(64),evidence_class:'SIM',capability:{slope_deg:12},visibility:'public'}});
ok(st===200,'versioned robot capability profile accepted');
let [,fleet]=await call('/api/fleet/capabilities'); ok(fleet.profiles.length===1 && fleet.profiles[0].robot_id==='ugv-test','public fleet API returns only explicitly public SIM/REPLAY profiles');

[st]=await post({kind:'patrol_evaluation',evaluation:{evaluation_id:'pib-bad-pass',suite_id:'suite',scenario_id:'scenario',policy_id:'policy',baseline_id:'baseline',run_id:'run-pib-1',evidence_class:'SIM',scenario_fingerprint:hash,evaluator_version:'pib-v1',metrics:{coverage:0.9},gate_verdict:'pass'}});
ok(st===400,'SIM evaluation cannot claim a passing hardware qualification gate');
[st,body]=await post({kind:'patrol_evaluation',evaluation:{evaluation_id:'pib-sim-1',suite_id:'suite',scenario_id:'scenario',policy_id:'policy',baseline_id:'baseline',run_id:'run-pib-1',evidence_class:'SIM',scenario_fingerprint:hash,evaluator_version:'pib-v1',metrics:{coverage:0.9},intervals:{coverage:[0.8,0.95]},gate_verdict:'not_evaluated',visibility:'public'}});
ok(st===200 && body.visibility==='public' && body.release_eligible===false,'mission evaluation accepted without implying deployment authorization');
let [,assurance]=await call('/api/assurance'); ok(assurance.evaluations.length===1 && assurance.evaluations[0].release_eligible===false,'public assurance API keeps release eligibility false');
[st]=await post({kind:'patrol_evaluation',evaluation:{evaluation_id:'pib-qual-1',suite_id:'suite',scenario_id:'scenario',policy_id:'policy',baseline_id:'baseline',run_id:'run-pib-1',evidence_class:'QUALIFIED',scenario_fingerprint:hash,evaluator_version:'pib-v1',hardware_profile:'jetson-orin-nx-profile-1',metrics:{coverage:0.99},gate_verdict:'pass',paired_baseline_fingerprint:hash,visibility:'public'}});
ok(st===200,'qualified evaluation can be recorded only with hardware and paired-test identity');
let [,privateAssurance]=await call('/api/assurance',null,'runner-t'); ok(privateAssurance.evaluations.length===2 && privateAssurance.evaluations.every(x=>x.release_eligible===false),'even qualified pass evidence is not deployment authorization');


await post({kind:'run_start',run:{id:'run-observatory-pipeline',name:'Observatory pipeline',kind:'pipeline',visibility:'public',config:{source:'synthetic'}}});
await post({kind:'run_end',run_id:'run-observatory-pipeline',status:'running',summary:{label:'SIM',source:'synthetic',links:{patrol_run:'run-observatory-private',detector_run:'run-observatory-public'}}});
await post({kind:'run_start',run:{id:'run-observatory-private',name:'Private patrol simulation',visibility:'private',config:{source:'synthetic'}}});
await post({kind:'metrics',run_id:'run-observatory-private',step:1,values:{reward:-1,detect_rate:0.2},t:1796774562});
await call('/api/runs/run-observatory-private/heartbeat',{stage:'patrol',iter:1,iters_total:10,progress:0.1,metrics:{reward:-1}},'runner-t');
await post({kind:'run_start',run:{id:'run-observatory-public',name:'Public detector simulation',visibility:'public',config:{source:'synthetic'}}});
await post({kind:'metrics',run_id:'run-observatory-public',step:1,values:{'val/map50':0.91},t:1796774563});
const mixedSummary = { label:'SIM',links:{patrol_run:'run-observatory-private',detector_run:'run-observatory-public'},
  stages:{patrol:{status:'running',note:'private site note'}},learnings:['private site conclusion'], sim_gap:{private:1},
  scorecard:{layers:[{layer:'perception',rows:[{name:'mAP50',label:'SIM',value:0}]},{layer:'patrol',rows:[{name:'private child metric',value:9,label:'SIM'}]},{layer:'field false alarms',rows:[{name:'private field alert rate'}]}]}};
await post({kind:'run_end',run_id:'run-observatory-pipeline',status:'running',summary:mixedSummary});
const [,mixedPublic]=await call('/api/runs/run-observatory-pipeline'), [,mixedList]=await call('/api/runs');
for (const v of [mixedPublic.run, mixedList.runs.find(x=>x.id==='run-observatory-pipeline')]) {
  const text=JSON.stringify(v);
  ok(!text.includes('private site') && !text.includes('private child') && !text.includes('private field') && !v.summary.sim_gap && !v.summary.links.patrol_run &&
    v.summary.scorecard.layers[0]?.rows[0]?.value===0,'mixed public parent keeps measured zero and excludes private child rollups and prose');
}
const [,mixedOwner]=await call('/api/runs/run-observatory-pipeline',null,'admin-t');
ok(mixedOwner.run.summary.sim_gap.private===1,'source record remains intact for authorized reader');
let [,publicObs]=await call('/api/observatory');
ok(publicObs.pipeline?.id==='run-observatory-pipeline' && !publicObs.children.some(x=>x.id==='run-observatory-private') && !publicObs.pipeline.summary.links.patrol_run && !publicObs.metrics['run-observatory-private'] && publicObs.children.some(x=>x.id==='run-observatory-public') && publicObs.metrics['run-observatory-public']?.['val/map50']?.length===1,'public observatory hides explicitly private synthetic child runs while exposing public synthetic child runs');
let [,privateObs]=await call('/api/observatory',null,'runner-t');
ok(privateObs.role==='runner' && privateObs.members_only===0 && privateObs.children.some(x=>x.id==='run-observatory-private') && privateObs.metrics['run-observatory-private']?.reward?.length===1,'authenticated observatory includes private run and its metric series');

// Cross-run analysis: SIM detectors and their cells are public; a FIELD-labelled run never appears publicly; re-posted cells count once.
for (const [id, label, map] of [['run-an-sim','SIM',0.91],['run-an-field','FIELD',0.5]]) {
  await post({kind:'run_start',run:{id,name:id,visibility:'public',config:{source:label==='SIM'?'synthetic':'field'}}});
  await post({kind:'run_end',run_id:id,status:'done',summary:{label,source:label==='SIM'?'synthetic':'field',test_map50:map,test_set_sha256:'ab'.repeat(32),gpu_hours:0.5}});
  for (let i = 0; i < 2; i++) await post({kind:'result',result:{suite_id:'fsp/detector-conditions-v0',scenario_id:'person@night-fog',model_id:'hj/x',run_id:id,trials:10,passes:8}});
}
let [,an]=await call('/api/analysis');
ok(an.detectors.some(d=>d.id==='run-an-sim' && d.test_set==='abababab') && !an.detectors.some(d=>d.id==='run-an-field') && !an.cells['run-an-field'],'public analysis shows SIM detectors only, never FIELD');
ok(an.cells['run-an-sim']?.conditions?.length===1 && an.cells['run-an-sim'].conditions[0][1]===10,'re-posted analysis cells count once');
let [,anPriv]=await call('/api/analysis',null,'runner-t'); ok(anPriv.detectors.some(d=>d.id==='run-an-field'),'runner analysis includes FIELD detectors');

process.exit(bad?1:0);
