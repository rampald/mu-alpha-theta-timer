/* Mu Alpha Theta Timer - timing core (no DOM). Works in browsers and in Node tests.
 * Merged base: t8327 core + t10046 (State Mental Math), t10562 (State Speed Math), t10633 (State Community Service Q&A).
 * t55502 (Dec 19 2026): short/full cue wording, ordinals, per-room notification choices,
 * visual-only cues, Ready/Begin lead-in of 0/3/5 seconds, cue changes while a clock runs.
 */
(function (root, factory) {
  const core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  else root.TimerCore = core;
})(globalThis, function () {
  'use strict';

  const stateRelays = 'state-2027-math-relays';
  const stateServiceQuestions = 'state-2027-community-service-qa';
  const titles = {
    team: 'Team', individual: 'Individual', hustle: 'Hustle', ciphering: 'Ciphering',
    relay: 'Relay', speed: 'Speed Math', mental: 'Mental Math', continuous: 'Continuous',
    custom: 'Custom',
    'state-2027-ciphering': 'State 2027 Ciphering (Review Candidate)',
    [stateRelays]: 'State 2027 Math Relays (Review Candidate)',
    'state-2027-mental-math': 'State 2027 Mental Math (Review Candidate)',
    'state-2027-speed-math': 'State 2027 Speed Math (Review Candidate)',
    [stateServiceQuestions]: 'State 2027 Community Service Q&A'
  };
  // Menu groups for the preset selector. Every id in titles appears exactly once.
  const groups = [
    ['Classic competition rounds', ['team', 'individual', 'ciphering', 'relay', 'hustle', 'speed', 'mental']],
    ['State 2027 (review candidates - verify before use)', ['state-2027-ciphering', stateRelays,
      'state-2027-mental-math', 'state-2027-speed-math', stateServiceQuestions]],
    ['Practice and custom', ['continuous', 'custom']]
  ];
  const profiles = {
    team:       { total: 240,   segment: 60,  questions: 15, unit: 'Minute', marks: [15] },
    individual: { total: 3600,                                            marks: [900, 300, 60] },
    hustle:     { total: 1500,  segment: 300,                unit: 'Round',  marks: [60, 15] },
    ciphering:  { total: 180,   segment: 60,  questions: 15, unit: 'Minute', marks: [15] },
    // Scoring-window landmarks only. No preset-specific warning or lead-in.
    'state-2027-ciphering': { total: 180, segment: 60, questions: 10, unit: 'Minute', marks: [] },
    // Practice plus nine counted slots. Submission landmarks are not cues.
    [stateRelays]: { total: 360, questions: 10, marks: [] },
    // Judges' two-minute Q&A after their own Start (t10633). No in-period warnings.
    [stateServiceQuestions]: { total: 120, marks: [] },
    relay:      { total: 360,   segment: 120, questions: 10, unit: 'Round',  marks: [15] },
    speed:      { total: 900,                                             marks: [60, 15] },
    // No configured interim warnings for this review preset (t10562).
    'state-2027-speed-math': { total: 900, marks: [] },
    mental:     { total: 480,                                             marks: [60, 15] },
    // One warning with 1:15 left (t10046).
    'state-2027-mental-math': { total: 480, marks: [75] },
    continuous: { total: 21600, segment: 60,                unit: 'Minute', marks: [15] }
  };

  // Time-left warnings a room can choose. 75 s exists for State Mental Math.
  const markList = [900, 600, 300, 180, 120, 75, 60, 30, 15];
  const markInfo = {
    900: ['Fifteen minutes', 'early', 'quarter', '15 min'],
    600: ['Ten minutes', 'early', 'quarter', '10 min'],
    300: ['Five minutes', 'notice', 'five', '5 min'],
    180: ['Three minutes', 'notice', 'five', '3 min'],
    120: ['Two minutes', 'notice', 'five', '2 min'],
    75: ['One minute fifteen seconds', 'notice', 'five', '1 min 15 s'],
    60: ['One minute', 'attention', 'minute', '1 min'],
    30: ['Thirty seconds', 'attention', 'minute', '30 s'],
    15: ['Fifteen seconds', 'urgent', 'seconds', '15 s']
  };
  const defaultCustom = { total: 600, marks: [300, 60, 15] };

  const small = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
    'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const cap = text => text.charAt(0).toUpperCase() + text.slice(1);
  function cardinal(n) {
    if (n < 20) return small[n];
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? '-' + small[n % 10] : '');
    return small[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' ' + cardinal(n % 100) : '');
  }
  const irregular = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
  // 2 -> "Second", 21 -> "Twenty-first", 360 -> "Three hundred sixtieth".
  function ordinal(n) {
    const words = cardinal(n);
    const [, head, last] = words.match(/^(.*?)([a-z]+)$/);
    const tail = irregular[last] || (last.endsWith('y') ? last.slice(0, -1) + 'ieth' : last + 'th');
    return cap(head + tail);
  }

  function cue(at, kind, label, stage, tone, key, full, audio) {
    return Object.freeze({ at, kind, label, stage, tone, key, full: full || label, audio: audio !== false });
  }

  function baseConfig(id, custom = defaultCustom) {
    if (!Object.hasOwn(titles, id)) throw new RangeError('Unknown timer');
    if (id === 'custom' && (!custom || !Number.isInteger(custom.total) || custom.total < 1 ||
      custom.total > 359999 || !Array.isArray(custom.marks))) {
      throw new RangeError('Set a time from 00:00:01 to 99:59:59.');
    }
    return id === 'custom'
      ? { total: custom.total, marks: markList.filter(mark => custom.marks.includes(mark)) }
      : profiles[id];
  }

  // Sensible defaults: the preset's own warnings, each boundary, and Time. Everything audio + visual.
  function defaultCues(id, custom = defaultCustom) {
    const config = baseConfig(id, custom);
    return { marks: [...config.marks], boundary: true, halfway: false, countdown: false, finish: true, visual: {} };
  }

  const cueKeys = () => ['begin', ...markList.map(m => 'm' + m), 'halfway', 'countdown', 'boundary', 'finish'];

  function normalizeCues(saved, id, custom) {
    const fallback = defaultCues(id, custom);
    if (!saved || typeof saved !== 'object') return fallback;
    const visual = {};
    if (saved.visual && typeof saved.visual === 'object') {
      for (const k of cueKeys()) if (saved.visual[k] === true) visual[k] = true;
    }
    const flag = (name) => typeof saved[name] === 'boolean' ? saved[name] : fallback[name];
    return {
      marks: Array.isArray(saved.marks) ? markList.filter(m => saved.marks.includes(m)) : fallback.marks,
      boundary: flag('boundary'), halfway: flag('halfway'), countdown: flag('countdown'), finish: flag('finish'),
      visual
    };
  }

  function makePreset(id, custom = defaultCustom, cues) {
    const config = baseConfig(id, custom);
    const opts = normalizeCues(cues, id, custom);
    const audible = key => !opts.visual[key];
    const segment = config.segment || config.total;
    const count = config.total / segment;
    const unit = config.unit;
    const schedule = [];
    for (let i = 0; i < count; i++) {
      const origin = i * segment;
      const items = [];
      if (i > 0 && opts.boundary) {
        const name = ordinal(i + 1) + ' ' + unit.toLowerCase();
        items.push(cue(origin, 'boundary', name, 'normal', 'boundary', 'boundary', name + ' begins.', audible('boundary')));
      }
      if (opts.halfway && segment >= 60 && segment % 2 === 0) {
        items.push(cue(origin + segment / 2, 'warning', 'Halfway', 'early', 'halfway', 'halfway', 'Halfway point.', audible('halfway')));
      }
      for (const mark of opts.marks) {
        if (mark < segment) {
          const [label, stage, tone] = markInfo[mark];
          items.push(cue(origin + segment - mark, 'warning', label, stage, tone, 'm' + mark, label + ' remaining.', audible('m' + mark)));
        }
      }
      if (opts.countdown && segment > 10) {
        for (let n = 10; n >= 1; n--) {
          const word = cap(cardinal(n));
          items.push(cue(origin + segment - n, 'countdown', word, 'urgent', 'tick', 'countdown', word, audible('countdown')));
        }
      }
      // Within a segment keep time order. Equal times: boundary first, then the most urgent warning wins last.
      items.sort((a, b) => a.at - b.at);
      schedule.push(...items);
    }
    // The finish cue always exists (the clock must end). Unchecking Time makes it silent.
    schedule.push(cue(config.total, 'finish', 'Time', 'finished', 'finish', 'finish', 'Time. Pencils down.',
      opts.finish && audible('finish')));
    return Object.freeze({
      id, title: titles[id], total: config.total, segment, count, unit,
      questions: config.questions || 0, schedule: Object.freeze(schedule),
      cues: Object.freeze({ ...opts, marks: Object.freeze([...opts.marks]), visual: Object.freeze({ ...opts.visual }) }),
      beginAudio: audible('begin')
    });
  }

  // Which options apply to a preset (a warning longer than a round cannot fire).
  function cueOptions(preset) {
    const seg = preset.segment;
    const unit = preset.unit ? preset.unit.toLowerCase() : 'run';
    const rows = [{ key: 'begin', label: 'Ready / Begin', always: true, applies: true }];
    for (const m of markList) rows.push({ key: 'm' + m, mark: m, label: markInfo[m][3], applies: m < seg,
      why: m < seg ? '' : 'longer than the ' + unit });
    rows.push({ key: 'halfway', label: 'Halfway', applies: seg >= 60 && seg % 2 === 0 });
    rows.push({ key: 'countdown', label: '10-second countdown', applies: seg > 10 });
    rows.push({ key: 'boundary', label: preset.unit ? 'Each ' + unit + ' (Second ' + unit + '...)' : 'Each ' + unit + ' boundary',
      applies: preset.count > 1, why: preset.count > 1 ? '' : 'one continuous clock' });
    rows.push({ key: 'finish', label: 'Time', applies: true });
    return rows;
  }

  function format(ms) {
    const seconds = Math.ceil(Math.max(0, ms) / 1000);
    const h = Math.floor(seconds / 3600);
    const m = Math.floor(seconds / 60) % 60;
    const s = String(seconds % 60).padStart(2, '0');
    return (h ? String(h) + ':' : '') + String(m).padStart(2, '0') + ':' + s;
  }

  const leadSeconds = value => value === true ? 3 : [3, 5].includes(value) ? value : 0;

  class Timer {
    constructor(preset) {
      this.preset = preset;
      this.reset();
    }

    reset() {
      this.question = 1;
      this.ready();
    }

    ready() {
      this.state = 'ready';
      this.deadline = null;
      this.held = 0;
      this.phase = null;
      this.cursor = 0;
      this.last = null;
      this.elapsed = 0;
      this.stage = 'normal';
      this.leadMs = 0;
      this.segIndex = 0;
    }

    // T2 (Astra B05, Carbon 14): every new minute or round starts clean, whether or not its boundary cue is
    // switched on. Without this an old "15 SEC" warning stayed on screen through the next minute.
    enterSegment(index) {
      if (index <= this.segIndex) return;
      this.segIndex = index;
      this.stage = 'normal';
      this.last = null;
    }

    // Change notification choices without touching the clock. Cues already passed stay passed.
    setPreset(preset) {
      if (preset.id !== this.preset.id || preset.total !== this.preset.total) throw new RangeError('Same timer only');
      this.preset = preset;
      if (this.state === 'ready') return;
      let cursor = 0;
      while (cursor < preset.schedule.length && preset.schedule[cursor].at * 1000 <= this.elapsed &&
        preset.schedule[cursor].kind !== 'finish') cursor++;
      if (this.state === 'finished') cursor = preset.schedule.length;
      this.cursor = cursor;
    }

    emit(event, scheduled, events) {
      const item = { ...event, scheduled };
      this.last = item;
      this.stage = item.stage;
      events.push(item);
    }

    begin(now, events) {
      this.state = 'running';
      this.deadline = now + this.preset.total * 1000;
      this.emit(cue(0, 'begin', 'Begin', 'normal', 'begin', 'begin', 'You may begin.', this.preset.beginAudio), now, events);
    }

    start(now, leadIn = false) {
      if (this.state !== 'ready') return [];
      const events = [];
      const seconds = leadSeconds(leadIn);
      if (seconds) {
        this.state = 'preparing';
        this.leadMs = seconds * 1000;
        this.deadline = now + this.leadMs;
        // T2 (Astra B02, Carbon 6): the cue is only "Ready." The question number stays on the screen counter;
        // "Question 15. Ready" was long enough to run into "Begin".
        this.emit(cue(0, 'ready', 'Ready', 'normal', 'ready', 'begin', 'Ready.', this.preset.beginAudio), now, events);
      } else this.begin(now, events);
      return events;
    }

    tick(now) {
      const events = [];
      if (this.state === 'preparing' && now >= this.deadline) this.begin(this.deadline, events);
      if (this.state !== 'running') return events;
      const { total, schedule } = this.preset;
      const origin = this.deadline - total * 1000;
      this.elapsed = Math.max(this.elapsed, Math.min(total * 1000, now - origin));
      const segMs = this.preset.segment * 1000;
      const lastSeg = this.preset.count - 1;
      while (this.cursor < schedule.length && schedule[this.cursor].at * 1000 <= this.elapsed) {
        const event = schedule[this.cursor++];
        this.enterSegment(Math.min(lastSeg, Math.floor(event.at * 1000 / segMs)));
        this.emit(event, origin + event.at * 1000, events);
      }
      this.enterSegment(Math.min(lastSeg, Math.floor(this.elapsed / segMs)));
      if (this.elapsed === total * 1000) this.state = 'finished';
      return events;
    }

    pause(now) {
      const events = this.tick(now);
      if (this.state === 'running' || this.state === 'preparing') {
        this.phase = this.state;
        this.held = this.state === 'running' ? this.preset.total * 1000 - this.elapsed : this.deadline - now;
        this.state = 'paused';
      }
      return events;
    }

    resume(now) {
      if (this.state !== 'paused') return;
      this.deadline = now + this.held;
      this.state = this.phase;
      this.phase = null;
    }

    stop(now) {
      const events = this.tick(now);
      if (this.preset.questions && this.state === 'paused' && this.phase === 'preparing') {
        this.ready();
      } else if (this.preset.questions && ['running', 'paused', 'preparing'].includes(this.state)) {
        if (this.state === 'preparing') this.ready();
        else {
          this.state = 'stopped';
          this.stage = 'normal';
          this.last = null;
        }
      }
      return events;
    }

    next() {
      if (['finished', 'stopped'].includes(this.state) && this.question < this.preset.questions) {
        this.question++;
        this.ready();
      }
    }

    redo() {
      if (['finished', 'stopped'].includes(this.state)) this.ready();
      else if (this.state === 'ready' && this.question > 1) {
        this.question--;
        this.ready();
      }
    }

    snapshot(now) {
      const p = this.preset;
      const elapsed = this.elapsed;
      const remaining = p.total * 1000 - elapsed;
      const index = Math.min(p.count - 1, Math.floor(elapsed / (p.segment * 1000)));
      const segmentRemaining = remaining === 0 ? 0 : p.segment * 1000 - (elapsed % (p.segment * 1000));
      const preparing = this.state === 'preparing' || (this.state === 'paused' && this.phase === 'preparing');
      return {
        state: this.state, last: this.last, stage: this.stage, question: this.question,
        segment: index + 1, remaining, segmentRemaining,
        progress: 1 - segmentRemaining / (p.segment * 1000),
        readyMs: preparing ? Math.max(0, this.state === 'paused' ? this.held : this.deadline - now) : 0,
        preparing,
        upcoming: ['stopped', 'finished'].includes(this.state) ? [] : p.schedule.slice(this.cursor, this.cursor + 4)
      };
    }
  }

  return Object.freeze({
    titles: Object.freeze(titles), groups, makePreset, defaultCustom, defaultCues, normalizeCues, cueOptions,
    markList, ordinal, cardinal, format, Timer
  });
});
