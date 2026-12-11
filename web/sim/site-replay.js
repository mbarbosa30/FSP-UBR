(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const labels = {
    onset: 'Case onset', cue: 'Cue observed', delivery: 'Delivery',
    decision: 'Decision', eyes: 'Visual evidence', page: 'Review sent',
    ack: 'Review acknowledged', refusal: 'Refusal'
  };
  const seconds = value => `${value} s`;
  const name = (arm, i) => `${i ? 'B' : 'A'} · ${arm.name}`;

  function add(parent, tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    parent.append(node);
    return node;
  }

  function valid(data) {
    if (data?.label !== 'SIM' || data.benchmark !== 'site-v18' ||
        data.family !== 'two_at_once' || !Number.isInteger(data.seed) ||
        !Array.isArray(data.arms) || data.arms.length !== 2) return false;
    const count = data.arms[0]?.eyes?.length;
    return count === 2 && data.arms.every(arm =>
      typeof arm?.name === 'string' && arm.name.trim() &&
      Number.isFinite(arm.cost) && Number.isInteger(arm.false_pages) && arm.false_pages >= 0 &&
      [arm.eyes, arm.pages].every(values => Array.isArray(values) && values.length === count &&
        values.every(value => value === null || (Number.isFinite(value) && value >= 0))) &&
      arm.pages.every((page, i) => page === null || (arm.eyes[i] !== null && page >= arm.eyes[i])) &&
      Array.isArray(arm.events) && arm.events.every(event =>
        Number.isFinite(event?.t) && Object.hasOwn(labels, event.ev) &&
        (event.case == null || (Number.isInteger(event.case) && event.case >= 0 && event.case <= count)) &&
        (event.cost == null || Number.isFinite(event.cost)) &&
        [event.action, event.link].every(value => value == null || typeof value === 'string'))
    ) && data.arms.some(arm => arm.events.length);
  }

  function describe(event) {
    const subject = event.case === 0 ? 'Noise' : event.case ? `Case ${event.case}` : '';
    return [labels[event.ev], subject, event.action, event.link && `Link: ${event.link}`,
      event.cost != null && `Cost: ${event.cost}`].filter(Boolean).join(' · ');
  }

  function results(arms) {
    function row(label, value) {
      const tr = add($('totals'), 'tr');
      add(tr, 'th', label).scope = 'row';
      for (const arm of arms) add(tr, 'td', value(arm));
    }
    const delay = (value, deadline) => value === null ? 'Miss' : seconds(value) + (value > deadline ? ' · Late' : '');
    const timely = v => v !== null && v <= 30;
    row('Evidence by 30 s', arm => `${arm.eyes.filter(timely).length} / ${arm.eyes.length}`);
    row('Evidence by 30 s + review by 60 s', arm =>
      `${arm.pages.filter((page, i) => timely(arm.eyes[i]) && page !== null && page <= 60).length} / ${arm.eyes.length}`);
    arms[0].eyes.forEach((_, i) => {
      row(`Case ${i + 1} · Evidence delay`, arm => delay(arm.eyes[i], 30));
      row(`Case ${i + 1} · Review delay`, arm => delay(arm.pages[i], 60));
    });
    row('No evidence at any time', arm => arm.eyes.filter(v => v === null).length);
    row('No review at any time', arm => arm.pages.filter(v => v === null).length);
    row('False reviews', arm => arm.false_pages);
    row('Total SIM cost', arm => arm.cost);
  }

  // Group before rendering: neither policy gets an artificial lead on tied timestamps.
  function group(arms) {
    const groups = new Map();
    arms.forEach((arm, i) => {
      for (const event of arm.events) {
        if (!groups.has(event.t)) groups.set(event.t, [[], []]);
        groups.get(event.t)[i].push(event);
      }
    });
    return [...groups].sort(([a], [b]) => a - b);
  }

  function replay({benchmark, family, seed, arms}) {
    const frames = group(arms);
    const start = frames[0][0];
    const end = frames[frames.length - 1][0];
    const percent = t => `${100 * (t - start) / (end - start || 1)}%`;
    const seek = $('seek');
    seek.min = start;
    seek.max = end;
    seek.disabled = $('play').disabled = start === end;
    $('run').textContent = `${benchmark} / ${family} / Seed ${seed}`;
    $('start').textContent = seconds(start);
    $('end').textContent = seconds(end);

    const panels = arms.map((arm, i) => {
      const title = name(arm, i);
      add($('event-head'), 'th', title).scope = 'col';
      add($('result-head'), 'th', title).scope = 'col';
      const panel = add($('policies'), 'article');
      add(panel, 'h3', title);
      const latest = add(panel, 'p', '', 'latest');
      const cases = arm.eyes.map(() => add(panel, 'p', '', 'case'));
      const track = add($('tracks'), 'div', i ? 'B' : 'A', 'track');
      for (const {ev, t} of arm.events) add(track, 'i', '', ev).style.left = percent(t);
      return {title, latest, cases};
    });
    results(arms);

    const rows = frames.map(([t, groups]) => {
      const row = add($('events'), 'tr');
      const cell = add(row, 'th');
      cell.scope = 'row';
      const button = add(cell, 'button', t);
      button.setAttribute('aria-label', `Jump to ${seconds(t)}`);
      button.onclick = () => jump(t);
      for (const events of groups) {
        const column = add(row, 'td');
        if (!events.length) add(column, 'span', '—', 'mut');
        for (const event of events) add(column, 'p', describe(event), event.ev);
      }
      return row;
    });

    let time = start;
    let index = -1;
    let animation = null;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const scroll = $('events').closest('.scroll');

    function show(t) {
      time = t;
      seek.value = t;
      const display = Number(t.toFixed(3));
      $('clock').textContent = seconds(display);
      seek.setAttribute('aria-valuetext', `${display} seconds from first onset`);
      $('tracks').style.setProperty('--cursor', percent(t));
      let next = Math.max(index, 0);
      while (next > 0 && frames[next][0] > t) next--;
      while (next + 1 < frames.length && frames[next + 1][0] <= t) next++;
      if (next === index) return;
      rows[index]?.removeAttribute('aria-current');
      index = next;
      const row = rows[index];
      row.setAttribute('aria-current', 'time');
      const top = row.offsetTop - scroll.scrollTop;
      if (top < $('event-head').offsetHeight || top + row.offsetHeight > scroll.clientHeight) {
        scroll.scrollTop = row.offsetTop - $('event-head').offsetHeight;
      }

      panels.forEach(({latest, cases}, i) => {
        let last = index;
        while (last >= 0 && !frames[last][1][i].length) last--;
        latest.textContent = last < 0 ? 'No events yet' :
          `${seconds(frames[last][0])} · ${frames[last][1][i].map(describe).join(' / ')}`;
        cases.forEach((node, c) => {
          const seen = ev => arms[i].events.some(e => e.case === c + 1 && e.t <= t && e.ev === ev);
          const review = seen('ack') ? 'Acknowledged' : seen('page') ? 'Review sent' : '';
          const evidence = seen('eyes') ? (review ? 'Evidence' : 'Evidence only') : '';
          const status = [evidence, review].filter(Boolean).join(' · ');
          const empty = t === end ? 'No evidence or review recorded' : seen('onset') ? 'Open' : 'No onset recorded yet';
          node.textContent = `Case ${c + 1} / ${status || empty}`;
        });
      });
    }

    function pause() {
      cancelAnimationFrame(animation);
      animation = null;
      $('play').textContent = time === end ? 'Replay' : 'Play';
    }

    function jump(t) {
      show(t);
      pause();
      const updates = panels.map(p => `${p.title}: ${p.latest.textContent}`);
      $('status').textContent = `At ${$('clock').textContent}. ${updates.join('. ')}`;
    }

    function toggle() {
      if (animation !== null) return pause();
      if (time === end) show(start);
      $('play').textContent = 'Pause';
      $('status').textContent = '';
      let previous = performance.now();
      function tick(now) {
        const elapsed = Math.max(0, now - previous) / 1000;
        const t = Math.min(end, time + elapsed * Number($('rate').value));
        if (t === end) return jump(end);
        if (!reduced.matches || elapsed >= 1) {
          show(t);
          previous = now;
        }
        animation = requestAnimationFrame(tick);
      }
      animation = requestAnimationFrame(tick);
    }

    $('play').onclick = toggle;
    $('prev').onclick = () => jump(frames[Math.max(0, time > frames[index][0] ? index : index - 1)][0]);
    $('next').onclick = () => jump(frames[Math.min(index + 1, frames.length - 1)][0]);
    seek.onpointerdown = pause;
    seek.oninput = () => jump(seek.valueAsNumber);
    seek.onkeydown = event => {
      switch (event.key) {
        case 'ArrowLeft': case 'ArrowDown': $('prev').click(); break;
        case 'ArrowRight': case 'ArrowUp': $('next').click(); break;
        case 'Home': jump(start); break;
        case 'End': jump(end); break;
        case ' ': if (!event.repeat) toggle(); break;
        default: return;
      }
      event.preventDefault();
    };
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
    $('replay').hidden = false;
    show(start);
  }

  async function load() {
    $('status').textContent = 'Loading the recorded test…';
    try {
      const response = await fetch('./site-replay.json');
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!valid(data)) throw new Error();
      for (const arm of data.arms) arm.events.sort((a, b) => a.t - b.t);
      $('status').className = 'sr-only';
      $('status').textContent = '';
      replay(data);
    } catch {
      $('replay').hidden = true;
      $('status').className = '';
      $('status').textContent = 'Replay unavailable. The recorded SIM test is missing or could not be read. Reload to try again.';
    }
  }
  load();
})();
