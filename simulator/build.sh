#!/bin/sh
# Concatenates src/*.js (order matters) into dist/main.js. TEST=1 adds a test hook; never publish a TEST build.
cd "$(dirname "$0")"
{ echo '{'; for f in a-core b-fx c-robots d-port e-energy f-forest g-airbase g2-lab i-world j-audio k-drive l-map m-real m-stack m-train n-land m-link p-plan q-planner h-ui z-batch; do cat src/$f.js; done
  if [ "$TEST" = "1" ]; then echo 'window.__fsp = { skip(s) { simT += s; beatT += s; tw.t = tw.dur; }, ev(c) { return eval(c); } };'; fi; echo '}'; } > dist/main.js
node --check dist/main.js && echo BUILD-OK
