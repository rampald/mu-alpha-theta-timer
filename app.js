'use strict';
/* Mu Alpha Theta Timer - app.
 * Merged base (t55502): t9130 app + t9938 held-Enter + t10532 double-click Start guard + t10645 paused warning
 * and accessible room names (these already include t1876 sound guard and t2066 wake-lock fixes).
 * t55502 adds: room rename / delete, per-room notifications (audio + visual or visual only), audio options
 * (voice on by default, female voice, Short/Full wording, sound styles, previews), Ready/Begin lead-in.
 */

(() => {
  const { titles, groups, defaultCustom, defaultCues, normalizeCues, cueOptions, makePreset, format, Timer,
    saveRun, restoreRun, isRelays, stateRelayRounds, tiebreakSeconds, tiebreakDefault } = TimerCore;
  const $ = id => document.getElementById(id);
  const channelName = 'mat-timer-projector';
  const channelQuiet = 4000; // ms without news before a projector window listens to another control window
  // t56703: the pop-out projector window runs this same page with ?view=projector. It owns no clock: it only
  // draws what the control window sends, so closing it can never stop or change a round.
  let viewParam = '';
  try { viewParam = new URLSearchParams(location.search).get('view') || ''; } catch { /* No query string support. */ }
  if (viewParam === 'projector') { projectorView(); return; }
  const key = 'famat-mat-timer-v2';
  const oldKey = 'famat-mat-timer-v1';
  const maxRooms = 6;
  const relayMinutes = [2, 4, 6];
  // State Relays slots are "Practice, Round 1..9"; in the 2-minute-round version the clock's own units are
  // rounds, so the slots are called "Relay 1..9" there to keep the two apart.
  const slotWord = id => id === stateRelayRounds ? 'Relay' : 'Round';
  // T2 (Astra B07, Carbon 2): rounds run on a steady clock. Changing the computer's date or a network time
  // sync must not add or remove working time. Date.now() is only sampled to notice a sleeping device.
  const perf = typeof performance === 'object' && typeof performance.now === 'function' ? performance : null;
  const monoBase = Date.now() - (perf ? perf.now() : 0);
  let monoShift = 0;
  let lastRel = 0;
  let savedRel = 0; // how far the computer's clock was from the steady clock at the last save
  let clockNotice = null;
  let missed = null;
  let storageOk = true;
  let leaving = false;
  // 'waiting' until this tab is known to be the only control tab, 'held' while it is, 'shared' in a browser
  // that cannot tell, 'standby' when another tab runs the clocks.
  let control = 'shared';
  let otherTab = false;
  const now = () => perf ? monoBase + perf.now() + monoShift : Date.now();
  const models = new Map();
  const designs = ['scoreboard', 'chalk', 'swiss', 'classic'];
  const mineKey = 'famat-mat-timer-mydefaults';
  const legacyMarks = [900, 300, 60, 15];
  // Profiles (Derek, Dec 19): Recommended, Legacy (original MAO Timers), My defaults.
  const PROFILES = {
    recommended: { voice: true, cueStyle: 'short', leadIn: 3, sound: 'chime', colorblind: false, theme: 'scoreboard', tiebreak: tiebreakDefault },
    legacy: { voice: true, cueStyle: 'short', leadIn: 3, sound: 'beep', colorblind: false, theme: 'classic', tiebreak: tiebreakDefault }
  };
  const profileKeys = ['voice', 'voiceURI', 'cueStyle', 'leadIn', 'sound', 'colorblind', 'theme', 'contrast', 'volume', 'wake', 'tiebreak'];
  let myDefaults = null;
  try { myDefaults = JSON.parse(localStorage.getItem(mineKey)); } catch { /* Storage is optional. */ }
  // t56703 (review S1): choices saved by earlier builds still hold the old State Speed (no warnings) and State
  // Mental (1:15) defaults. In saves from before this build (no cuesV 3) those two get Derek's new
  // 1 min + 15 s warnings; every other choice in them (Visual only, a silent Time, extra warnings) is kept.
  const cuesVersion = 3;
  function migrateCues(cues, version) {
    if (!cues || typeof cues !== 'object') return cues;
    const out = { ...cues };
    for (const id of ['state-2027-mental-math', 'state-2027-speed-math']) {
      const old = out[id];
      if (!old || typeof old !== 'object') continue;
      const marks = Array.isArray(old.marks) ? old.marks : [];
      if (version === cuesVersion && !marks.includes(75)) continue;
      const { m75, ...visual } = old.visual && typeof old.visual === 'object' ? old.visual : {};
      if (m75 === true) visual.m60 = visual.m15 = true; // 1:15 was Visual only, so its replacements are too.
      out[id] = { ...old, marks: [...new Set([...marks.filter(m => m !== 75), 60, 15])], visual };
    }
    return out;
  }
  if (myDefaults && typeof myDefaults === 'object') myDefaults.cues = migrateCues(myDefaults.cues, myDefaults.cuesV);
  let nextRoomId = 1;
  const saneCustom = value => {
    try { makePreset('custom', value); return { total: value.total, marks: [...value.marks] }; }
    catch { return { total: defaultCustom.total, marks: [...defaultCustom.marks] }; }
  };

  // Notification choices a room starts with, from the chosen profile.
  function cuesForNewRoom(id, custom, profile = settings.profile) {
    if (profile === 'mine' && myDefaults?.cues?.[id]) return normalizeCues(myDefaults.cues[id], id, custom);
    const cues = defaultCues(id, custom);
    // T2 (Astra B18, review m3): Legacy = the original MAO Timers' four warnings (15 min, 5 min, 1 min, 15 s),
    // each one wherever it fits the round. State 2027 presets are not in the original and keep their own.
    if (profile === 'legacy' && !id.startsWith('state-')) {
      const segment = makePreset(id, cfgFor(custom, id), cues).segment;
      cues.marks = legacyMarks.filter(m => m < segment);
    }
    return cues;
  }

  function readSettings() {
    let saved = null;
    let old = null;
    try { saved = JSON.parse(localStorage.getItem(key)); } catch { /* Storage is optional. */ }
    if (!saved) { try { old = JSON.parse(localStorage.getItem(oldKey)); } catch { /* Storage is optional. */ } }
    const src = saved || old || {};
    // Looks: scoreboard (default) / chalk / swiss / classic. Old v1 themes map across; v1 'contrast' becomes the toggle.
    const theme = designs.includes(src.theme) ? src.theme : src.theme === 'light' ? 'swiss' : 'scoreboard';
    let colorblind = saved?.colorblind === true;
    try {
      const flag = new URLSearchParams(location.search).get('colorblind');
      if (flag === '1' || flag === 'true') colorblind = true;
      else if (flag === '0' || flag === 'false') colorblind = false;
    } catch { /* No query string support. */ }
    return {
      theme, contrast: saved ? saved.contrast === true : src.theme === 'contrast', colorblind,
      profile: ['recommended', 'legacy', 'mine'].includes(saved?.profile) ? saved.profile : 'recommended',
      volume: Number.isFinite(src.volume) ? Math.max(0, Math.min(100, src.volume)) : 75,
      // Voice cues are ON by default (Derek, Dec 19). Only a v2 save can turn them off.
      voice: saved ? saved.voice !== false : true,
      voiceURI: typeof src.voiceURI === 'string' ? src.voiceURI : '',
      cueStyle: src.cueStyle === 'full' ? 'full' : 'short',
      sound: ['chime', 'bell', 'beep', 'none'].includes(src.sound) ? src.sound : 'chime',
      leadIn: saved ? ([0, 3, 5].includes(saved.leadIn) ? saved.leadIn : 3) : 3,
      wake: src.wake !== false, muted: src.muted === true,
      tiebreak: tiebreakSeconds(src.tiebreak),
      activeRoom: Number.isInteger(src.activeRoom) ? src.activeRoom : 0,
      cuesV: saved?.cuesV,
      rooms: Array.isArray(src.rooms) ? src.rooms.slice(0, maxRooms) : [{ id: 'team' }]
    };
  }

  const settings = readSettings();
  let active = 1;
  let renderedTimer = null;
  let renderedPause = null;
  let renderedStop = null;
  let currentTest = null;
  let queueKey = '';
  let notifyKey = '';
  let pendingConfirm = null;
  let endContext = 0;
  let installPrompt = null;
  let wakeAttempt = null;
  let audioDelivery = 0;
  let pendingCue = null;
  let sampleOwnsAudio = false;
  let bannerTimer = null;
  let lastVisual = null;
  const cueLog = [];
  // t56703: cues that happened while this page was hidden, shown to the proctor on return.
  let awayLog = [];
  let returning = false; // true while the first beat after a hidden spell settles what came due meanwhile
  let awayNote = null;
  let resumeNote = null;
  let popup = null;
  let popupHeard = 0;
  let popKey = '';
  let cueSeq = 0;
  let cueHold = 0;
  const audio = new RoomAudio(renderAudio);
  // The tiebreaker's length lives in settings (and My defaults); a running tiebreaker keeps its own length.
  const cfgFor = (custom, id, keepTotal) => id === 'tiebreaker' ? { ...custom, tiebreak: keepTotal ?? settings.tiebreak } : custom;
  const keepFor = timer => timer.preset.id === 'tiebreaker' ? timer.preset.total : undefined;

  const cleanName = (value, fallback) => {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    return text || fallback;
  };

  // T2 (Astra B16): the lowest "Room N" nobody is using, so delete-then-add never makes two "Room 3".
  function freeRoomName() {
    const used = new Set(Array.from(models.values(), entry => entry.name.toLowerCase()));
    let n = 1;
    while (used.has('room ' + n)) n++;
    return 'Room ' + n;
  }

  function addRoom(saved = {}) {
    if (models.size >= maxRooms) return;
    const id = Object.hasOwn(titles, saved?.id) ? saved.id : 'team';
    const custom = saneCustom(saved?.custom);
    const number = nextRoomId++;
    const name = cleanName(saved?.name, freeRoomName());
    const cuesBy = {};
    if (saved?.cues && typeof saved.cues === 'object') {
      for (const [preset, cues] of Object.entries(migrateCues(saved.cues, settings.cuesV))) {
        if (Object.hasOwn(titles, preset)) cuesBy[preset] = normalizeCues(cues, preset, custom);
      }
    }
    const tile = document.createElement('div');
    tile.className = 'room-tile';
    tile.dataset.room = String(number);
    const head = document.createElement('div');
    head.className = 'room-head';
    const label = document.createElement('button');
    label.type = 'button';
    label.className = 'room-label';
    label.id = 'timer-room-name-' + number;
    label.title = 'Click to rename';
    label.textContent = name;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'room-x';
    remove.textContent = '\u00d7';
    remove.setAttribute('aria-label', 'Delete ' + name);
    remove.title = 'Delete this room';
    head.append(label, remove);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'room';
    button.setAttribute('aria-labelledby', label.id);
    const digits = document.createElement('span');
    digits.className = 'room-time';
    // Only these miniature digits are visual-only. The main clock remains a timer.
    digits.setAttribute('aria-hidden', 'true');
    const line = document.createElement('small');
    const audioScope = document.createElement('small');
    const description = document.createElement('span');
    description.id = 'timer-room-description-' + number;
    description.hidden = true;
    button.setAttribute('aria-describedby', description.id);
    button.append(digits, line, audioScope, description);
    button.addEventListener('click', () => selectRoom(number));
    label.addEventListener('click', () => { selectRoom(number); editName(number); });
    remove.addEventListener('click', () => deleteRoom(number));
    tile.append(head, button);
    $('rooms').append(tile);
    const cues = cuesBy[id] || cuesForNewRoom(id, custom);
    cuesBy[id] = cues;
    const run = saved?.run;
    const keep = id === 'tiebreaker' && run && Number.isInteger(run.total) ? tiebreakSeconds(run.total) : undefined;
    const timer = new Timer(makePreset(id, cfgFor(custom, id, keep), cues));
    // t56703: resume after reload. The saved run goes back exactly as it was (clock anchored to wall time,
    // cues already fired stay fired).
    let resumed = false;
    try { resumed = Boolean(run) && restoreRun(timer, run, now(), Date.now()) && (timer.state !== 'ready' || timer.question > 1); }
    catch { timer.reset(); }
    models.set(number, { timer, custom, cuesBy, name, tile, label, remove,
      button, digits, line, audioScope, description, resumed });
    return number;
  }

  const resumedAt = now();
  for (const saved of settings.rooms) addRoom(saved);
  if (!models.size) addRoom();
  settings.cuesV = cuesVersion; // every room's choices are now in this build's form
  active = Array.from(models.keys())[settings.activeRoom] ?? models.keys().next().value;
  {
    const back = Array.from(models.values()).filter(entry => entry.resumed);
    if (back.length) {
      const what = entry => {
        const t = entry.timer;
        const s = t.snapshot(resumedAt);
        const q = t.preset.questions ? ' (question ' + t.question + ' of ' + t.preset.questions + ')' : '';
        const over = t.state === 'running' && t.deadline <= resumedAt;
        const state = over ? 'past its end (it ended while the page was closed)' : s.preparing && t.state !== 'paused' ? 'in its Ready countdown' : ({ running: 'running', paused: 'paused',
          stopped: 'ended early', finished: 'at Time', ready: 'ready' })[t.state];
        return entry.name + ' ' + state + q;
      };
      resumeNote = 'Resumed after reload: ' + back.map(what).join('; ') + '. Clocks kept counting from where they were; no cue was repeated.';
    }
  }
  // Every round type, grouped so the list is easy to scan.
  for (const [groupLabel, ids] of groups) {
    const group = document.createElement('optgroup');
    group.label = groupLabel;
    for (const id of ids) group.append(new Option(titles[id].replace(' (Review Candidate)', ''), id));
    $('preset').append(group);
  }

  function saveSettings() {
    // An import has already written the new settings and the page is reloading: write nothing over them.
    // Only the control tab writes: a second tab must never replace the running round with its own copy.
    if (leaving || control === 'waiting' || control === 'standby') return storageOk;
    const time = now();
    const wall = Date.now();
    if (perf) savedRel = wall - (monoBase + perf.now());
    // t56703: each room's run (round, running/paused, clock anchored to wall time, cues already fired).
    const rooms = Array.from(models.values(), ({ timer, custom, name, cuesBy }) => ({ id: timer.preset.id, custom, name, cues: cuesBy,
      run: saveRun(timer, time, wall) }));
    const activeRoom = Array.from(models.keys()).indexOf(active);
    // T2 (Astra B20): remember whether saving worked, so the screen never says "Saved" when it was not.
    try { localStorage.setItem(key, JSON.stringify({ ...settings, cuesV: cuesVersion, activeRoom, rooms })); storageOk = true; }
    catch { storageOk = false; /* Continue without storage: settings last for this session only. */ }
    return storageOk;
  }

  const setText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const room = () => models.get(active);
  const live = snapshot => ['preparing', 'running', 'paused'].includes(snapshot.state);
  const busy = timer => ['preparing', 'running'].includes(timer.state);
  const ownsPause = (owner, timer) => owner?.timer === timer && owner.number === active &&
    owner.question === timer.question && owner.context === endContext;
  const useDuration = seconds => format(seconds * 1000);
  const shouldHold = () => control !== 'standby' && settings.wake && document.visibilityState === 'visible' &&
    Array.from(models.values()).some(({ timer }) => busy(timer));
  const restartClass = (el, name) => { el.classList.remove(name); void el.offsetWidth; el.classList.add(name); };

  function renderSoundTest() {
    const state = room().timer.state;
    const blocked = live(room().timer);
    const reason = { preparing: 'a countdown', running: 'a running timer', paused: 'a paused timer' }[state];
    const label = settings.muted || !settings.volume ? 'Muted' :
      audio.error || (audio.ready ? 'Browser audio ready' : 'Tap to enable');
    const detail = blocked ? 'Test sound unavailable during ' + reason + '.' : currentTest?.status;
    $('test-sound').disabled = blocked;
    setText($('audio-status'), detail ? label + ' \u00b7 ' + detail : label);
  }

  function voiceSummary() {
    const voice = audio.pickVoice();
    return voice ? voice.name : 'no voice installed';
  }

  function renderVoicePicker() {
    const pick = $('voice-pick');
    const voices = audio.voices().slice().sort((a, b) =>
      (/^en/i.test(b.lang) - /^en/i.test(a.lang)) || a.name.localeCompare(b.name));
    const wanted = ['', ...voices.map(v => v.voiceURI)].join('|');
    if (pick.dataset.list !== wanted) {
      pick.dataset.list = wanted;
      const auto = new Option('Automatic (best female voice)', '');
      pick.replaceChildren(auto, ...voices.map(v => new Option(v.name + ' (' + v.lang + ')', v.voiceURI)));
    }
    pick.value = voices.some(v => v.voiceURI === settings.voiceURI) ? settings.voiceURI : '';
    pick.disabled = !settings.voice;
    $('preview-voice').disabled = !settings.voice;
  }

  function renderAudio() {
    renderSoundTest();
    $('mute').textContent = settings.muted ? 'Unmute' : 'Mute';
    $('mute').setAttribute('aria-pressed', String(settings.muted));
    setText($('audio-summary'), (settings.voice ? 'Voice on (' + voiceSummary() + ')' : 'Voice off') + ' \u00b7 ' +
      (settings.cueStyle === 'full' ? 'Full cues' : 'Short cues') + ' \u00b7 ' + SOUND_STYLES[settings.sound]);
    if ($('audio-options').open) {
      renderVoicePicker();
      setText($('voice-status'), !settings.voice ? 'Voice cues are off. Tones and on-screen cues still work.' :
        audio.voices().length ? 'Speaking with: ' + voiceSummary() + '.' :
        'No installed voice found yet. Tones and on-screen cues still work.');
    }
  }

  function cancelSound() {
    audioDelivery++;
    pendingCue = null;
    currentTest = null;
    sampleOwnsAudio = false;
    audio.cancel();
  }

  function retireSoundTest() {
    currentTest = null;
    if (!sampleOwnsAudio) return;
    sampleOwnsAudio = false;
    audio.cancel();
  }

  function timerCueHasChannel() {
    // A finish cue may still own the channel after the clock is no longer live.
    return pendingCue !== null || (!sampleOwnsAudio &&
      (audio.nodes.size || audio.speechTimer !== null ||
       window.speechSynthesis?.speaking || window.speechSynthesis?.pending));
  }

  function applySettings() {
    const root = document.documentElement;
    // data-theme keeps the merged base palette (dark / light / contrast); data-design adds the chosen look.
    root.dataset.theme = settings.contrast ? 'contrast' : ['swiss', 'classic'].includes(settings.theme) ? 'light' : 'dark';
    root.dataset.design = settings.theme;
    root.dataset.contrast = String(settings.contrast);
    root.dataset.colorblind = String(settings.colorblind);
    $('theme').value = settings.theme;
    $('contrast').checked = settings.contrast;
    $('colorblind-check').checked = settings.colorblind;
    $('colorblind').setAttribute('aria-pressed', String(settings.colorblind));
    setText($('colorblind'), 'Colorblind: ' + (settings.colorblind ? 'On' : 'Off'));
    for (const radio of document.querySelectorAll('[name=profile]')) radio.checked = radio.value === settings.profile;
    $('profile-mine').disabled = !myDefaults;
    setText($('mine-status'), myDefaults ? '(saved ' + String(myDefaults.saved || '').slice(0, 10) + ')' : '(none saved yet)');
    $('volume').value = String(settings.volume);
    $('volume-value').textContent = settings.volume + '%';
    $('voice').checked = settings.voice;
    $('lead-in').value = String(settings.leadIn);
    $('wake').checked = settings.wake;
    $('cue-short').checked = settings.cueStyle !== 'full';
    $('cue-full').checked = settings.cueStyle === 'full';
    $('sound-style').value = settings.sound;
    if (document.activeElement?.id !== 'tiebreak-min' && document.activeElement?.id !== 'tiebreak-sec') {
      $('tiebreak-min').value = String(Math.floor(settings.tiebreak / 60));
      $('tiebreak-sec').value = String(settings.tiebreak % 60);
    }
    if (audio.voice && !settings.voice) cancelSound();
    audio.volume = settings.volume / 100;
    audio.muted = settings.muted;
    audio.voice = settings.voice;
    audio.voiceURI = settings.voiceURI;
    audio.style = settings.sound;
    audio.applyVolume();
    renderAudio();
  }

  function flash() {
    const el = $('caption');
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }

  // ---------- Cues: the screen and the speaker ----------
  // Derek's rule (clarified Dec 19, 5:10 PM): "you shouldnt be able to select sound only and visual alerts
  // should automatically occur". So every cue is shown automatically, and its sound ALWAYS plays (unless the
  // proctor chose Visual only for it): also when the tab is hidden, the page is scrolled, or a dialog is open.
  // If the strip on the stage is scrolled away or behind a dialog, the same cue is shown in a strip fixed to
  // the top of the window. While the page is hidden, the tab title shows the cue, and on return the proctor
  // is shown what happened while away. There is no sound-only option anywhere.
  const toast = document.createElement('div');
  toast.id = 'cue-toast';
  toast.className = 'cue-toast';
  toast.setAttribute('aria-hidden', 'true');
  let toastTimer = null;
  const tileTimers = new Map();
  const baseTitle = document.title;

  function onScreen(el) {
    if (!el || !el.isConnected || document.visibilityState !== 'visible') return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.top < 0 || r.left < 0 ||
      r.bottom > window.innerHeight || r.right > window.innerWidth) return false;
    const style = getComputedStyle(el);
    if (style.visibility !== 'visible' || style.display === 'none') return false;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return Boolean(hit && (hit === el || el.contains(hit)));
  }

  // T2 (Astra B06): a cue strip belongs to one room and one run. Switching room, Next, Redo, Reset, a new
  // round type or deleting the room takes it down at once.
  function hideCue() {
    clearTimeout(bannerTimer);
    clearTimeout(toastTimer);
    $('cue-banner').classList.remove('show');
    toast.classList.remove('show');
    lastVisual = null;
  }

  const isAway = () => document.visibilityState !== 'visible' || returning;

  function showVisual(event, number = active) {
    const entry = models.get(number);
    cueLog.push({ room: number, label: event.label, kind: event.kind, audio: event.audio !== false, shownAt: now() });
    if (cueLog.length > 300) cueLog.shift();
    if (isAway() && entry && event.kind !== 'test' && event.kind !== 'preview') {
      // Hidden page: the tab title carries the cue, and the cue is listed for the proctor's return.
      awayLog.push({ room: entry.name, label: event.label, selected: number === active, sounded: false });
      if (awayLog.length > 50) awayLog.shift();
      document.title = '⏰ ' + event.label + ' · ' + entry.name;
    }
    if (number === active) { cueSeq++; cueHold = event.kind === 'finish' ? 6000 : 2600; }
    if (entry) {
      restartClass(entry.tile, 'cue-flash');
      // T2 (Astra B22): the tile highlight always ends, also when animations are switched off.
      clearTimeout(tileTimers.get(number));
      tileTimers.set(number, setTimeout(() => entry.tile.classList.remove('cue-flash'), 1500));
    }
    if (number === active) {
      const hold = event.kind === 'finish' ? 6000 : 2600;
      flash();
      const banner = $('cue-banner');
      banner.textContent = event.label;
      banner.dataset.visualOnly = String(event.audio === false);
      restartClass(banner, 'show');
      clearTimeout(bannerTimer);
      bannerTimer = setTimeout(() => banner.classList.remove('show'), hold);
      clearTimeout(toastTimer);
      toast.classList.remove('show');
      if (document.visibilityState === 'visible' && !onScreen(banner)) {
        const dialogs = document.querySelectorAll('dialog[open]');
        const host = dialogs.length ? dialogs[dialogs.length - 1] : document.body;
        if (toast.parentNode !== host) host.append(toast);
        toast.textContent = event.label;
        toast.dataset.visualOnly = String(event.audio === false);
        toast.style.animationDuration = hold + 'ms';
        restartClass(toast, 'show');
        toastTimer = setTimeout(() => toast.classList.remove('show'), hold);
      }
    }
    lastVisual = event;
  }

  const spoken = event => ({ ...event, speech: settings.cueStyle === 'full' ? event.full || event.label : event.say || event.label });

  // The only route to the speaker. The cue is always shown first (automatic visual alert), then it sounds:
  // hidden tab, scrolled page or open dialog make no difference (t56703, Derek's clarified rule).
  function playShown(event, options) {
    if (lastVisual !== event) showVisual(event);
    const delay = audio.play(spoken(event), options);
    const away = awayLog[awayLog.length - 1];
    if (isAway() && away && away.label === event.label) {
      if (audio.muted || !audio.volume) away.muted = true;
      else if (audio.ready) away.sounded = true;
    }
    return delay;
  }

  // T2 (Astra B08): how late a cue may still be spoken. A countdown word belongs to its own second. A warning
  // or "Begin" is wrong once it is 1.5 s old. "Time" is still worth hearing a little late, never minutes later.
  const maxLate = event => event.kind === 'countdown' ? 900 : event.kind === 'finish' ? 10000 : 1500;

  // An old warning is still shown (every cue is), but in words that cannot be read as the time left now.
  const asEarlier = event => ({ ...event, label: 'Earlier: ' + event.label });

  function noteMissed(event) {
    missed = { label: event.label, count: (missed?.count || 0) + 1 };
  }

  // Cues overtaken by a later one before this page ran again. They are not replayed, but never left out.
  function noteSkipped(events, number) {
    const entry = models.get(number);
    for (const event of events) {
      if (number === active) noteMissed(event);
      if (isAway() && entry) awayLog.push({ room: entry.name, label: event.label, selected: number === active, missed: true });
    }
    if (awayLog.length > 50) awayLog.splice(0, awayLog.length - 50);
  }

  function announce(event) {
    showVisual(event);
    if (event.audio === false) return; // Visual only: no sound by design.
    const generation = ++audioDelivery;
    pendingCue = null;
    const selected = active;
    const scheduled = event.scheduled ?? now();
    const play = () => {
      if (pendingCue === generation) pendingCue = null;
      if (now() - scheduled > maxLate(event) || generation !== audioDelivery || selected !== active || !audio.ready) return;
      try { playShown(event); }
      catch { audio.error = 'Audio interrupted. Visual cues are still active.'; renderAudio(); }
    };
    if (audio.ready) play();
    else if (audio.pending) {
      pendingCue = generation;
      audio.pending.then(play);
    }
  }

  // One clock drives the display. A late browser callback never moves a deadline.
  // The core consumes every threshold. Only a current cue is audible after a gap; old ones are never replayed.
  function dispatch(events, time) {
    if (!events.length) return;
    retireSoundTest();
    const latest = events[events.length - 1];
    noteSkipped(events.filter(e => e.scheduled !== latest.scheduled), active);
    // T2 (Astra B09, review m2): two warnings due at the same instant (Halfway and "Thirty seconds") are shown
    // as one cue. A sound that is switched on always plays, so only the ones set to Visual only stay unspoken.
    const same = events.filter(e => e.kind === 'warning' && e.scheduled === latest.scheduled);
    const heard = same.filter(e => e.audio !== false);
    const event = latest.kind === 'warning' && same.length > 1 ? {
      ...(heard[heard.length - 1] || latest), label: same.map(e => e.label).join(' \u00b7 '),
      say: heard.map(e => e.label).join('. '), full: heard.map(e => e.full).join(' '), audio: heard.length > 0
    } : latest;
    // timer.last is empty when the minute or round this cue belonged to is already over.
    const over = event.kind !== 'finish' && !room().timer.last;
    if (over) noteSkipped([event], active);
    else if (time - event.scheduled <= maxLate(event)) announce(event);
    else {
      showVisual(event.kind === 'finish' ? event : asEarlier(event));
      noteMissed(event);
      if (isAway() && awayLog.length) awayLog[awayLog.length - 1].missed = true;
    }
  }

  function checkClock() {
    if (!perf) return;
    const rel = Date.now() - (monoBase + perf.now());
    const jump = rel - lastRel;
    lastRel = rel;
    // A saved running clock is tied to the computer's clock. When that has moved, save again, or a crash and
    // reopen would add the difference to the round.
    if (Math.abs(rel - savedRel) >= 250 && Math.abs(jump) < 2000) saveSettings();
    if (Math.abs(jump) < 2000) return; // Small corrections are ignored: the steady clock is the round clock.
    // The wall clock ran ahead of the steady clock by seconds: the device slept (real time passed while this
    // page stood still) or its clock was set forward. A sleeping laptop does not stop a round, so the round
    // clock moves on by that much and the proctor is told. A clock set BACK never touches the round.
    if (jump > 0) monoShift += jump;
    saveSettings();
    if (Array.from(models.values()).some(({ timer }) => busy(timer))) {
      clockNotice = jump > 0
        ? 'This device slept or its clock jumped ahead ' + Math.round(jump / 1000) + ' s while a round was running. The round clock moved on by that much. Check the time.'
        : 'This device\'s clock was set back ' + Math.round(-jump / 1000) + ' s. The round clock was not affected.';
    }
  }

  function beat() {
    if (control === 'standby') return;
    checkClock();
    const time = now();
    for (const [number, { timer }] of models) {
      const segment = timer.segIndex;
      const events = timer.tick(time);
      // A new minute or round without a cue of its own: take the old one's strip ("One") down.
      if (number === active && timer.segIndex !== segment && !timer.last) hideCue();
      if (number === active) dispatch(events, time);
      else if (events.length) { // Unselected rooms: visual only.
        noteSkipped(events.slice(0, -1), number);
        showVisual(events[events.length - 1], number);
      }
    }
    render(time);
    syncWake();
    armPrecise(time);
    saveRunsIfChanged();
    sendPopout();
  }

  // t56703: resume after reload. Every change of a room's run (start, pause, resume, a cue fired, next
  // question...) is written to this browser's storage at once, so a reload or crash loses nothing.
  let runSig = '';
  function saveRunsIfChanged() {
    const sig = Array.from(models.values(), ({ timer: t }) => [t.preset.id, t.preset.total, t.state, t.question, t.cursor,
      t.phase, Math.round(t.deadline || 0), Math.round(t.held)].join(',')).join('|') + '|' + active;
    if (sig === runSig) return;
    runSig = sig;
    saveSettings();
  }

  // t56703: browsers slow a hidden tab's timers (Chrome: to once a minute after five minutes). A small
  // worker keeps the beat going every 250 ms while the page is hidden, so cues still sound on time.
  let hiddenWorker = null;
  function syncHiddenBeat() {
    const hidden = document.visibilityState !== 'visible';
    if (hidden && !hiddenWorker && typeof Worker === 'function' && typeof Blob === 'function') {
      try {
        const url = URL.createObjectURL(new Blob(['setInterval(function () { postMessage(0); }, 250);'], { type: 'text/javascript' }));
        hiddenWorker = new Worker(url);
        hiddenWorker.onmessage = () => { if (document.visibilityState !== 'visible') beat(); };
        hiddenWorker.onerror = () => { try { hiddenWorker?.terminate(); } catch { /* Gone. */ } hiddenWorker = null; };
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      } catch { hiddenWorker = null; /* The normal beat still runs, as fast as the browser allows. */ }
    } else if (!hidden && hiddenWorker) {
      hiddenWorker.terminate();
      hiddenWorker = null;
    }
  }

  function onVisibility() {
    syncHiddenBeat();
    if (document.visibilityState === 'visible') {
      // A frozen tab has cues still to settle. Do that first, so the note below lists them too.
      returning = true;
      try { beat(); } finally { returning = false; }
      document.title = baseTitle;
      if (awayLog.length) {
        const items = awayLog.slice(-8).map(a => a.room + ': ' + a.label + (a.missed ? ' (missed)' : a.muted ? ' (muted)' : a.sounded ? ' (sounded)' : a.selected ? '' : ' (shown on its tile)'));
        awayNote = 'While this page was hidden: ' + items.join('; ') + (awayLog.length > 8 ? ' (and ' + (awayLog.length - 8) + ' earlier)' : '') + '.';
        awayLog = [];
        // Show the latest cue of this room again, so the proctor sees what was missed.
        const last = room().timer.last;
        if (last && live(room().timer)) showAgain(now() - (last.scheduled ?? 0) > maxLate(last) ? asEarlier(last) : last);
      }
    } else saveSettings();
    beat();
  }

  function showAgain(last) {
    const banner = $('cue-banner');
    banner.textContent = last.label;
    banner.dataset.visualOnly = String(last.audio === false);
    restartClass(banner, 'show');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => banner.classList.remove('show'), 4000);
    cueSeq++; cueHold = 4000;
  }

  // T2 (Astra B02): the regular beat runs every 100 ms, which could make "Time" or a warning up to 0.1 s late.
  // When the selected room's next cue is close, one extra beat is set for that exact instant.
  let preciseTimer = null;
  function armPrecise(time) {
    clearTimeout(preciseTimer);
    preciseTimer = null;
    const { timer } = room();
    if (timer.state !== 'running') return;
    const next = timer.preset.schedule[timer.cursor];
    if (!next) return;
    const due = timer.deadline - timer.preset.total * 1000 + next.at * 1000 - time;
    if (due > 0 && due <= 250) preciseTimer = setTimeout(beat, Math.ceil(due));
  }

  function describe(p) {
    if (p.id === stateRelayRounds) return 'Practice + ' + (p.questions - 1) + ' counted relays \u00b7 ' +
      useDuration(p.total) + ' each, as ' + p.count + ' rounds of ' + useDuration(p.segment);
    if (isRelays(p.id)) return 'Practice + ' + (p.questions - 1) + ' counted rounds \u00b7 ' +
      useDuration(p.total) + ' per slot';
    if (p.id === 'tiebreaker') return 'Tiebreaker \u00b7 ' + useDuration(p.total) + ' \u00b7 one clock';
    if (p.questions) return p.questions + ' questions \u00b7 ' + useDuration(p.total) + ' per question';
    if (p.id === 'hustle') return p.count + ' rounds \u00b7 ' + useDuration(p.segment) + ' each \u00b7 no break';
    if (p.id === 'continuous') return 'Practice mode \u00b7 ' + p.count + ' one-minute intervals';
    return useDuration(p.total) + ' total \u00b7 one clock';
  }

  function canFocusTerminalTarget(element) {
    return element.isConnected && !element.matches(':disabled') &&
      !element.closest('[hidden], [inert]') && element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility === 'visible';
  }

  function repairTerminalFocus(previousControl) {
    // Disabling or hiding a focused control can leave activeElement on body.
    const focused = document.activeElement;
    if ((focused !== previousControl && focused !== document.body) || document.querySelector('dialog[open]')) return;
    const reset = $('reset');
    if (canFocusTerminalTarget(reset)) reset.focus();
    else {
      const status = $('cue-text');
      if (!canFocusTerminalTarget(status)) return;
      status.tabIndex = -1; // Programmatic destination, not a new Tab stop.
      status.focus();
    }
  }

  function isFinalQuestion(p, s) {
    return p.questions && s.question === p.questions &&
      (s.state === 'finished' || s.state === 'stopped');
  }

  function renderFinalQuestionLabels(s, relays) {
    const endedEarly = s.state === 'stopped';
    const word = slotWord(room().timer.preset.id).toLowerCase();
    if (document.body.classList.contains('projecting')) {
      setText($('status'), endedEarly ? 'Ended early' : 'Finished');
      setText($('start'), relays ? 'No more ' + word + 's' : 'All questions complete');
    } else {
      const unit = relays ? word : 'question';
      const label = endedEarly ? 'Final ' + unit + ' ended early' : 'Time for the final ' + unit;
      setText($('status'), label);
      setText($('start'), label);
    }
  }

  function scoringWindowText(p, s) {
    if (p.id !== 'state-2027-ciphering') return '';
    if (s.state === 'finished' || s.state === 'stopped') return 'Scoring window closed';
    if (s.state === 'ready' || s.preparing) {
      return 'Scoring window has not started' + (s.state === 'paused' ? ' \u00b7 Paused' : '');
    }
    const points = [12, 8, 4][s.segment - 1];
    return 'Scoring window \u00b7 ' + points + ' points' +
      (s.state === 'paused' ? ' \u00b7 Paused \u2014 not accepting submissions' : '');
  }

  function relaySlotName(slot, id = room().timer.preset.id) {
    return slot === 1 ? 'Practice' : slotWord(id) + ' ' + (slot - 1);
  }

  function relaySlotLabel(p, s) {
    if (s.question === 1) return 'Practice ' + slotWord(p.id).toLowerCase() + ' \u00b7 Not counted';
    return relaySlotName(s.question) + ' / ' + (p.questions - 1) +
      (s.question === p.questions ? ' \u00b7 Final round' : '');
  }

  function relayLandmarksText(p, s, slot) {
    const phase = s.preparing ? (s.state === 'paused' ? 'Countdown paused (clock not started)' : 'Clock not started') :
      ({ ready: 'Clock not started', running: 'Clock running', paused: 'Clock paused',
        stopped: 'Ended early', finished: 'Time' })[s.state];
    const purpose = s.question === 1 ? 'Practice timing' : 'Submission landmarks';
    const elapsed = p.total * 1000 - s.remaining;
    const started = s.state !== 'ready' && !s.preparing;
    const marks = relayMinutes.map(minute => {
      const label = minute + ' min';
      if (!started) return label;
      if (elapsed >= minute * 60000) return label + ' reached';
      return label + (s.state === 'stopped' ? ' not reached' : ' pending');
    });
    return [slot, phase, purpose, marks.join(' / ')].join(' \u00b7 ');
  }

  function syncOperatorReadbackVisibility() {
    const projecting = document.body.classList.contains('projecting');
    for (const id of ['scoring-window', 'relays-landmarks']) {
      const row = $(id);
      const hidden = row.textContent === '' || projecting;
      if (row.hidden !== hidden) row.hidden = hidden;
    }
  }

  const roomStateLabels = {
    ready: 'Ready', preparing: 'Ready countdown', running: 'Running',
    paused: 'Paused', stopped: 'Ended early', finished: 'Finished'
  };

  const tagWords = { m900: '15 MIN', m600: '10 MIN', m300: '5 MIN', m180: '3 MIN', m120: '2 MIN',
    m60: 'FINAL MINUTE', m30: '30 SEC', m15: '15 SEC', countdown: 'FINAL SECONDS', halfway: 'HALFWAY' };
  const stageIcons = { early: '\u25d4', notice: '\u25d1', attention: '\u25d5', urgent: '\u25cf' };
  function stateTag(s) {
    // T2 (Astra B11): a paused Ready countdown reads PAUSED, not READY.
    if (s.state === 'paused') return ['paused', 'PAUSED', '\u2016'];
    if (s.preparing) return ['ready', 'READY', '\u25cb'];
    if (s.state === 'ready') return ['ready', 'READY', '\u25cb'];
    if (s.state === 'stopped') return ['stopped', 'ENDED', '\u25a0'];
    if (s.state === 'finished') return ['finished', 'TIME', '\u25a0'];
    if (s.stage !== 'normal' && s.last && tagWords[s.last.key]) return [s.stage, tagWords[s.last.key], stageIcons[s.stage] || '\u25cf'];
    return ['running', 'RUNNING', '\u25e6'];
  }

  let rulerKey = '';
  function renderRuler(p, s) {
    const seg = p.segment;
    const index = s.segment - 1;
    const k = active + '|' + p.id + '|' + p.total + '|' + index + '|' + JSON.stringify(p.cues);
    if (k !== rulerKey) {
      rulerKey = k;
      const start = index * seg;
      const marks = p.schedule.filter(c => c.at > start && c.at < start + seg &&
        (c.kind === 'warning' || (c.kind === 'countdown' && c.label === 'Ten')));
      $('ruler-ticks').replaceChildren(...marks.map(c => {
        const tick = document.createElement('span');
        tick.className = 'tick';
        tick.dataset.stage = c.stage;
        tick.style.left = ((c.at - start) / seg * 100).toFixed(3) + '%';
        tick.dataset.at = String(c.at - start);
        tick.title = c.label;
        return tick;
      }));
    }
    $('ruler-fill').style.width = (s.preparing || s.state === 'ready' ? 0 : Math.min(1, s.progress) * 100).toFixed(2) + '%';
    // Design (Carbon): a warning tick lights up once the clock has passed it.
    const into = s.preparing || s.state === 'ready' ? -1 : Math.min(1, s.progress) * seg;
    for (const tick of $('ruler-ticks').children) {
      const passed = String(Number(tick.dataset.at) <= into);
      if (tick.dataset.passed !== passed) tick.dataset.passed = passed;
    }
    // Design (Astra, Carbon): one block per minute or round of this question, the current one marked.
    const pips = $('pips');
    const wanted = p.count > 1 && p.count <= 12 ? p.count : 0;
    if (pips.childElementCount !== wanted) pips.replaceChildren(...Array.from({ length: wanted }, () => document.createElement('span')));
    if (pips.hidden !== !wanted) pips.hidden = !wanted;
    const done = s.state === 'finished';
    Array.from(pips.children).forEach((pip, i) => {
      const on = done || i < index ? 'done' : i === index && s.state !== 'ready' && !s.preparing ? 'now' : 'todo';
      if (pip.dataset.on !== on) pip.dataset.on = on;
    });
  }

  // Design (Astra I02): say the timing recipe in words, so a substitute proctor does not mistake the
  // one-minute clock for the whole question.
  function recipe(p) {
    const each = useDuration(p.segment);
    const units = p.unit ? p.unit.toLowerCase() + 's' : '';
    if (p.id === stateRelayRounds) return 'Practice + ' + (p.questions - 1) + ' counted relays, ' + useDuration(p.total) + ' each \u00b7 the clock shows ' + p.count + ' rounds of ' + each;
    if (isRelays(p.id)) return 'Practice + ' + (p.questions - 1) + ' counted rounds, ' + useDuration(p.total) + ' each';
    if (p.questions && p.count > 1) return p.questions + ' questions, ' + useDuration(p.total) + ' each \u00b7 the clock shows ' + p.count + ' ' + units + ' of ' + each;
    if (p.questions) return p.questions + ' questions, ' + useDuration(p.total) + ' each';
    if (p.id === 'continuous') return 'Practice \u00b7 repeating ' + units + ' of ' + each;
    if (p.count > 1) return p.count + ' ' + units + ' of ' + each + ', no break';
    return useDuration(p.total) + ' on one clock';
  }

  function renderProctorNote() {
    const lines = [];
    if (resumeNote) lines.push(resumeNote);
    if (awayNote) lines.push(awayNote);
    if (clockNotice) lines.push(clockNotice);
    if (otherTab) lines.push('This timer is also being used in another tab or window of this browser. Close one: two tabs repeat cues and overwrite each other\'s clocks.');
    if (missed) lines.push('Not announced, because this page was not running on time (closed, reloading or a sleeping device): ' +
      missed.label + (missed.count > 1 ? ' (and ' + (missed.count - 1) + ' before it)' : '') + '.');
    // Browsers allow sound only after a tap on the page (after a reload too). Say so while a clock is live.
    if (!audio.ready && !settings.muted && settings.volume && Array.from(models.values()).some(({ timer }) => live(timer))) {
      lines.push('Sound is not on yet: tap anywhere on this page to turn it on (browser rule).');
    }
    if (shouldHold() && wakeAvailable() && ['denied', 'released'].includes(wakeAttempt?.state)) {
      lines.push('The screen may go to sleep: the browser did not keep it awake. Tap anywhere to try again.');
    }
    if (!storageOk) lines.push('This browser is not saving settings, so they last only until this page closes. Use Settings, Export settings file.');
    const text = lines.join(' ');
    const box = $('proctor-note');
    if (box.hidden !== !text) box.hidden = !text;
    setText($('proctor-note-text'), text);
  }
  $('proctor-note-dismiss').addEventListener('click', () => { clockNotice = null; otherTab = false; missed = null; resumeNote = null; awayNote = null; render(); });

  // ---------- Notifications (per room, per round type) ----------
  function cueEnabled(p, row) {
    if (row.key === 'begin') return true;
    if (row.mark) return p.cues.marks.includes(row.mark);
    return Boolean(p.cues[row.key]);
  }

  function applyCues(entry, cues) {
    const p = entry.timer.preset;
    // T2 (Astra B21): the list is rebuilt after a change, so put keyboard focus back on the same control.
    const focused = document.activeElement;
    const focusKey = focused?.closest?.('#notify-list li')?.dataset.key;
    const focusSelect = focused?.tagName === 'SELECT';
    const clean = normalizeCues(cues, p.id, entry.custom);
    entry.cuesBy[p.id] = clean;
    entry.timer.setPreset(makePreset(p.id, cfgFor(entry.custom, p.id, keepFor(entry.timer)), clean));
    queueKey = '';
    saveSettings();
    render();
    if (focusKey) $('notify-list').querySelector('li[data-key="' + focusKey + '"] ' + (focusSelect ? 'select' : 'input'))?.focus();
  }

  function renderNotify() {
    const entry = room();
    const p = entry.timer.preset;
    const k = active + '|' + p.id + '|' + p.total + '|' + JSON.stringify(p.cues);
    setText($('notify-room'), entry.name);
    if (k === notifyKey) return;
    notifyKey = k;
    const items = cueOptions(p).map(row => {
      const li = document.createElement('li');
      li.dataset.key = row.key;
      const id = 'notify-' + row.key;
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.id = id;
      box.checked = row.applies && cueEnabled(p, row);
      box.disabled = row.always || !row.applies;
      const label = document.createElement('label');
      label.htmlFor = id;
      label.textContent = row.label + (row.applies ? '' : ' (' + (row.why || 'not used here') + ')');
      const mode = document.createElement('select');
      mode.className = 'notify-mode';
      mode.setAttribute('aria-label', row.label + ' delivery');
      mode.append(new Option('Audio + visual', 'both'), new Option('Visual only', 'visual'));
      mode.value = p.cues.visual[row.key] ? 'visual' : 'both';
      mode.disabled = !row.applies;
      box.addEventListener('change', () => {
        const cues = { ...p.cues, marks: [...p.cues.marks], visual: { ...p.cues.visual } };
        if (row.mark) cues.marks = box.checked ? [...cues.marks, row.mark] : cues.marks.filter(m => m !== row.mark);
        else cues[row.key] = box.checked;
        applyCues(entry, cues);
      });
      mode.addEventListener('change', () => {
        const visual = { ...p.cues.visual };
        if (mode.value === 'visual') visual[row.key] = true; else delete visual[row.key];
        applyCues(entry, { ...p.cues, marks: [...p.cues.marks], visual });
      });
      li.append(box, label, mode);
      if (!row.applies) li.classList.add('na');
      return li;
    });
    $('notify-list').replaceChildren(...items);
  }

  function setAllVisual(visualOnly) {
    const entry = room();
    const p = entry.timer.preset;
    const visual = {};
    if (visualOnly) for (const row of cueOptions(p)) visual[row.key] = true;
    applyCues(entry, { ...p.cues, marks: [...p.cues.marks], visual });
  }
  $('notify-all-visual').addEventListener('click', () => setAllVisual(true));
  $('notify-all-audio').addEventListener('click', () => setAllVisual(false));
  $('notify-defaults').addEventListener('click', () => {
    const entry = room();
    // Defaults = what the chosen profile gives a new room (Recommended, Legacy or My defaults).
    applyCues(entry, cuesForNewRoom(entry.timer.preset.id, entry.custom));
  });

  function render(time = now()) {
    const roomCount = models.size;
    for (const [number, entry] of models) {
      const { timer, button, digits, line, audioScope, description, label: nameButton, remove } = entry;
      const selected = number === active;
      const s = timer.snapshot(time);
      const label = s.last && ['warning', 'finish', 'countdown', 'boundary'].includes(s.last.kind)
        ? s.last.label : ({ ready: timer.preset.title, preparing: 'Ready', running: timer.preset.title,
          paused: 'Paused', stopped: 'Ended early', finished: 'Time' })[s.state];
      if (button.dataset.state !== s.state) button.dataset.state = s.state;
      if (button.dataset.stage !== s.stage) button.dataset.stage = s.stage;
      if (entry.selected !== selected) {
        entry.selected = selected;
        button.setAttribute('aria-current', String(selected));
        entry.tile.classList.toggle('selected', selected);
      }
      if (nameButton.isConnected) setText(nameButton, entry.name);
      remove.setAttribute('aria-label', 'Delete ' + entry.name);
      remove.disabled = roomCount <= 1;
      // T2 (Carbon 8): the room tile shows the same reading as the main clock (this minute, or the countdown).
      setText(digits, s.preparing ? String(Math.max(1, Math.ceil(s.readyMs / 1000))) : format(s.segmentRemaining));
      setText(line, s.state === 'paused' ? 'Paused' : label);
      const scope = selected ? 'Selected \u00b7 Audio eligible' : live(s) ? 'Visual cues only' : '';
      if (audioScope.hidden !== !scope) audioScope.hidden = !scope;
      setText(audioScope, scope);
      setText(description, roomStateLabels[s.state] + '. ' +
        (selected ? 'Audio eligible.' : 'Visual cues only.'));
    }
    const entry = room();
    const { timer } = entry;
    const p = timer.preset;
    const s = timer.snapshot(time);
    const relays = isRelays(p.id);
    const word = slotWord(p.id).toLowerCase();
    const slot = relays ? relaySlotLabel(p, s) : '';
    const done = s.state === 'finished' || s.state === 'stopped';
    const finalQuestion = isFinalQuestion(p, s);
    $('stage').dataset.stage = s.stage;
    $('stage').dataset.state = s.state;
    setText($('room-name'), entry.name.toUpperCase());
    setText($('mode-name'), p.title);
    setText($('recipe'), recipe(p));
    const silent = settings.muted || !settings.volume;
    if ($('muted-flag').hidden !== !silent) $('muted-flag').hidden = !silent;
    // No state is shown by color alone: a text tag and a shape icon always name it.
    const [tag, tagText, icon] = stateTag(s);
    const tagEl = $('state-tag');
    if (tagEl.dataset.tag !== tag) tagEl.dataset.tag = tag;
    setText($('state-tag-text'), tagText);
    setText(tagEl.firstElementChild, icon);
    renderRuler(p, s);
    if (!finalQuestion) setText($('status'), ({ ready: 'Ready', preparing: 'Ready', running: ({ early: 'Early warning',
      notice: 'Time warning', attention: 'Time warning', urgent: 'Final seconds' })[s.stage] || 'Running',
      paused: 'Paused', stopped: 'Ended early', finished: 'Time' })[s.state]);
    const counter = [];
    if (relays) counter.push(slot);
    else if (p.questions) counter.push('Question ' + s.question + ' / ' + p.questions);
    if (p.unit) counter.push(p.unit + ' ' + s.segment + ' / ' + p.count);
    $('counter').hidden = !counter.length;
    setText($('counter'), counter.join('  \u00b7  '));
    const digits = s.preparing ? String(Math.max(1, Math.ceil(s.readyMs / 1000))) : format(s.segmentRemaining);
    setText($('digits'), digits);
    $('digits').classList.toggle('long', digits.length > 5);
    $('digits').classList.toggle('lead', s.preparing);
    setText($('clock-label'), s.preparing ? (s.state === 'paused' ? 'Countdown paused' : 'Ready \u2014 starts in') :
      p.unit ? 'Time in this ' + p.unit.toLowerCase() : 'Time on the clock');
    // Read the same state and segment as the clock, regardless of cue delivery.
    setText($('scoring-window'), scoringWindowText(p, s));
    setText($('relays-landmarks'), relays ? relayLandmarksText(p, s, slot) : '');
    syncOperatorReadbackVisibility();
    setText($('progress-name'), p.unit ? p.unit + ' progress' : 'Timer progress');
    setText($('overall'), p.unit ? format(s.remaining) + ' ' + (p.questions ? 'in this question' : 'overall') : '');
    $('progress').value = s.progress;
    const note = s.state === 'paused' ? 'Paused' : s.state === 'stopped'
      ? (relays ? relaySlotName(s.question) : 'Question') + ' ended early'
      : s.last?.label || (s.state === 'running' ? 'Running' : 'Ready to start');
    setText($('cue-text'), finalQuestion ? note + (relays ? ' \u00b7 Final round' : ' \u00b7 Last question') : note);
    renderSoundTest();
    const startLabel = {
      ready: relays ? 'Start ' + relaySlotName(s.question).toLowerCase() :
        p.questions ? 'Start question ' + s.question : 'Start timer',
      preparing: 'Pause countdown', running: 'Pause', paused: 'Resume',
      stopped: relays ? 'Next ' + word : 'Next question',
      finished: relays ? 'Next ' + word : p.questions ? 'Next question' : 'Run again'
    };
    // Capture ownership before disabling Start on a final-question transition.
    // This is separate from Projector layout changes and Cancel countdown.
    const start = $('start');
    const repairStartFocus = finalQuestion && timer === renderedTimer && !start.disabled &&
      document.activeElement === start && !document.querySelector('dialog[open]');
    renderedTimer = timer;
    // A render of a different action or owner ends this Pause's identity.
    if (!busy(timer)) renderedPause = null;
    else if (!ownsPause(renderedPause, timer)) {
      renderedPause = { number: active, timer, question: timer.question, context: endContext };
    }
    start.disabled = Boolean(finalQuestion);
    if (finalQuestion) renderFinalQuestionLabels(s, relays);
    else setText(start, startLabel[s.state]);
    const stop = $('stop');
    const cancel = s.preparing;
    stop.hidden = !p.questions || !live(s);
    renderedStop = stop.hidden ? null :
      { number: active, timer, preset: p, question: s.question, context: endContext, cancel };
    setText(stop, cancel ? 'Cancel countdown' :
      relays ? 'End ' + (s.question === 1 ? 'practice' : word) : 'End question');
    $('redo').hidden = !p.questions || !(done || (s.state === 'ready' && s.question > 1));
    setText($('redo'), relays
      ? 'Redo ' + relaySlotName(s.state === 'ready' && s.question > 1 ? s.question - 1 : s.question).toLowerCase()
      : 'Redo last question');
    $('reset').disabled = s.state === 'ready' && s.question === 1;
    $('preset').value = p.id;
    $('preset').disabled = live(s);
    $('preset-lock').hidden = !live(s);
    $('custom-open').hidden = p.id !== 'custom';
    $('custom-open').disabled = live(s);
    $('add-room').disabled = models.size >= maxRooms;
    $('tiebreak').disabled = live(s);
    setText($('tiebreak'), 'Tiebreaker (' + useDuration(settings.tiebreak) + ')');
    $('tiebreak').title = live(s) ? 'Pause and reset this room to run a tiebreaker.' : 'Start a ' + useDuration(settings.tiebreak) + ' tiebreaker in this room: Ready, 3-2-1, Begin.';
    const popOpen = Boolean(popup && !popup.closed);
    setText($('popout'), popOpen ? 'Projector window (open)' : 'Projector window');
    $('popout').setAttribute('aria-pressed', String(popOpen));
    setText($('summary'), describe(p));
    setText($('queue-label'), 'Clock reading at each cue');
    const nextKey = active + '|' + p.id + '|' + p.total + '|' + s.upcoming.map(event => event.at + event.label + event.audio).join('|');
    if (nextKey !== queueKey) {
      queueKey = nextKey;
      $('queue').replaceChildren(...s.upcoming.map(event => {
        const li = document.createElement('li');
        const stamp = document.createElement('time');
        // T2 (Carbon 9, Astra I05): show what the main clock will read at the cue. The clock counts each
        // minute or round, so "Min 1 . 00:15" instead of the old whole-question "03:15".
        const index = Math.min(p.count - 1, Math.floor(event.at / p.segment));
        const remainingAtCue = event.kind === 'finish' ? 0 : p.segment - (event.at - index * p.segment);
        stamp.dateTime = 'PT' + remainingAtCue + 'S';
        stamp.textContent = (p.count > 1 ? (p.unit === 'Minute' ? 'Min' : p.unit) + ' ' + (index + 1) + ' \u00b7 ' : '') +
          useDuration(remainingAtCue);
        const caption = document.createElement('span');
        caption.textContent = event.label + (event.audio === false ? ' (visual only)' : '');
        li.append(stamp, caption);
        return li;
      }));
      $('no-queue').hidden = Boolean(s.upcoming.length);
    }
    renderNotify();
    renderProctorNote();
    // Design (Astra): say each state once. When the badge would repeat the tag (READY / Ready), it stays for
    // screen readers but is not drawn.
    const badge = $('status');
    const repeats = badge.textContent.trim().toLowerCase() === $('state-tag-text').textContent.trim().toLowerCase();
    if (badge.classList.contains('same-as-tag') !== repeats) badge.classList.toggle('same-as-tag', repeats);
    if (repairStartFocus) repairTerminalFocus(start);
  }

  function selectRoom(number) {
    const time = now();
    if (!models.has(number)) return;
    if (number !== active) {
      endContext++;
      cancelSound();
      // Settle cues due through the switch while the incoming room is still inactive.
      const due = models.get(number).timer.tick(time);
      hideCue(); // T2 (Astra B06): the old room's cue must not sit over the new room.
      // T2 (Carbon 10): a cue that came due at the switch still flashes on that room's tile (no sound).
      if (due.length) showVisual(due[due.length - 1], number);
      active = number;
    }
    render(time);
  }

  // ---------- Rooms: rename and delete ----------
  function editName(number) {
    const entry = models.get(number);
    if (!entry || entry.editing) return;
    entry.editing = true;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'room-name-input';
    input.maxLength = 40;
    input.value = entry.name;
    input.setAttribute('aria-label', 'Room name');
    entry.label.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = commit => {
      if (done) return;
      done = true;
      entry.editing = false;
      if (commit) entry.name = cleanName(input.value, entry.name);
      input.replaceWith(entry.label);
      saveSettings();
      notifyKey = '';
      render();
      if (commit !== null) entry.label.focus();
    };
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); finish(true); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
  }
  $('room-name').addEventListener('click', () => editName(active));

  function removeRoom(number) {
    const entry = models.get(number);
    if (!entry || models.size <= 1) return;
    if (number === active) { cancelSound(); hideCue(); }
    entry.tile.remove();
    models.delete(number);
    if (number === active) {
      endContext++;
      active = models.keys().next().value;
    }
    notifyKey = '';
    queueKey = '';
    saveSettings();
    beat();
  }

  function deleteRoom(number) {
    const entry = models.get(number);
    if (!entry || models.size <= 1) return;
    if (live(entry.timer)) {
      // Review S2: say what is really happening. Paused rooms still ask (a paused clock can hold an hour of work).
      const what = entry.timer.state === 'paused' ? 'Its timer is paused with time still on the clock.' :
        entry.timer.state === 'preparing' ? 'Its Ready countdown is running.' : 'Its timer is running.';
      showConfirm('Delete ' + entry.name + '?', what + ' Deleting the room stops it.', 'Delete room',
        () => removeRoom(number));
    } else removeRoom(number);
  }

  $('add-room').addEventListener('click', () => {
    const number = addRoom();
    if (number) {
      selectRoom(number);
      saveSettings();
      room().button.focus();
    }
  });

  // The tiebreaker always has its Ready / 3-2-1 / Begin, even when the Ready countdown is switched off.
  const leadFor = timer => timer.preset.id === 'tiebreaker' ? (settings.leadIn || 3) : settings.leadIn;

  // t56703 TIEBREAKER: one click sets this room to the tiebreaker (its saved length) and starts it.
  function runTiebreaker(confirmed = false) {
    const entry = room();
    if (live(entry.timer)) return;
    const p = entry.timer.preset;
    // (review M3) A room part-way through a set of questions would lose its place: ask first.
    if (!confirmed && p.id !== 'tiebreaker' && p.questions && (entry.timer.question > 1 || entry.timer.state !== 'ready')) {
      showConfirm('Run a tiebreaker in ' + entry.name + '?', 'This room is on question ' + entry.timer.question + ' of ' + p.questions +
        '. The tiebreaker replaces this round; you will need to set the round type again afterwards.', 'Run tiebreaker', () => runTiebreaker(true));
      return;
    }
    if (p.id !== 'tiebreaker' || p.total !== settings.tiebreak) setPreset('tiebreaker');
    else if (entry.timer.state !== 'ready') { cancelSound(); hideCue(); entry.timer.reset(); }
    startAction();
  }
  $('tiebreak').addEventListener('click', () => runTiebreaker());

  function setTiebreak(seconds) {
    settings.tiebreak = tiebreakSeconds(seconds);
    refreshTiebreakRooms();
    notifyKey = queueKey = rulerKey = '';
    applySettings();
    saveSettings();
    render();
  }
  // Idle tiebreaker rooms take a new length at once; a live one keeps its length until it is reset.
  function refreshTiebreakRooms() {
    for (const entry of models.values()) {
      const p = entry.timer.preset;
      if (p.id === 'tiebreaker' && p.total !== settings.tiebreak && !live(entry.timer)) {
        entry.timer = new Timer(makePreset('tiebreaker', cfgFor(entry.custom, 'tiebreaker'), entry.cuesBy.tiebreaker || cuesForNewRoom('tiebreaker', entry.custom)));
      }
    }
  }
  for (const id of ['tiebreak-min', 'tiebreak-sec']) {
    $(id).addEventListener('change', () => {
      const m = Number($('tiebreak-min').value);
      const s = Number($('tiebreak-sec').value);
      const total = Math.round((Number.isFinite(m) ? m : 0) * 60 + (Number.isFinite(s) ? s : 0));
      setText($('tiebreak-status'), tiebreakSeconds(total) === total ? 'Tiebreaker: ' + useDuration(total) + ', with Ready, 3-2-1, Begin, a 15-second warning and Time.' :
        'Choose from 0:10 to 60:00. Kept ' + useDuration(settings.tiebreak) + '.');
      setTiebreak(tiebreakSeconds(total) === total ? total : settings.tiebreak);
    });
  }

  function startAction() {
    if (control === 'standby') return;
    // (review M4) An idle tiebreaker room always starts with the current tiebreaker length.
    if (room().timer.preset.id === 'tiebreaker' && !live(room().timer) && room().timer.preset.total !== settings.tiebreak &&
      ['ready', 'finished'].includes(room().timer.state)) setPreset('tiebreaker');
    const { timer } = room();
    const time = now();
    if (timer.state === 'ready' && timer.preset.questions) endContext++;
    retireSoundTest();
    if (timer.state === 'ready') {
      missed = null;
      clockNotice = null;
      resumeNote = null;
      awayNote = null;
      dispatch(timer.start(time, leadFor(timer)), time);
    } else if (busy(timer)) {
      const due = timer.pause(time);
      // The core may settle natural expiry instead of taking a Pause.
      // T2 (Astra B10): a Pause that lands on the deadline must not announce "Begin" into a paused room.
      if (timer.state === 'paused') { cancelSound(); hideCue(); }
      else dispatch(due, time);
    } else if (timer.state === 'paused') timer.resume(time);
    else if (timer.preset.questions) {
      // "Time" already being spoken may finish. One still waiting for the browser's sound is dropped, or it
      // would be announced over the next question.
      audioDelivery++;
      pendingCue = null;
      timer.next();
      hideCue();
    }
    else {
      timer.reset();
      dispatch(timer.start(time, leadFor(timer)), time);
    }
    // Land "Begin" on the clock start, not on the next 100 ms beat.
    if (timer.state === 'preparing') setTimeout(beat, Math.max(0, timer.deadline - now()));
    beat();
  }

  const startButton = $('start');
  let nextGesture = null;
  let startSeries = null;
  let startPress = null;
  let enterDown = null;
  const pausePointerDown = new Map();
  const pausePointerUp = new Map();
  let legacyPauseClick = null;
  let spaceDown = null;
  let pauseKeyClick = null;

  function forgetPauseRelease(press) {
    if (pausePointerUp.get(press.type) === press) pausePointerUp.delete(press.type);
    if (legacyPauseClick === press) legacyPauseClick = null;
  }

  function forgetPausePointer(event) {
    pausePointerDown.delete(event.pointerId);
    const release = pausePointerUp.get(event.pointerType);
    if (release?.id === event.pointerId) forgetPauseRelease(release);
  }

  const sameStartPointer = (press, event) => press != null &&
    press.pointerId === event.pointerId && press.pointerType === event.pointerType;

  document.addEventListener('pointerdown', event => {
    if (!event.isTrusted) return;
    const primaryStart = event.button === 0 && event.isPrimary && event.composedPath().includes(startButton);
    if (!primaryStart || !sameStartPointer(startSeries?.pointer, event)) startSeries = null;
    startPress = primaryStart && (startSeries || room().timer.state === 'ready') ?
      { pointerId: event.pointerId, pointerType: event.pointerType } : null;
    if (event.button !== 0) return;
    forgetPausePointer(event);
    if (renderedPause && event.composedPath().includes(startButton)) {
      pausePointerDown.set(event.pointerId, renderedPause);
    }
  }, true);
  document.addEventListener('pointercancel', event => {
    if (!event.isTrusted) return;
    if (sameStartPointer(startPress, event)) startPress = null;
    if (sameStartPointer(startSeries?.pointer, event)) startSeries = null;
    forgetPausePointer(event);
  }, true);
  document.addEventListener('pointerup', event => {
    if (!event.isTrusted || event.button !== 0) return;
    const onStart = event.composedPath().includes(startButton) && !startButton.disabled;
    if (sameStartPointer(startPress, event)) {
      if (event.isPrimary && onStart) {
        const press = startPress;
        press.released = press.legacy = true;
        // A legacy click lacks a pointer ID. Infer it only in this release turn.
        setTimeout(() => { press.legacy = false; }, 0);
      } else startSeries = startPress = null;
    }
    const owner = pausePointerDown.get(event.pointerId);
    pausePointerDown.delete(event.pointerId);
    if (!owner || !onStart) return;
    const press = { id: event.pointerId, type: event.pointerType, owner };
    // Keep the latest release per device type for a click that carries its ID.
    pausePointerUp.set(press.type, press);
    // A legacy MouseEvent has no pointer ID. Match only in the release turn.
    legacyPauseClick = press;
    setTimeout(() => { if (legacyPauseClick === press) legacyPauseClick = null; }, 0);
  }, true);

  function armPauseKeyClick(owner, down, activation = down) {
    const press = pauseKeyClick = owner ? { owner, down, activation } : null;
    if (press) setTimeout(() => { if (pauseKeyClick === press) pauseKeyClick = null; }, 0);
  }

  function takePauseIntent(event, count) {
    if (!event.isTrusted) return null;
    const legacy = event.pointerId === undefined;
    const pointer = legacy ? count && legacyPauseClick : pausePointerUp.get(event.pointerType);
    if (pointer && (legacy || event.pointerId === pointer.id)) {
      forgetPauseRelease(pointer);
      return pointer.owner;
    }
    if (event.detail !== 0 || event.pointerId >= 0) return null;
    const key = pauseKeyClick;
    pauseKeyClick = null;
    return key && !key.down.defaultPrevented && !key.activation.defaultPrevented ? key.owner : null;
  }

  function takeStartPress(event, count) {
    const press = startPress;
    startPress = null;
    if (!count || event.button !== 0 || !press?.released) return null;
    return (event.pointerId === undefined ? press.legacy : sameStartPointer(press, event)) ? press : null;
  }

  function atAdvancedQuestion(timer) {
    return nextGesture?.timer === timer && nextGesture.context === endContext &&
      timer.state === 'ready' && nextGesture.question === timer.question;
  }

  startButton.addEventListener('keydown', event => {
    enterDown = null;
    if (event.key === ' ' && event.isTrusted && !event.repeat) {
      spaceDown = !event.isComposing && !event.defaultPrevented && renderedPause ?
        { owner: renderedPause, event } : null;
    }
    if (event.key !== 'Enter' || !event.isTrusted || event.isComposing || event.defaultPrevented) return;
    if (event.repeat) {
      // This button can change action after the first native Enter click.
      event.preventDefault();
      return;
    }
    const { timer } = room();
    if (nextGesture?.enter) nextGesture = null;
    enterDown = { event, timer, question: timer.question, state: timer.state, context: endContext };
    armPauseKeyClick(renderedPause, event);
  });
  startButton.addEventListener('keyup', event => {
    if (!event.isTrusted) return;
    if (event.key === ' ') {
      const press = spaceDown;
      spaceDown = null;
      armPauseKeyClick(!event.isComposing && document.activeElement === startButton ? press?.owner : null,
        press?.event, event);
      return;
    }
    if (event.key !== 'Enter') return;
    enterDown = null;
    if (nextGesture?.enter) nextGesture = null;
  });
  startButton.addEventListener('blur', () => {
    enterDown = null;
    spaceDown = null;
    pauseKeyClick = null;
  });
  startButton.addEventListener('click', event => {
    const { timer } = room();
    const count = event.isTrusted && event.detail > 0 ? event.detail : 0;
    const enter = Boolean(event.isTrusted && event.detail === 0 && enterDown?.timer === timer &&
      enterDown.question === timer.question && enterDown.state === timer.state &&
      enterDown.context === endContext && !enterDown.event.defaultPrevented);
    enterDown = null;
    const pause = takePauseIntent(event, count);
    const pointer = takeStartPress(event, count);
    const series = startSeries;
    startSeries = null;
    if (pause && (pause !== renderedPause || !ownsPause(pause, timer) || !busy(timer))) return;
    // Only the next click from the same pointer can continue this Start's series.
    // A new detail-1 click can Pause immediately, even in the same clock tick.
    if (series && pause === series.owner && sameStartPointer(pointer, series.pointer) &&
        count === series.count + 1) {
      series.count = count;
      startSeries = series;
      return;
    }
    if (count > 1 && atAdvancedQuestion(timer) && count === nextGesture.count + 1) {
      // Continue to recognize the same pointer series if it has more than two clicks.
      nextGesture.count = count;
      return;
    }
    nextGesture = null;
    const starting = pointer && timer.state === 'ready';
    const previous = timer.question;
    startAction();
    if (starting && busy(timer) && ownsPause(renderedPause, timer)) {
      startSeries = { pointer, owner: renderedPause, count };
    }
    // Only a successful Next creates a guard. Room changes invalidate its context.
    if ((count || enter) && timer.state === 'ready' && timer.question === previous + 1) {
      nextGesture = { timer, question: timer.question, context: endContext, count, enter };
    }
  });
  function questionInProgress(timer) {
    return timer.preset.questions && (timer.state === 'running' ||
      (timer.state === 'paused' && timer.phase === 'running'));
  }

  function stopQuestion(timer, time, due) {
    cancelSound();
    hideCue();
    const events = due.concat(timer.stop(time));
    // A warning due on the instant of End belongs to a question that is over: no command after a stop.
    if (timer.state === 'finished') dispatch(events, time);
    beat();
  }

  function repairHiddenStopFocus(stop, ownedFocus) {
    if (!ownedFocus || !stop.hidden) return;
    const focused = document.activeElement;
    if ((focused !== stop && focused !== document.body) || document.querySelector('dialog[open]')) return;
    const start = $('start');
    if (canFocusTerminalTarget(start)) start.focus();
    else repairTerminalFocus(stop);
  }

  $('stop').addEventListener('click', () => {
    if (pendingConfirm || $('confirm').open || !renderedStop) return;
    // Own the action from the label's render, not the state reached by tick.
    const { number, timer, preset, question, context, cancel } = renderedStop;
    const time = now();
    const stop = $('stop');
    const ownedFocus = document.activeElement === stop;
    // A notification change swaps the preset object but not the round, so compare the round itself.
    if (number !== active || timer !== room().timer || preset.id !== timer.preset.id ||
        question !== timer.question || context !== endContext) {
      render(time);
      repairHiddenStopFocus(stop, ownedFocus);
      return;
    }

    const due = timer.tick(time);
    if (cancel) {
      if (timer.state === 'preparing' || (timer.state === 'paused' && timer.phase === 'preparing')) {
        stopQuestion(timer, time, due);
      } else {
        // Expiry won. Keep normal cue routing and require a new End click.
        dispatch(due, time);
        render(time);
        syncWake();
      }
      repairHiddenStopFocus(stop, ownedFocus);
      return;
    }
    dispatch(due, time);
    if (due.length) {
      render(time);
      syncWake();
    }
    if (!questionInProgress(timer)) return;

    const relays = isRelays(preset.id);
    const endLabel = relays ? 'End ' + relaySlotName(question).toLowerCase() : 'End question';
    showConfirm(endLabel + (relays ? '?' : ' ' + question + '?'),
      room().name + '. A running clock keeps counting while this dialog is open.',
      endLabel, acceptedAt => {
        // Reject a replaced room/timer or a new run, even if its question number is unchanged.
        if (context !== endContext || room().timer !== timer ||
          timer.preset.id !== preset.id || timer.question !== question || !questionInProgress(timer)) return;
        const dueAtAcceptance = timer.tick(acceptedAt);
        if (!questionInProgress(timer)) {
          // Expiry wins. In particular, do not cancel a finish cue waiting for audio.
          dispatch(dueAtAcceptance, acceptedAt);
          render(acceptedAt);
          syncWake();
          return;
        }
        const stop = $('stop');
        const restoreEndFocus = document.activeElement === stop;
        stopQuestion(timer, acceptedAt, dueAtAcceptance);
        if (!$('start').disabled) $('start').focus();
        // Keep the existing final End handoff when close restored its own button.
        else if (restoreEndFocus) repairTerminalFocus(stop);
      }, true);
  });
  $('redo').addEventListener('click', () => {
    cancelSound();
    hideCue();
    room().timer.redo();
    beat();
    $('start').focus();
  });
  const confirmDialog = $('confirm');

  function showConfirm(title, detail, label, action, atSubmit = false) {
    // A closed dialog can still have a native close event queued.
    if (pendingConfirm || confirmDialog.open) return;
    setText($('confirm-title'), title);
    setText($('confirm-text'), detail);
    setText($('confirm-yes'), label);
    pendingConfirm = { action, atSubmit };
    confirmDialog.returnValue = 'cancel';
    confirmDialog.showModal();
  }

  $('reset').addEventListener('click', () => {
    const { timer } = room();
    showConfirm('Reset ' + timer.preset.title + '?',
      timer.preset.questions ? 'This returns the room to question 1.' : 'This restores the starting duration.',
      'Reset timer', () => {
        cancelSound();
        hideCue();
        timer.reset();
        beat();
        $('start').focus();
      });
  });
  confirmDialog.addEventListener('submit', event => {
    // End uses the acceptance instant, not the later queued close notification.
    if (!confirmDialog.open || !pendingConfirm?.atSubmit || event.submitter !== $('confirm-yes')) return;
    event.preventDefault();
    const acceptedAt = now();
    const { action } = pendingConfirm;
    confirmDialog.close('yes');
    action(acceptedAt);
  });
  confirmDialog.addEventListener('close', () => {
    const confirmation = pendingConfirm;
    pendingConfirm = null;
    if (confirmDialog.returnValue === 'yes' && !confirmation?.atSubmit) confirmation?.action();
  });

  function setPreset(id) {
    cancelSound();
    hideCue();
    const entry = room();
    // Each round type remembers this room's own notification choices.
    const cues = entry.cuesBy[id] || cuesForNewRoom(id, entry.custom);
    entry.cuesBy[id] = cues;
    entry.timer = new Timer(makePreset(id, cfgFor(entry.custom, id), cues));
    render();
    saveSettings();
  }

  $('preset').addEventListener('change', event => {
    if (event.target.value === 'custom') {
      event.target.value = room().timer.preset.id;
      openCustom();
    } else setPreset(event.target.value);
  });
  function openCustom() {
    const { custom: config } = room();
    $('hours').value = Math.floor(config.total / 3600);
    $('minutes').value = Math.floor(config.total / 60) % 60;
    $('seconds').value = config.total % 60;
    for (const input of $('custom-form').querySelectorAll('[name=mark]')) input.checked = config.marks.includes(Number(input.value));
    setText($('custom-error'), '');
    $('custom').showModal();
  }
  $('custom-open').addEventListener('click', openCustom);
  $('custom-cancel').addEventListener('click', () => $('custom').close());
  $('custom-form').addEventListener('submit', event => {
    event.preventDefault();
    const total = Number($('hours').value) * 3600 + Number($('minutes').value) * 60 + Number($('seconds').value);
    const marks = new FormData(event.currentTarget).getAll('mark').map(Number);
    try { makePreset('custom', { total, marks }); }
    catch (error) { setText($('custom-error'), error.message); return; }
    room().custom = { total, marks };
    // T2 (Astra B17): the new warnings replace the old ones, and this room's other choices for Custom
    // (visual only, countdown, halfway) are kept instead of being thrown away.
    room().cuesBy.custom = normalizeCues({ ...(room().cuesBy.custom || {}), marks }, 'custom', { total, marks });
    $('custom').close();
    setPreset('custom');
  });

  function toggleMute() {
    settings.muted = !settings.muted;
    if (settings.muted) cancelSound();
    else retireSoundTest();
    applySettings();
    render();
    saveSettings();
  }
  $('mute').addEventListener('click', toggleMute);
  $('test-sound').setAttribute('aria-describedby', 'audio-status');
  $('test-sound').addEventListener('click', () => {
    // Read the selected model, not the disabled flag or an old render.
    if (live(room().timer)) return;
    const test = { status: 'Waiting for browser audio.' };
    const requested = now();
    const selected = active;
    const setStatus = status => {
      test.status = status;
      renderSoundTest();
    };
    const play = () => {
      if (currentTest !== test || selected !== active || live(room().timer)) return;
      if (settings.muted || !settings.volume) return setStatus('No sample played. Audio is muted or at zero volume.');
      if (timerCueHasChannel()) return setStatus('No sample played. Timer cue has priority.');
      if (now() - requested > 1500 || !audio.ready) return setStatus('No sample played. Try Test sound again.');
      try {
        sampleOwnsAudio = true;
        playShown({ tone: 'test', label: 'Sound test', full: 'Sound test.', kind: 'test' });
        setStatus('Sample requested. Confirm you heard it.');
      } catch {
        retireSoundTest();
        currentTest = test;
        setStatus('No sample confirmed. Try Test sound again.');
      }
    };
    currentTest = test;
    renderSoundTest();
    if (settings.muted || !settings.volume || timerCueHasChannel() || audio.ready || !audio.pending) play();
    else audio.pending.then(play);
    setTimeout(() => {
      if (currentTest !== test) return;
      currentTest = null;
      renderSoundTest();
    }, 2200);
  });
  // A genuine click works for touch, keyboard, and mouse activation. Never try on load.
  document.addEventListener('click', event => {
    // End-dialog choices must not unlock or retry audio.
    if (pendingConfirm?.atSubmit && event.target.closest?.('dialog') === confirmDialog) return;
    if (event.target?.closest?.('#test-sound') && live(room().timer)) return;
    if (event.isTrusted && !audio.ready) audio.unlock();
    // T2 (Astra B15, Carbon 12): a screen wake lock the browser refused or dropped is asked for again on the
    // proctor's next tap, instead of staying off for the rest of the round.
    if (event.isTrusted && wakeAttempt && ['denied', 'released'].includes(wakeAttempt.state) && shouldHold()) {
      wakeAttempt = null;
      syncWake();
    }
  }, true);

  // ---------- Audio options ----------
  function openAudioOptions() {
    $('audio-options').showModal();
    renderAudio();
  }
  $('audio-open').addEventListener('click', openAudioOptions);
  $('audio-open-2').addEventListener('click', openAudioOptions);
  for (const [value, label] of Object.entries(SOUND_STYLES)) $('sound-style').append(new Option(label, value));

  function preview(event, options, what) {
    const status = $('preview-status');
    if (live(room().timer)) return setText(status, 'Previews are off while this room\'s clock is live.');
    if (settings.muted || !settings.volume) return setText(status, 'Audio is muted or at zero volume.');
    if (options.voice === false && settings.sound === 'none') return setText(status, 'Voice only has no tone. Choose a sound to preview it.');
    const go = () => {
      // T2 (Astra B14): check again when the sound is ready. A preview never talks over a clock that has started.
      if (live(room().timer)) return setText(status, 'Previews are off while this room\'s clock is live.');
      if (!audio.ready) return setText(status, 'Browser audio is not ready. Try again.');
      if (timerCueHasChannel()) return setText(status, 'A timer cue is playing. Try again.');
      try {
        sampleOwnsAudio = true;
        playShown(event, options);
        setText(status, 'Playing ' + what + '.');
      } catch { setText(status, 'Could not play the preview.'); }
    };
    if (audio.ready) go();
    else if (audio.pending) audio.pending.then(go);
    else { audio.unlock(); (audio.pending || Promise.resolve()).then(go); }
  }
  $('preview-voice').addEventListener('click', () => preview(
    { tone: 'five', label: 'Five minutes', full: 'Five minutes remaining.', kind: 'preview' },
    { style: 'none', voice: true }, 'the voice'));
  $('preview-style').addEventListener('click', () => preview(
    { tone: 'finish', label: 'Time', full: 'Time. Pencils down.', kind: 'preview' }, {}, 'the ' + settings.cueStyle + ' wording'));
  $('preview-sound').addEventListener('click', () => preview(
    { tone: 'five', label: 'Five minutes', full: 'Five minutes remaining.', kind: 'preview' },
    { voice: false }, 'the sound'));
  $('voice-pick').addEventListener('change', event => {
    settings.voiceURI = event.target.value;
    applySettings();
    saveSettings();
  });
  for (const radio of document.querySelectorAll('[name=cue-style]')) {
    radio.addEventListener('change', () => {
      settings.cueStyle = radio.value === 'full' ? 'full' : 'short';
      applySettings();
      saveSettings();
    });
  }

  $('settings-open').addEventListener('click', () => {
    $('settings').showModal();
    renderAudio();
    syncWake();
  });
  $('about-open').addEventListener('click', () => $('about').showModal());
  window.speechSynthesis?.addEventListener?.('voiceschanged', renderAudio);
  for (const [id, setting, parse] of [
    ['theme', 'theme', el => el.value], ['volume', 'volume', el => Number(el.value)],
    ['voice', 'voice', el => el.checked], ['lead-in', 'leadIn', el => Number(el.value)],
    ['wake', 'wake', el => el.checked], ['sound-style', 'sound', el => el.value],
    ['contrast', 'contrast', el => el.checked], ['colorblind-check', 'colorblind', el => el.checked]
  ]) {
    $(id).addEventListener(id === 'volume' ? 'input' : 'change', event => {
      settings[setting] = parse(event.target);
      if (setting === 'volume' && !settings.volume) cancelSound();
      applySettings();
      saveSettings();
      syncWake();
    });
  }

  $('colorblind').addEventListener('click', () => {
    settings.colorblind = !settings.colorblind;
    applySettings();
    saveSettings();
  });

  // ---------- Profiles, my defaults, export / import ----------
  function applyProfile(name) {
    const source = name === 'mine' ? myDefaults?.settings : PROFILES[name];
    if (!source) return;
    for (const k of profileKeys) if (Object.hasOwn(source, k)) settings[k] = source[k];
    settings.tiebreak = tiebreakSeconds(settings.tiebreak);
    if (name !== 'mine') { settings.voiceURI = ''; settings.contrast = false; }
    const previous = settings.profile;
    settings.profile = name;
    // T2 (Astra B04): a profile sets the shared options and what NEW rooms start with. A room follows the
    // new profile only if it is idle and its choices were never changed from the old profile's. A room that
    // is running or paused, or that a proctor set up by hand (for example All visual only), is left alone,
    // and choices saved for a room's other round types are never thrown away.
    let followed = 0;
    let kept = 0;
    for (const entry of models.values()) {
      const p = entry.timer.preset;
      const untouched = JSON.stringify(normalizeCues(entry.cuesBy[p.id], p.id, entry.custom)) ===
        JSON.stringify(normalizeCues(cuesForNewRoom(p.id, entry.custom, previous), p.id, entry.custom));
      if (live(entry.timer) || !untouched) { kept++; continue; }
      entry.cuesBy[p.id] = cuesForNewRoom(p.id, entry.custom, name);
      entry.timer.setPreset(makePreset(p.id, cfgFor(entry.custom, p.id, keepFor(entry.timer)), entry.cuesBy[p.id]));
      followed++;
    }
    refreshTiebreakRooms();
    notifyKey = queueKey = rulerKey = '';
    applySettings();
    saveSettings();
    render();
    setText($('profile-status'), 'Using the ' + ({ recommended: 'Recommended', legacy: 'Legacy (MAO Timers)', mine: 'My defaults' })[name] +
      ' profile for sound, look and new rooms.' + (kept ? ' ' + kept + ' room' + (kept === 1 ? ' keeps its' : 's keep their') +
      ' own notification choices (in use, or set by hand). Use Notifications, Defaults in a room to reset it.' : ''));
  }
  for (const radio of document.querySelectorAll('[name=profile]')) {
    radio.addEventListener('change', () => { if (radio.checked) applyProfile(radio.value); });
  }
  $('reset-recommended').addEventListener('click', () => applyProfile('recommended'));
  $('save-mine').addEventListener('click', () => {
    const snapshot = {};
    for (const k of profileKeys) snapshot[k] = settings[k];
    myDefaults = { saved: new Date().toISOString(), settings: snapshot, cues: { ...room().cuesBy }, cuesV: cuesVersion };
    let stored = true;
    try { localStorage.setItem(mineKey, JSON.stringify(myDefaults)); } catch { stored = false; }
    settings.profile = 'mine';
    applySettings();
    stored = saveSettings() && stored;
    // T2 (Astra B20): only say "Saved" when the browser really kept it.
    setText($('profile-status'), stored ? 'Saved. New rooms now start from My defaults.' :
      'Kept for this session only: this browser is not storing settings. Use Export settings file to keep them.');
  });

  function exportData() {
    const rooms = Array.from(models.values(), ({ timer, custom, name, cuesBy }) => ({ id: timer.preset.id, custom, name, cues: cuesBy }));
    return { format: 'mu-alpha-theta-timer-settings', version: 2, exported: new Date().toISOString(),
      settings: { ...settings, rooms }, myDefaults };
  }
  $('export-settings').addEventListener('click', () => {
    try {
      const blob = new Blob([JSON.stringify(exportData(), null, 2)], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'mu-alpha-theta-timer-settings.json';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 4000);
      setText($('profile-status'), 'Settings file saved. Import it on each room computer.');
    } catch { setText($('profile-status'), 'This browser could not save the file.'); }
  });
  $('import-settings').addEventListener('click', () => $('import-file').click());

  // T2 (Astra B19): check a settings file before anything is written. Returns an error message or ''.
  function checkImport(data) {
    if (!data || typeof data !== 'object' || data.format !== 'mu-alpha-theta-timer-settings' ||
      typeof data.settings !== 'object' || !data.settings) return 'That file is not a Mu Alpha Theta Timer settings file.';
    if (data.version !== undefined && data.version !== 2) return 'That settings file is from a different version of the timer.';
    const rooms = data.settings.rooms;
    if (rooms !== undefined && (!Array.isArray(rooms) || rooms.length > maxRooms ||
      !rooms.every(r => r && typeof r === 'object' && (Object.hasOwn(titles, r.id) || r.id === 'state-2027-community-service-qa')))) return 'That settings file has rooms this timer cannot use.';
    if (data.myDefaults != null && typeof data.myDefaults !== 'object') return 'That settings file is damaged.';
    return '';
  }

  // Applies a checked file. Both stored records are replaced together or not at all, then the page reloads.
  // Returns an error message, or '' when the data was applied.
  function importData(data) {
    const problem = checkImport(data);
    if (problem) return problem;
    let before = null;
    try {
      before = [localStorage.getItem(key), localStorage.getItem(mineKey)];
      localStorage.setItem(key, JSON.stringify(data.settings));
      if (data.myDefaults) localStorage.setItem(mineKey, JSON.stringify(data.myDefaults));
      else localStorage.removeItem(mineKey);
    } catch {
      try {
        if (before) [key, mineKey].forEach((k, i) => before[i] === null ? localStorage.removeItem(k) : localStorage.setItem(k, before[i]));
      } catch { /* Nothing more can be done. */ }
      return 'Settings could not be stored in this browser, so nothing was changed.';
    }
    leaving = true;
    location.reload();
    return '';
  }

  // T2 (Astra B03): importing replaces every room, so it always asks first, and it says plainly when
  // running or paused clocks would be lost. Nothing changes until the proctor confirms.
  function requestImport(data) {
    const problem = checkImport(data);
    if (problem) return setText($('profile-status'), problem);
    if (pendingConfirm || confirmDialog.open) return setText($('profile-status'), 'Answer the open question first, then import again.');
    const lost = Array.from(models.values()).filter(({ timer }) => live(timer));
    const count = Array.isArray(data.settings.rooms) ? data.settings.rooms.length : 1;
    const warning = lost.length ? 'WARNING: ' + lost.map(entry => entry.name).join(', ') +
      (lost.length === 1 ? ' has a clock' : ' have clocks') + ' running or paused. Importing stops and clears ' +
      (lost.length === 1 ? 'it' : 'them') + '. ' : '';
    showConfirm(lost.length ? 'Import and stop ' + lost.length + ' clock' + (lost.length === 1 ? '' : 's') + '?' : 'Import settings file?',
      warning + 'This replaces all rooms and settings on this computer with the ' + count + ' room' +
      (count === 1 ? '' : 's') + ' and settings in the file.',
      lost.length ? 'Stop clocks and import' : 'Import', () => {
        const error = importData(data);
        if (error) setText($('profile-status'), error);
      });
  }
  $('import-file').addEventListener('change', async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    let data = null;
    try { data = JSON.parse(await file.text()); } catch { /* Reported below. */ }
    requestImport(data);
  });

  function wakeAvailable() {
    return typeof navigator.wakeLock?.request === 'function';
  }

  function renderWake() {
    if (!$('settings').open) return;
    const state = wakeAttempt?.state;
    setText($('wake-status'), !settings.wake ? 'Screen wake lock is off.' : !wakeAvailable() ?
      'Not available here. Set Auto-Lock or sleep manually if needed.' :
      document.visibilityState !== 'visible' ? 'Screen wake lock is inactive while this page is hidden.' :
      state === 'pending' ? 'Requesting a screen wake lock.' :
      state === 'active' ? 'Screen wake lock is active.' :
      state === 'denied' ? 'The browser did not grant a screen wake lock. Check browser or power settings.' :
      state === 'released' ? 'The browser released the screen wake lock.' :
      'Wake lock is requested while any room is preparing or running.');
  }

  function releaseWake(lock) {
    if (lock && !lock.released) lock.release().catch(() => {});
  }

  async function requestWake(attempt) {
    let lock;
    try {
      lock = await navigator.wakeLock.request('screen');
    } catch {
      if (wakeAttempt === attempt) {
        attempt.state = 'denied';
        syncWake();
      }
      return;
    }

    // A new eligibility period may already own a request or a lock.
    if (wakeAttempt !== attempt || !shouldHold()) {
      releaseWake(lock);
      if (wakeAttempt === attempt) syncWake();
      return;
    }

    if (lock.released) {
      attempt.state = 'released';
    } else {
      attempt.lock = lock;
      attempt.state = 'active';
      lock.addEventListener('release', () => {
        if (wakeAttempt !== attempt || attempt.lock !== lock) return;
        attempt.lock = null;
        attempt.state = 'released';
        syncWake();
      }, { once: true });
    }
    renderWake();
  }

  function syncWake() {
    if (!shouldHold() || !wakeAvailable()) {
      const lock = wakeAttempt?.lock;
      wakeAttempt = null; // Retire ownership before releasing or settling.
      releaseWake(lock);
    } else if (!wakeAttempt) {
      // Keep denied and released attempts until the next eligibility period.
      wakeAttempt = { state: 'pending', lock: null };
      requestWake(wakeAttempt);
    }
    renderWake();
  }

  // Large layout is operator intent. Fullscreen is a separately owned browser state.
  let projectionWanted = false;
  let projectionIntent = 0;
  let projectorFullscreen = false;
  let projectionOperation = null;

  function observeProjection() {
    const rootIsFullscreen = document.fullscreenElement != null &&
      document.fullscreenElement === document.documentElement;
    const op = projectionOperation;
    if (op?.kind === 'enter' && op.lostAt === null) {
      if (rootIsFullscreen) op.sawRoot = true;
      else if (op.sawRoot) op.lostAt = projectionIntent;
    }
    if (projectorFullscreen && !rootIsFullscreen) {
      projectorFullscreen = false;
      // Browser exit closes the owned view. Our own pending exit is already
      // accounted for, and must not cancel a newer windowed view.
      if (op?.kind !== 'exit') projectionWanted = false;
    }
    return rootIsFullscreen;
  }

  function renderProjection() {
    const button = $('project');
    const layout = document.body.classList;
    if (layout.contains('projecting') !== projectionWanted) {
      layout.toggle('projecting', projectionWanted);
      button.setAttribute('aria-pressed', String(projectionWanted));
      syncOperatorReadbackVisibility();
      // Only refresh the terminal copy when switching layouts, not the clock or focus.
      const { timer } = room();
      const s = timer.snapshot(now());
      if (isFinalQuestion(timer.preset, s)) renderFinalQuestionLabels(s, isRelays(timer.preset.id));
    }
    const op = projectionOperation;
    const closing = projectorFullscreen && op?.kind === 'exit';
    const opening = op?.kind === 'enter';
    let label = closing ? 'Projector (fullscreen closing)' :
      projectorFullscreen ? 'Exit fullscreen' : 'Projector';
    if (projectionWanted) {
      label = closing ? 'Exit projector (fullscreen closing)' :
        projectorFullscreen ? 'Exit projector (fullscreen)' :
        opening ? 'Exit projector (opening fullscreen)' : 'Exit projector (windowed)';
    }
    setText(button, label);
  }

  function settleProjection(op, succeeded) {
    if (projectionOperation !== op) return;
    const rootIsFullscreen = observeProjection();
    projectionOperation = null;
    if (op.kind === 'enter' && succeeded) {
      if (rootIsFullscreen && op.lostAt === null) {
        projectorFullscreen = true;
        // A canceled entry can still be granted. Unwind only our own entry.
        if (!projectionWanted) beginProjectionOperation('exit');
      } else if (projectionIntent === (op.lostAt ?? op.intent)) {
        // A successful entry already lost before its promise callback.
        projectionWanted = false;
      }
    }
    renderProjection();
  }

  function beginProjectionOperation(kind) {
    if (projectionOperation || (kind === 'exit' &&
      (!projectorFullscreen || document.fullscreenElement !== document.documentElement))) return;
    const op = { kind, intent: projectionIntent, sawRoot: false, lostAt: null };
    projectionOperation = op;
    try {
      const result = kind === 'enter' ?
        document.documentElement.requestFullscreen() : document.exitFullscreen();
      Promise.resolve(result).then(
        () => settleProjection(op, true),
        () => settleProjection(op, false)
      );
    } catch {
      settleProjection(op, false);
    }
  }

  function project() {
    observeProjection();
    if (!projectionWanted && projectorFullscreen && !projectionOperation) {
      // The browser kept fullscreen after an exit attempt. Retry on demand.
      beginProjectionOperation('exit');
    } else {
      projectionWanted = !projectionWanted;
      projectionIntent++;
      if (!projectionWanted && projectorFullscreen && !projectionOperation) {
        beginProjectionOperation('exit');
      } else if (projectionWanted && !projectionOperation && !document.fullscreenElement &&
        document.fullscreenEnabled !== false && typeof document.documentElement.requestFullscreen === 'function' &&
        typeof document.exitFullscreen === 'function') {
        // Only a fresh gesture starts an entry. Reentry during an exit keeps
        // the large layout windowed; awaiting the exit can lose activation.
        beginProjectionOperation('enter');
      }
    }
    renderProjection();
  }
  document.addEventListener('fullscreenchange', () => {
    observeProjection();
    renderProjection();
  });
  $('project').addEventListener('click', project);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      // Leave native dialog cancellation and browser fullscreen Escape alone.
      if (!event.defaultPrevented && !document.querySelector('dialog[open]')) {
        const rootIsFullscreen = observeProjection();
        if (projectionWanted && !(rootIsFullscreen &&
          (projectorFullscreen || (projectionOperation?.sawRoot && projectionOperation.lostAt === null)))) {
          projectionWanted = false;
          projectionIntent++;
        }
        renderProjection();
      }
      return;
    }
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
      document.querySelector('dialog[open]') || event.target.closest?.('select, input, textarea, a, [contenteditable]')) return;
    const k = event.key.toLowerCase();
    if (k === ' ') {
      // Focused controls own Space. Let the browser deliver any activation click.
      if (event.defaultPrevented || $('start').disabled ||
        event.target.closest?.('button, summary, audio[controls], video[controls], [role~="button"]')) return;
      event.preventDefault();
      if (event.isTrusted && !audio.ready) audio.unlock();
      startAction();
    } else if (k === 'f' && !event.defaultPrevented) project();
    else if (k === 'm') toggleMute();
  });

  // T2 (Carbon 7) / t56703: rooms now come back after a reload, so the browser only asks before closing when
  // this browser is not storing anything (then a reload really would wipe a live round).
  window.addEventListener('beforeunload', event => {
    if (leaving || storageOk || !Array.from(models.values()).some(({ timer }) => live(timer))) return;
    event.preventDefault();
    event.returnValue = '';
  });
  window.addEventListener('pagehide', () => { saveSettings(); });
  // T2 (Carbon 4): iPad can suspend audio while the page is away. Ask for it back on return.
  document.addEventListener('visibilitychange', () => {
    try {
      if (document.visibilityState === 'visible' && audio.context && audio.context.state !== 'running') {
        audio.context.resume().catch(() => {});
      }
    } catch { /* Audio stays off until the next tap. */ }
  });
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pageshow', event => {
    // A page brought back from the browser's Back list no longer owns the clocks: load it fresh.
    if (event.persisted && lockManager) location.reload();
    else beat();
  });
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    $('install').hidden = false;
  });
  $('install').addEventListener('click', async () => {
    const prompt = installPrompt;
    installPrompt = null;
    $('install').hidden = true;
    try { await prompt?.prompt(); } catch { /* Browser install menu remains available. */ }
  });
  window.addEventListener('appinstalled', () => { installPrompt = null; $('install').hidden = true; });
  // The single-file download has no service worker; the hosted site caches itself for offline use.
  if (!window.MAT_SINGLE_FILE && location.protocol !== 'file:' && navigator.serviceWorker) {
    navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then(() => {
      setText($('offline-status'), 'Site files are cached for offline use on this device.');
    }).catch(() => {
      setText($('offline-status'), 'Offline cache did not start. Keep a local copy as a backup.');
    });
  } else if (window.MAT_SINGLE_FILE) {
    setText($('offline-status'), 'This single file works offline. Keep it on the device and double-click to open.');
  }

  // ---------- t56703 POP-OUT PROJECTOR WINDOW (control side) ----------
  // The control window sends what the stage shows (clock, state, cue strip, look) to the projector window
  // whenever it changes. The projector window has no clock of its own, so closing it never stops a round.
  // Every message names its control window, and each control window has its own projector window, so two
  // control windows never draw on the same projector. The name survives a reload of this tab.
  let controlId = '';
  try { controlId = sessionStorage.getItem('mat-timer-control') || ''; } catch { /* Storage is optional. */ }
  if (!controlId) {
    controlId = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    try { sessionStorage.setItem('mat-timer-control', controlId); } catch { /* A new name after each reload. */ }
  }
  let channel = null;
  try { channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(channelName) : null; } catch { channel = null; }

  function popSnapshot() {
    const root = document.documentElement.dataset;
    const banner = $('cue-banner');
    return {
      theme: root.theme, design: root.design, contrast: root.contrast, colorblind: root.colorblind,
      room: $('room-name').textContent, mode: $('mode-name').textContent,
      counter: $('counter').hidden ? '' : $('counter').textContent,
      digits: $('digits').textContent, long: $('digits').classList.contains('long'), lead: $('digits').classList.contains('lead'),
      label: $('clock-label').textContent, stage: $('stage').dataset.stage, state: $('stage').dataset.state,
      tag: $('state-tag').dataset.tag, tagText: $('state-tag-text').textContent, icon: $('state-tag').firstElementChild.textContent,
      muted: !$('muted-flag').hidden, fill: $('ruler-fill').style.width,
      cue: { seq: cueSeq, show: banner.classList.contains('show'), text: banner.textContent,
        visualOnly: banner.dataset.visualOnly === 'true', hold: cueHold }
    };
  }

  function sendPopout(force = false) {
    if (control === 'standby') return;
    const open = popup && !popup.closed;
    if (!open && !(channel && now() - popupHeard < 10000)) return;
    const snap = popSnapshot();
    const k = JSON.stringify(snap);
    if (!force && k === popKey) return;
    popKey = k;
    const message = { type: 'mat-projector', from: controlId, snap };
    try { channel?.postMessage(message); } catch { /* The direct route below still works. */ }
    try { if (open) popup.postMessage(message, location.origin === 'null' ? '*' : location.origin); } catch { /* Window closed meanwhile. */ }
  }

  function heardFromPopout(source) {
    popupHeard = now();
    if (source && source !== window && typeof source.postMessage === 'function') popup = source;
    sendPopout(true);
  }
  window.addEventListener('message', event => {
    // Only our own page (same origin; 'null' for the single file) may ask for the clock.
    if (event.data?.type === 'mat-projector-hello' && event.source && event.source !== window && event.origin === location.origin) heardFromPopout(event.source);
  });
  channel?.addEventListener('message', event => { if (event.data?.type === 'mat-projector-hello') heardFromPopout(null); });

  $('popout').addEventListener('click', () => {
    if (popup && !popup.closed) { try { popup.focus(); } catch { /* Ignore. */ } sendPopout(true); return; }
    let url = 'index.html?view=projector';
    try { const u = new URL(location.href); u.searchParams.set('view', 'projector'); u.hash = ''; url = u.href; } catch { /* Relative URL. */ }
    let opened = null;
    try { opened = window.open(url, 'mat-projector-' + controlId, 'popup=yes,width=1280,height=760'); } catch { opened = null; }
    if (!opened) {
      clockNotice = 'The browser blocked the projector window. Allow pop-ups for this page, then press Projector window again.';
    } else {
      popup = opened;
      popKey = '';
    }
    render();
  });

  // Read-only hooks for automated checks (no effect on timing).
  window.MATTimerDebug = Object.freeze({
    cueLog, settings, rooms: () => Array.from(models, ([id, e]) => ({ id, name: e.name, preset: e.timer.preset.id,
      state: e.timer.state, cues: e.timer.preset.cues, schedule: e.timer.preset.schedule })),
    active: () => active, exportData, importData, myDefaults: () => myDefaults,
    // T2 hooks for the tests.
    audio, now, checkImport, requestImport, onScreen, missed: () => missed,
    clockNotice: () => clockNotice, timer: number => models.get(number ?? active)?.timer
  });

  // ---------- One control tab ----------
  // Two tabs would speak every cue twice and save over each other. A browser lock lets one tab run the clocks;
  // another tab says so and can take over. The lock goes by itself when its tab closes or crashes.
  const lockManager = typeof navigator.locks?.request === 'function' ? navigator.locks : null;
  const takeKey = 'mat-timer-take-over';

  function standBy() {
    control = 'standby';
    cancelSound();
    hideCue();
    syncWake();
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close('cancel');
    for (const el of document.querySelectorAll('.masthead, .workspace')) el.inert = true;
    $('other-tab').hidden = false;
    $('other-tab-take').focus();
  }

  // A reload can ask before the old page has let go, so ask for two seconds before giving way.
  function claimControl(take, tries = 8) {
    control = 'waiting';
    lockManager.request('famat-mat-timer-control', take ? { steal: true } : { ifAvailable: true }, lock => {
      if (!lock) {
        if (tries > 1) setTimeout(() => claimControl(false, tries - 1), 250);
        else standBy();
        return undefined;
      }
      control = 'held';
      saveSettings();
      return new Promise(() => {}); // Kept until this page closes or another tab takes over.
    }).catch(() => {
      if (control === 'held') return standBy(); // Another tab took over.
      control = 'shared'; // This browser refuses locks here (some do for a file on disk): warn instead.
      saveSettings();
    });
  }
  $('other-tab-take').addEventListener('click', () => {
    try {
      sessionStorage.setItem(takeKey, '1');
      location.reload(); // Reads the other tab's latest save, then takes over.
    } catch { setText($('other-tab-text'), 'Close the other tab, then reload this page.'); }
  });
  window.addEventListener('storage', event => {
    if (event.key !== key || control !== 'shared' || leaving) return;
    otherTab = true;
    render();
  });
  if (lockManager) {
    let take = false;
    try { take = sessionStorage.getItem(takeKey) === '1'; sessionStorage.removeItem(takeKey); } catch { /* Ask normally. */ }
    claimControl(take);
  }

  applySettings();
  syncHiddenBeat();
  beat();
  setInterval(beat, 100);

  // ---------- t56703 POP-OUT PROJECTOR WINDOW (projector side) ----------
  // Runs instead of the app in a window opened with ?view=projector. Draws only the stage: room, round, the
  // big clock, the state tag and the cue strip, in the control window's look (colorblind / high contrast
  // included). It stores nothing and makes no sound. Click or press F for fullscreen.
  function projectorView() {
    const body = document.body;
    body.classList.add('popout', 'projecting');
    // These lines are not sent to this window, so they would keep their start-up words ("Ready", "Ready to
    // start") at Time. The state tag, the clock and the cue strip carry the state here.
    for (const el of [$('status'), document.querySelector('.stage-bottom')]) el.hidden = true;
    $('room-name').tabIndex = -1; // Not a control in this window.
    document.title = 'Projector - Mu Alpha Theta Timer';
    const root = document.documentElement;
    const banner = $('cue-banner');
    const wait = $('popout-wait');
    let seq = null;
    let hideTimer = null;
    let heard = 0;
    // The control window put its name in this window's name. Opened from a file on disk, only the shared channel
    // works, so without the name this window would wait four seconds before it trusted the first message.
    const named = /^mat-projector-(.+)$/.exec(String(window.name || ''));
    let owner = named ? named[1] : null;
    const opened = Date.now();
    let bc = null;
    try { bc = typeof BroadcastChannel === 'function' ? new BroadcastChannel(channelName) : null; } catch { bc = null; }
    const put = (el, value) => { if (el.textContent !== value) el.textContent = value; };
    const apply = snap => {
      if (!snap || typeof snap !== 'object') return;
      heard = Date.now();
      if (!wait.hidden) wait.hidden = true;
      for (const k of ['theme', 'design', 'contrast', 'colorblind']) if (typeof snap[k] === 'string' && root.dataset[k] !== snap[k]) root.dataset[k] = snap[k];
      put($('room-name'), String(snap.room || ''));
      put($('mode-name'), String(snap.mode || ''));
      put($('counter'), String(snap.counter || ''));
      $('counter').hidden = !snap.counter;
      put($('digits'), String(snap.digits || ''));
      $('digits').classList.toggle('long', Boolean(snap.long));
      $('digits').classList.toggle('lead', Boolean(snap.lead));
      put($('clock-label'), String(snap.label || ''));
      $('stage').dataset.stage = String(snap.stage || 'normal');
      $('stage').dataset.state = String(snap.state || 'ready');
      $('state-tag').dataset.tag = String(snap.tag || 'ready');
      put($('state-tag-text'), String(snap.tagText || ''));
      put($('state-tag').firstElementChild, String(snap.icon || ''));
      $('muted-flag').hidden = !snap.muted;
      $('ruler-fill').style.width = typeof snap.fill === 'string' && /^[\d.]+%$/.test(snap.fill) ? snap.fill : '0%';
      const c = snap.cue || {};
      if (!c.show) {
        banner.classList.remove('show');
      } else if (c.seq !== seq || !banner.classList.contains('show')) {
        put(banner, String(c.text || ''));
        banner.dataset.visualOnly = String(Boolean(c.visualOnly));
        banner.classList.remove('show');
        void banner.offsetWidth;
        banner.classList.add('show');
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => banner.classList.remove('show'), Math.min(10000, Math.max(1000, Number(c.hold) || 2600)));
      }
      seq = c.seq;
    };
    window.addEventListener('message', event => {
      if (event.source !== window.opener || event.origin !== location.origin || event.data?.type !== 'mat-projector') return;
      owner = event.data.from;
      apply(event.data.snap);
    });
    // The shared channel reaches every control window. Follow the one that opened this window; take another
    // one only when ours has gone quiet (its tab was closed and the timer opened again).
    bc?.addEventListener('message', event => {
      if (event.data?.type !== 'mat-projector') return;
      if (event.data.from !== owner && Date.now() - Math.max(heard, opened) < channelQuiet) return;
      owner = event.data.from;
      apply(event.data.snap);
    });
    const hello = () => {
      const m = { type: 'mat-projector-hello' };
      try { window.opener?.postMessage(m, location.origin === 'null' ? '*' : location.origin); } catch { /* Opener gone. */ }
      try { bc?.postMessage(m); } catch { /* No channel. */ }
    };
    hello();
    setInterval(() => {
      // Ask again while nothing arrives (for example while the control window reloads).
      if (Date.now() - heard > 1500) hello();
      const stale = Date.now() - heard > channelQuiet;
      if (wait.hidden !== !stale) wait.hidden = !stale;
    }, 1000);
    const toggleFull = () => {
      try {
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen?.();
      } catch { /* Fullscreen not available: the window can be maximised by hand. */ }
    };
    $('stage').addEventListener('click', toggleFull);
    document.addEventListener('keydown', event => { if (event.key.toLowerCase() === 'f') toggleFull(); });
  }
})();
