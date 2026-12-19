# Mu Alpha Theta Timer

A free, offline-capable proctor clock for Mu Alpha Theta (FAMAT) math competitions and practice.
It runs in any modern browser on a laptop, a classroom projector or an iPad, with no account, no ads and no internet needed once it is on the device.

**Use it online:** https://rampald.github.io/mu-alpha-theta-timer/

**Download (one file, works offline):** [`MuAlphaThetaTimer.html`](MuAlphaThetaTimer.html) - also attached to each [GitHub Release](../../releases).

## Download and open (no install)

1. Download `MuAlphaThetaTimer.html` (on GitHub: open the file, then use the download button, or take it from the latest Release).
2. Save it anywhere, for example the Desktop or a USB stick.
3. Double-click it. It opens in your browser and works with no internet.
4. Settings (room names, notifications, voice, look) are remembered on that computer.

## Install as an app

- **Chrome or Edge (Windows, Mac, Chromebook):** open https://rampald.github.io/mu-alpha-theta-timer/ and choose *Install* in the address bar (or the browser menu > *Install Mu Alpha Theta Timer*). It then opens in its own window and keeps working offline.
- **iPad / iPhone:** open the link in Safari, tap *Share*, then *Add to Home Screen*.

## Features

- Every round type: Team, Individual, Ciphering, Relay, Hustle, Speed Math, Mental Math, Continuous practice, Custom, a one-click Tiebreaker, plus draft State 2027 presets (Ciphering, Math Relays with an option to run them as 2-minute rounds, Mental Math and Speed Math with 1-minute and 15-second warnings). Verify against your event's instructions before use.
- Up to six rooms at once. Click a room's name to rename it; use its x to delete it.
- Short spoken cues by default with a female voice ("Ready." ... "Begin.", "Five minutes", "Second minute", "Time."), or Full wording ("You may begin.", "Five minutes remaining.", "Time. Pencils down."). Any installed voice can be chosen.
- Notifications you choose per room: 15, 10, 5, 3, 2 and 1 minute, 30 and 15 seconds, a 10-second countdown, halfway, each minute or round, and Time. Each one can be **Audio + visual** or **Visual only** (there is no sound-only setting: every cue always shows on screen). Sounds always play, also when the timer's tab is hidden, the page is scrolled or a dialog is open; if the clock is out of view the cue also shows in a strip at the top of the window, and after the tab was hidden the page lists what happened. "Begin" and "Time" are spoken on the clock instant. (Browsers allow sound only after a first tap on the page.)
- Safety for live rounds: setting the computer's clock back (or a small time correction) cannot freeze or shorten a round, importing settings asks first while a clock is running, and one room's settings never change another room's.
- Pleasant synthesized sounds (soft chime, bell, classic beep, or voice only) with a volume control and previews. No sound files, so it works offline.
- Ready countdown (off, 3 s or 5 s) with a large 3-2-1, and Begin exactly when the clock starts.
- Four looks: Scoreboard (default), Chalk & Graph Paper, Swiss Precision, and Classic (like the original MAO Timers). Colorblind mode and High contrast work with every look; no state is shown by color alone.
- Settings profiles: Recommended, Legacy (original MAO Timers) and My defaults, plus Export / Import of a settings file to set up every room computer the same way.
- Projector view (press F), screen wake lock while a clock runs, keyboard shortcuts (Space start/pause, M mute).

## Privacy

The timer collects nothing. There is no student data, no sign-in and no analytics, and the page sends nothing to anyone. Settings stay in the browser's local storage on that device; if the browser will not store them, the timer says so on screen.

One thing to know: if you choose an online "Natural" voice (Edge or Chrome) while connected, the browser's own speech service produces that voice. Offline, the timer only uses voices installed on the device.

## License

MIT - see [LICENSE](LICENSE).

## Credit

Inspired by [MAO Timers](https://mz496.github.io/mao-timers/) by Matthew Zhu (mz496), made for the FAMAT Student Delegates in 2014. This is an independent rebuild; presets follow the legacy app and should be checked against current event instructions.

## For developers

The installable site is the files at the top of this repository (`index.html`, `app.js`, `timer-core.js`, `audio.js`, `styles.css`, `sw.js`, `manifest.webmanifest`, icons). `MuAlphaThetaTimer.html` is generated from those same files by `build_single.js` (`node build_single.js --site . --out MuAlphaThetaTimer.html`), so both versions behave the same. Tests live in `tests/` (`node --test tests/test_core.cjs tests/test_t2.cjs tests/test_t3.cjs`; browser checks use Playwright for Python).
