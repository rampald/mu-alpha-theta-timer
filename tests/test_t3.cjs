'use strict';
// t56703 T3 core tests: Derek's preset changes (Dec 19 5:20 PM), Tiebreaker, resume-after-reload save/restore.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const core = require(path.join(__dirname, '..', 'timer-core.js'));
const { Timer, makePreset, defaultCues, titles, groups, saveRun, restoreRun, isRelays, tiebreakSeconds, markList } = core;

function run(preset, leadIn = 0, step = 250) {
  const t = new Timer(preset);
  const events = [...t.start(0, leadIn)];
  for (let now = step; t.state !== 'finished'; now += step) events.push(...t.tick(now));
  return events;
}
const when = (id, custom) => makePreset(id, custom).schedule.map(c => [c.at, c.label]);

test('original presets are exactly the previous timer (team, individual, hustle, ciphering, relay, speed, mental)', () => {
  const shape = id => { const p = makePreset(id); return [p.total, p.segment, p.questions, [...p.cues.marks]]; };
  assert.deepEqual(shape('team'), [240, 60, 15, [15]]);
  assert.deepEqual(shape('individual'), [3600, 3600, 0, [900, 300, 60]]);
  assert.deepEqual(shape('hustle'), [1500, 300, 0, [60, 15]]);
  assert.deepEqual(shape('ciphering'), [180, 60, 15, [15]]);
  assert.deepEqual(shape('relay'), [360, 120, 10, [15]]);
  assert.deepEqual(shape('speed'), [900, 900, 0, [60, 15]]);
  assert.deepEqual(shape('mental'), [480, 480, 0, [60, 15]]);
});

test('State Speed Math = 900 s with 1 min + 15 s; State Mental Math = 480 s with 1 min + 15 s (no lone 1:15)', () => {
  assert.deepEqual(when('state-2027-speed-math'), [[840, 'One minute'], [885, 'Fifteen seconds'], [900, 'Time']]);
  assert.deepEqual(when('state-2027-mental-math'), [[420, 'One minute'], [465, 'Fifteen seconds'], [480, 'Time']]);
  assert.deepEqual(when('state-2027-speed-math'), when('speed'));
  assert.deepEqual(when('state-2027-mental-math'), when('mental'));
  assert.ok(!markList.includes(75), '1:15 warning removed');
});

test('State Math Relays: 6 min / 10 slots unchanged; 2-minute-round option with a 15-second warning', () => {
  const plain = makePreset('state-2027-math-relays');
  assert.deepEqual([plain.total, plain.questions, plain.count], [360, 10, 1]);
  assert.deepEqual(plain.schedule.map(c => c.kind), ['finish']);
  const rounds = makePreset('state-2027-math-relays-rounds');
  assert.deepEqual([rounds.total, rounds.questions, rounds.segment, rounds.count, rounds.unit], [360, 10, 120, 3, 'Round']);
  assert.deepEqual(rounds.schedule.map(c => [c.at, c.label]), [[105, 'Fifteen seconds'], [120, 'Second round'], [225, 'Fifteen seconds'],
    [240, 'Third round'], [345, 'Fifteen seconds'], [360, 'Time']]);
  assert.ok(isRelays('state-2027-math-relays') && isRelays('state-2027-math-relays-rounds') && !isRelays('relay'));
  assert.ok(groups.some(([, ids]) => ids.includes('state-2027-math-relays-rounds')));
});

test('Community Service Q&A is gone (no preset, no group entry, no title)', () => {
  assert.ok(!Object.keys(titles).some(id => /community|service/i.test(id)));
  assert.ok(!Object.values(titles).some(t => /community|service/i.test(t)));
  assert.ok(!groups.flatMap(([label, ids]) => [label, ...ids]).some(x => /community|service/i.test(x)));
  assert.throws(() => makePreset('state-2027-community-service-qa'));
});

test('State Ciphering unchanged', () => {
  assert.deepEqual(when('state-2027-ciphering'), [[60, 'Second minute'], [120, 'Third minute'], [180, 'Time']]);
  assert.equal(makePreset('state-2027-ciphering').questions, 10);
});

test('Tiebreaker: default 1 minute, editable 10 s to 60 min, Ready/Begin lead-in, 15-second warning, Time', () => {
  assert.deepEqual(when('tiebreaker'), [[45, 'Fifteen seconds'], [60, 'Time']]);
  assert.deepEqual(when('tiebreaker', { tiebreak: 90 }), [[75, 'Fifteen seconds'], [90, 'Time']]);
  assert.deepEqual(when('tiebreaker', { tiebreak: 10 }), [[10, 'Time']]);
  assert.equal(makePreset('tiebreaker', { tiebreak: 5 }).total, 60);
  assert.equal(makePreset('tiebreaker', { tiebreak: 3601 }).total, 60);
  assert.equal(tiebreakSeconds(1.5), 60);
  assert.deepEqual(defaultCues('tiebreaker').marks, [15]);
  const events = run(makePreset('tiebreaker'), 3);
  assert.deepEqual(events.map(e => [e.label, e.scheduled]), [['Ready', 0], ['Begin', 3000], ['Fifteen seconds', 48000], ['Time', 63000]]);
});

// ---------- resume after reload ----------
// mono = the page's steady clock, wall = Date.now(). After a "reload" the steady clock restarts near zero.
function reload(t, mono, wall, newMono, newWall, preset = t.preset) {
  const data = JSON.parse(JSON.stringify(saveRun(t, mono, wall)));
  const fresh = new Timer(preset);
  const ok = restoreRun(fresh, data, newMono, newWall);
  return [fresh, ok];
}

test('resume: a running room comes back with the same clock (anchored to wall time) and no cue fired twice', () => {
  const t = new Timer(makePreset('team'));
  t.start(1000, 0);
  const fired = t.tick(1000 + 45_500).map(e => e.label);
  assert.deepEqual(fired, ['Fifteen seconds']);
  // Reload 2 s later: steady clock restarted at 50, wall clock moved on by 2 s.
  const [r, ok] = reload(t, 1000 + 45_500, 1_800_000_045_500, 50, 1_800_000_047_500);
  assert.ok(ok);
  assert.equal(r.state, 'running');
  assert.equal(r.question, 1);
  assert.deepEqual(r.tick(50).map(e => e.label), [], 'no cue fired again');
  assert.equal(r.snapshot(50).segmentRemaining, 12_500);
  assert.equal(r.stage, 'urgent');
  assert.deepEqual(r.tick(50 + 12_500).map(e => e.label), ['Second minute']);
});

test('resume: paused, Ready countdown, finished, stopped and a later question all come back as they were', () => {
  const p = makePreset('team');
  const a = new Timer(p); a.start(0, 0); a.tick(20_000); a.pause(20_000);
  const [ra] = reload(a, 25_000, 9e12, 0, 9e12 + 999_999);
  assert.equal(ra.state, 'paused'); assert.equal(ra.snapshot(0).segmentRemaining, 40_000);
  ra.resume(100); assert.equal(ra.tick(100 + 40_000).map(e => e.label).join(), 'Fifteen seconds,Second minute');

  const b = new Timer(p); b.start(0, 3);
  const [rb] = reload(b, 1000, 5e12, 0, 5e12 + 500);
  assert.equal(rb.state, 'preparing'); assert.equal(rb.snapshot(0).readyMs, 1500);
  assert.deepEqual(rb.tick(1500).map(e => e.label), ['Begin']);

  const c = new Timer(p); c.start(0, 0); c.tick(240_000);
  const [rc] = reload(c, 240_000, 5e12, 0, 5e12);
  assert.equal(rc.state, 'finished'); assert.deepEqual(rc.tick(10).map(e => e.label), []);

  const d = new Timer(p); d.start(0, 0); d.tick(30_000); d.stop(30_000); d.next();
  const [rd] = reload(d, 30_000, 5e12, 0, 5e12);
  assert.equal(rd.state, 'ready'); assert.equal(rd.question, 2);

  const e = new Timer(p); e.start(0, 0); e.tick(10_000); e.stop(10_000);
  const [re] = reload(e, 10_000, 5e12, 0, 5e12);
  assert.equal(re.state, 'stopped'); assert.equal(re.question, 1);
});

test('resume: time that passed while the page was closed counts; old cues are consumed, not replayed', () => {
  const t = new Timer(makePreset('mental'));
  t.start(0, 0); t.tick(100_000);
  const [r] = reload(t, 100_000, 7e12, 0, 7e12 + 600_000);
  const due = r.tick(0);
  assert.equal(r.state, 'finished');
  assert.deepEqual(due.map(e => e.label), ['One minute', 'Fifteen seconds', 'Time']);
  assert.equal(due.at(-1).scheduled, -220_000, 'Time is 220 s in the past, so the app will not speak it');
});

test('resume: data that does not fit is refused and the room starts fresh', () => {
  const t = new Timer(makePreset('team')); t.start(0, 0); t.tick(5000);
  const data = saveRun(t, 5000, 1e12);
  const bad = [
    null, 'x', { ...data, v: 2 }, { ...data, id: 'individual' }, { ...data, total: 999 }, { ...data, state: 'flying' },
    { ...data, question: 0 }, { ...data, question: 16 }, { ...data, elapsed: -1 }, { ...data, cursor: 999 },
    { ...data, deadlineWall: 'soon' }, { ...data, state: 'paused', phase: 'nope', held: 1 }
  ];
  for (const b of bad) {
    const fresh = new Timer(makePreset('team'));
    assert.equal(restoreRun(fresh, b, 0, 1e12), false, JSON.stringify(b)?.slice(0, 80));
    assert.equal(fresh.state, 'ready');
  }
});

test('resume: cue choices changed since the save -> cues before the saved reading count as done', () => {
  const t = new Timer(makePreset('team')); t.start(0, 0); t.tick(50_000);
  const data = saveRun(t, 50_000, 1e12);
  const more = makePreset('team', undefined, { ...defaultCues('team'), marks: [30, 15] });
  const r = new Timer(more);
  assert.ok(restoreRun(r, data, 50_000, 1e12));
  assert.deepEqual(r.tick(50_001).map(e => e.label), []);
  assert.deepEqual(r.tick(60_000).map(e => e.label), ['Second minute']);
});
