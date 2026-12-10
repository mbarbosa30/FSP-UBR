"use strict";
// Exercise the real static page, native file input, and slider in headless Chromium.
// Only generated test data and a loopback socket are used; no browser driver download.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const {execFile} = require("node:child_process");
const exec = require("node:util").promisify(execFile);
const chrome = [process.env.CHROME_BIN,"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/chromium","/usr/bin/google-chrome","/usr/bin/chromium-browser"].find(x => x && fs.existsSync(x));
const root = path.join(__dirname,"../../web/paired-replay");

async function exercise(frame) {
  const d = frame.contentDocument, w = frame.contentWindow, get = id => d.getElementById(id);
  const expect = (condition, msg) => { if (!condition) throw Error(msg); };
  const a = {shift_id:"private-test-shift",source_sha256:"1".repeat(64),start_utc:"2000-01-01T00:00:00.000Z",duration_ms:25000};
  const m = {...a,marker_basis:"emitted",coverage_ms:[[0,25000]]};
  const p = {schema:"fsp.paired-replay/1",shift:{...a,held_out:true},
    baseline:{...m,model_id:"<img src=x onerror=alert(1)>",alerts:[{id:"b1",at_ms:1150,review_ms:900}]},
    candidate:{...m,model_id:"B",alerts:[]},
    truth:{...a,independent:true,coverage_ms:[[0,25000]],events:[{id:"e1",start_ms:1000,end_ms:2900}],
      decisions:{baseline:{model_id:"<img src=x onerror=alert(1)>",rows:[{alert_id:"b1",outcome:"event",event_id:"e1"}]}}}};
  function load(text) {
    const file = new w.File([text],"unit-test.json",{type:"application/json"}), dt = new w.DataTransfer();
    dt.items.add(file); get("file").files = dt.files; get("file").dispatchEvent(new w.Event("change"));
  }
  async function wait(fn) {
    for (let i=0;i<100 && !fn();i++) await new Promise(r => setTimeout(r,20));
    expect(fn(),"Did not reach expected state: "+get("status").textContent);
  }
  const hidden = () => get("workspace").hidden;
  expect(hidden(), "Initial view contains data");
  load(JSON.stringify(p)); await wait(() => !hidden());
  expect(!d.querySelector("img") && get("tracks").textContent.includes("<img"),"Identifier was interpreted as markup");
  const slider = get("scrub");
  function key(k,shift=false) {
    slider.focus();
    slider.dispatchEvent(new w.KeyboardEvent("keydown",{key:k,shiftKey:shift,bubbles:true,cancelable:true}));
  }
  key("ArrowRight"); expect(slider.value === "1000" && get("inspector").textContent.includes("e1"),"Arrow did not synchronize the event cursor");
  get("next").click(); expect(slider.value === "1150" && get("inspector").textContent.includes("b1"),"Exact alert marker jump failed");
  key("ArrowRight",true); expect(slider.value === "11150","Coarse keyboard step failed");
  key("End"); expect(slider.value === "25000" && get("next").disabled,"End key did not reach shift boundary");
  key("Home"); key("ArrowLeft"); expect(slider.value === "0" && get("prev").disabled,"Home/left did not clamp at shift start");
  expect(slider.getAttribute("aria-valuetext") === "00:00:00.000","Missing accessible clock value");
  get("events").querySelector("tbody button").click();
  expect(slider.value === "1000" && d.activeElement === slider && get("inspector").textContent.includes("candidate missed"),"Event ledger did not replay the paired outcomes");
  get("alerts").querySelector("tbody button").click();
  expect(slider.value === "1150" && get("inspector").textContent.includes("b1"),"Alert ledger did not replay its marker");
  expect(get("events").textContent.includes("Missed") && get("metrics").textContent.includes("Not measured"), "Evidence labels missing");
  get("unit").value = "standard"; get("unit").dispatchEvent(new w.Event("change"));
  expect(get("metrics").textContent.includes("1,152"),"8h equivalent not calculated from this shift");
  load("{"); await wait(() => hidden() && get("status").textContent.includes("not valid JSON"));
  expect(!d.body.textContent.includes("private-test-shift"),"Invalid replacement left stale data in the DOM");
  load(JSON.stringify(p)); await wait(() => !hidden()); get("clear").click();
  expect(hidden() && !get("file").files.length && !d.body.textContent.includes("private-test-shift"),"Clear retained data");
  load(JSON.stringify(p)); get("clear").click();
  await new Promise(r => setTimeout(r,100));
  expect(hidden() && !d.body.textContent.includes("private-test-shift"),"Pending read repopulated cleared data");
}

test("browser: local load, synchronized keyboard scrub, missing review, safe identifiers, replacement and clear", {skip:chrome ? false : "set CHROME_BIN to a local Chromium executable"}, async t => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(),"fsp-browser-")), requests = [];
  const harness = `<!doctype html><meta charset=utf-8><title>test</title><body><pre id=result>RUNNING</pre><script>
    const frame=document.createElement("iframe"); frame.onload=async()=>{try{await (${exercise})(frame);result.textContent="PASS"}catch(e){result.textContent="FAIL: "+e.message}};
    frame.src="/paired-replay/";document.body.append(frame);</script></body>`;
  const assets = new Map([["/paired-replay/",["index.html","text/html"]],...["model.js","viewer.js","replay.css"].map(f=>["/paired-replay/"+f,[f,f.endsWith(".js")?"text/javascript":"text/css"]])]);
  const server = http.createServer((req,res) => {
    requests.push(`${req.method} ${req.url}`);
    if (req.url === "/test") {res.writeHead(200,{"content-type":"text/html"});res.end(harness);return;}
    const entry = assets.get(req.url);
    if (!entry) {res.writeHead(404);res.end();return;}
    res.writeHead(200,{"content-type":entry[1]}); res.end(fs.readFileSync(path.join(root,entry[0])));
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => { server.close(); fs.rmSync(profile,{recursive:true,force:true}); });
  const {stdout} = await exec(chrome,["--headless","--disable-gpu","--disable-background-networking","--no-first-run",
    "--disable-extensions","--disable-sync","--no-default-browser-check","--user-data-dir="+profile,
    "--dump-dom","--virtual-time-budget=7000",`http://127.0.0.1:${server.address().port}/test`],{timeout:30000});
  assert.match(stdout,/<pre id="result">PASS<\/pre>/, stdout.match(/<pre id="result">[^<]*/)?.[0]);
  const expected = new Set(["/test","/favicon.ico",...assets.keys()].map(p => `GET ${p}`));
  assert.ok(requests.every(r=>expected.has(r)), `Unexpected HTTP request: ${requests.filter(r=>!expected.has(r))}`);
});
