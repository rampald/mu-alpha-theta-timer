'use strict';
// t55502 core tests: wording, ordinals, Short/Full, presets (merged State presets), notifications, visual-only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const core = require(path.join(__dirname, '..', 'timer-core.js'));
const { Timer, makePreset, defaultCues, normalizeCues, cueOptions, titles, groups, ordinal, markList } = core;
const allIds = Object.keys(titles);

function run(preset, leadIn = 0, step = 250) {
  const t = new Timer(preset);
  const events = [...t.start(0, leadIn)];
  for (let now = step; t.state !== 'finished'; now += step) events.push(...t.tick(now));
  return events;
}

test('every round type is in the selector groups exactly once', () => {
  const listed = groups.flatMap(([, ids]) => ids);
  assert.deepEqual([...listed].sort(), [...allIds].sort());
  assert.equal(new Set(listed).size, listed.length);
  // t56703: Community Service Q&A removed; Tiebreaker and State Relays 2-minute rounds added.
  assert.equal(allIds.length, 15);
  assert.ok(!allIds.some(id => /community|service/i.test(id + titles[id])));
  for (const id of ['state-2027-mental-math', 'state-2027-speed-math', 'state-2027-math-relays-rounds', 'tiebreaker',
    'state-2027-math-relays', 'state-2027-ciphering', 'team', 'individual', 'hustle', 'ciphering', 'relay',
    'speed', 'mental', 'continuous', 'custom']) assert.ok(listed.includes(id), id);
});

test('no cue ever says "left", and no cue says "Get ready"', () => {
  for (const id of allIds) for (const lead of [0, 3, 5]) {
    const p = makePreset(id, undefined, { ...defaultCues(id), halfway: true, countdown: true, marks: markList });
    const words = p.schedule.flatMap(c => [c.label, c.full]);
    const t = new Timer(p);
    words.push(...t.start(0, lead).flatMap(c => [c.label, c.full]));
    for (const w of words) {
      assert.ok(!/\bleft\b/i.test(w), id + ': ' + w);
      assert.ok(!/get ready/i.test(w), id + ': ' + w);
      assert.ok(!/minute \d|round \d/i.test(w), 'ordinal words only: ' + w);
    }
  }
});

test('ordinals', () => {
  assert.equal(ordinal(1), 'First'); assert.equal(ordinal(2), 'Second'); assert.equal(ordinal(3), 'Third');
  assert.equal(ordinal(4), 'Fourth'); assert.equal(ordinal(5), 'Fifth'); assert.equal(ordinal(9), 'Ninth');
  assert.equal(ordinal(12), 'Twelfth'); assert.equal(ordinal(20), 'Twentieth'); assert.equal(ordinal(21), 'Twenty-first');
  assert.equal(ordinal(40), 'Fortieth'); assert.equal(ordinal(360), 'Three hundred sixtieth');
});

test('Team boundaries say "Second minute", "Third minute", "Fourth minute"', () => {
  const p = makePreset('team');
  const b = p.schedule.filter(c => c.kind === 'boundary');
  assert.deepEqual(b.map(c => c.label), ['Second minute', 'Third minute', 'Fourth minute']);
  assert.deepEqual(b.map(c => c.full), ['Second minute begins.', 'Third minute begins.', 'Fourth minute begins.']);
  const h = makePreset('hustle').schedule.filter(c => c.kind === 'boundary').map(c => c.label);
  assert.deepEqual(h, ['Second round', 'Third round', 'Fourth round', 'Fifth round']);
});

test('Short wording is the label; Full wording is the longer form', () => {
  const p = makePreset('individual');
  const w = p.schedule.filter(c => c.kind === 'warning');
  assert.deepEqual(w.map(c => c.label), ['Fifteen minutes', 'Five minutes', 'One minute']);
  assert.deepEqual(w.map(c => c.full), ['Fifteen minutes remaining.', 'Five minutes remaining.', 'One minute remaining.']);
  const fin = p.schedule.at(-1);
  assert.equal(fin.label, 'Time'); assert.equal(fin.full, 'Time. Pencils down.');
  const cust = makePreset('custom', { total: 600, marks: [300, 60, 15] }, { ...defaultCues('custom'), marks: [300, 60, 30, 15] });
  assert.deepEqual(cust.schedule.map(c => c.label), ['Five minutes', 'One minute', 'Thirty seconds', 'Fifteen seconds', 'Time']);
});

test('lead-in: off, 3 s, 5 s; Ready then Begin exactly at clock start', () => {
  for (const [lead, ms] of [[0, 0], [3, 3000], [5, 5000], [true, 3000]]) {
    const t = new Timer(makePreset('speed'));
    const first = t.start(1000, lead);
    if (!ms) { assert.equal(first[0].label, 'Begin'); assert.equal(first[0].full, 'You may begin.'); continue; }
    assert.equal(first[0].label, 'Ready'); assert.equal(first[0].full, 'Ready.');
    assert.equal(t.snapshot(1000).readyMs, ms);
    assert.deepEqual(t.tick(1000 + ms - 1), []);
    const begin = t.tick(1000 + ms);
    assert.equal(begin[0].label, 'Begin');
    assert.equal(begin[0].scheduled, 1000 + ms);
    assert.equal(t.snapshot(1000 + ms).remaining, 900000);
  }
  const q = new Timer(makePreset('team'));
  // T2: the cue is only "Ready" (the question number stays on screen), so it cannot run into "Begin".
  assert.equal(q.start(0, 3)[0].label, 'Ready');
  const r = new Timer(makePreset('state-2027-math-relays'));
  assert.equal(r.start(0, 3)[0].label, 'Ready');
});

test('State 2027 presets per Derek (t56703, Dec 19 5:20 PM)', () => {
  const mental = run(makePreset('state-2027-mental-math'));
  assert.deepEqual(mental.map(e => [e.kind, e.label, e.scheduled]), [
    ['begin', 'Begin', 0], ['warning', 'One minute', 420000], ['warning', 'Fifteen seconds', 465000], ['finish', 'Time', 480000]]);
  const speed = run(makePreset('state-2027-speed-math'));
  assert.deepEqual(speed.map(e => [e.kind, e.scheduled]), [['begin', 0], ['warning', 840000], ['warning', 885000], ['finish', 900000]]);
  const relays = makePreset('state-2027-math-relays');
  assert.equal(relays.total, 360); assert.equal(relays.questions, 10);
  assert.deepEqual(relays.schedule.map(c => c.kind), ['finish']);
  const cipher = makePreset('state-2027-ciphering');
  assert.deepEqual(cipher.schedule.map(c => c.label), ['Second minute', 'Third minute', 'Time']);
});

test('classic preset timings are unchanged', () => {
  const at = id => makePreset(id).schedule.map(c => c.at);
  assert.deepEqual(at('team'), [45, 60, 105, 120, 165, 180, 225, 240]);
  assert.deepEqual(at('individual'), [2700, 3300, 3540, 3600]);
  assert.deepEqual(at('hustle'), [240, 285, 300, 540, 585, 600, 840, 885, 900, 1140, 1185, 1200, 1440, 1485, 1500]);
  assert.deepEqual(at('ciphering'), [45, 60, 105, 120, 165, 180]);
  assert.deepEqual(at('relay'), [105, 120, 225, 240, 345, 360]);
  assert.deepEqual(at('speed'), [840, 885, 900]);
  assert.deepEqual(at('mental'), [420, 465, 480]);
  assert.equal(makePreset('continuous').schedule.length, 360 * 2);
});

test('default notifications per preset', () => {
  assert.deepEqual(defaultCues('team'), { marks: [15], boundary: true, halfway: false, countdown: false, finish: true, visual: {} });
  assert.deepEqual(defaultCues('individual').marks, [900, 300, 60]);
  assert.deepEqual(defaultCues('state-2027-mental-math').marks, [60, 15]);
  assert.deepEqual(defaultCues('state-2027-speed-math').marks, [60, 15]);
  assert.deepEqual(defaultCues('custom', { total: 900, marks: [60, 300] }).marks, [300, 60]);
});

test('notification options list covers the requested choices and marks what does not apply', () => {
  const rows = cueOptions(makePreset('individual'));
  const keys = rows.map(r => r.key);
  for (const k of ['begin', 'm900', 'm600', 'm300', 'm180', 'm120', 'm60', 'm30', 'm15', 'halfway', 'countdown', 'boundary', 'finish']) assert.ok(keys.includes(k), k);
  const team = cueOptions(makePreset('team'));
  assert.equal(team.find(r => r.key === 'm300').applies, false);
  assert.equal(team.find(r => r.key === 'm15').applies, true);
  assert.equal(team.find(r => r.key === 'boundary').applies, true);
  assert.equal(cueOptions(makePreset('speed')).find(r => r.key === 'boundary').applies, false);
});

test('chosen warnings, halfway and 10-second countdown are scheduled', () => {
  const p = makePreset('speed', undefined, { marks: [600, 300, 180, 120, 60, 30, 15], halfway: true, countdown: true, boundary: true, finish: true });
  const labels = p.schedule.map(c => c.label);
  assert.deepEqual(labels.slice(0, 9), ['Ten minutes', 'Halfway', 'Five minutes', 'Three minutes', 'Two minutes', 'One minute', 'Thirty seconds', 'Fifteen seconds', 'Ten']);
  assert.deepEqual(labels.slice(8), ['Ten', 'Nine', 'Eight', 'Seven', 'Six', 'Five', 'Four', 'Three', 'Two', 'One', 'Time']);
  assert.equal(p.schedule.find(c => c.label === 'Halfway').at, 450);
  assert.equal(p.schedule.find(c => c.label === 'One').at, 899);
});

test('visual only: the cue still exists (shown), only audio is off; no audio-only state exists', () => {
  const visual = { m60: true, finish: true, begin: true };
  const p = makePreset('speed', undefined, { ...defaultCues('speed'), visual });
  const m60 = p.schedule.find(c => c.key === 'm60');
  assert.equal(m60.audio, false); assert.equal(m60.label, 'One minute');
  assert.equal(p.schedule.find(c => c.key === 'm15').audio, true);
  assert.equal(p.schedule.at(-1).audio, false);
  const t = new Timer(p);
  assert.equal(t.start(0, 0)[0].audio, false);
  // Every cue object carries a visible label; there is no field that can suppress the visual.
  for (const id of allIds) for (const c of makePreset(id).schedule) {
    assert.ok(c.label && c.label.length > 0);
    assert.deepEqual(Object.keys(c).sort(), ['at', 'audio', 'full', 'key', 'kind', 'label', 'stage', 'tone']);
  }
  const n = normalizeCues({ marks: [60], visual: { m60: true, bogus: true, audioOnly: true } }, 'speed');
  assert.deepEqual(n.visual, { m60: true });
});

test('changing notifications while running applies only to cues not yet passed', () => {
  const p = makePreset('speed');
  const t = new Timer(p);
  t.start(0, 0);
  const fired = [...t.tick(850000)]; // One minute passed (840 s)
  assert.deepEqual(fired.map(e => e.label), ['One minute']);
  t.setPreset(makePreset('speed', undefined, { ...defaultCues('speed'), marks: [300, 60, 30, 15] }));
  const rest = [];
  for (let now = 851000; t.state !== 'finished'; now += 500) rest.push(...t.tick(now));
  assert.deepEqual(rest.map(e => e.label), ['Thirty seconds', 'Fifteen seconds', 'Time']);
  // Paused change
  const t2 = new Timer(makePreset('speed'));
  t2.start(0, 0); t2.tick(100000); t2.pause(100000);
  t2.setPreset(makePreset('speed', undefined, { ...defaultCues('speed'), marks: [600, 300] }));
  t2.resume(200000);
  const ev = [];
  for (let now = 200000; t2.state !== 'finished'; now += 1000) ev.push(...t2.tick(now));
  assert.deepEqual(ev.map(e => [e.label, e.scheduled]), [['Ten minutes', 400000], ['Five minutes', 700000], ['Time', 1000000]]);
  assert.throws(() => t2.setPreset(makePreset('mental')));
});

test('pause / resume and catch-up still settle each threshold once', () => {
  const t = new Timer(makePreset('team'));
  t.start(0, 0);
  t.tick(30000); t.pause(30000); t.resume(130000);
  const ev = t.tick(130000 + 215000);
  assert.deepEqual(ev.map(e => e.label), ['Fifteen seconds', 'Second minute', 'Fifteen seconds', 'Third minute', 'Fifteen seconds', 'Fourth minute', 'Fifteen seconds', 'Time']);
  assert.equal(t.state, 'finished');
});
