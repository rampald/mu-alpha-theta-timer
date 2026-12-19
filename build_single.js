#!/usr/bin/env node
'use strict';
/* Build the single offline file MuAlphaThetaTimer.html from site\ so both versions stay identical.
 * Usage: node build_single.js [--site <dir>] [--out <file>]
 * Inlines styles.css, timer-core.js, audio.js, app.js; embeds the FAMAT logo and icon as base64;
 * drops the manifest and service worker (a file:// page cannot use them); sets window.MAT_SINGLE_FILE.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : fallback;
};
const site = arg('--site', __dirname);
const out = arg('--out', path.join(__dirname, 'MuAlphaThetaTimer.html'));
const read = name => fs.readFileSync(path.join(site, name), 'utf8');
const dataUri = name => 'data:image/png;base64,' + fs.readFileSync(path.join(site, name)).toString('base64');
const safeScript = code => code.replace(/<\/script/gi, '<\\/script');
const sha = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);

let html = read('index.html');
const css = read('styles.css');
const scripts = ['timer-core.js', 'audio.js', 'app.js'].map(name => [name, read(name)]);

function replaceOnce(source, pattern, replacement, what) {
  const matches = source.match(new RegExp(pattern.source, pattern.flags.replace('g', '') + 'g')) || [];
  if (matches.length !== 1) throw new Error('Expected exactly one ' + what + ', found ' + matches.length);
  return source.replace(pattern, () => replacement);
}

html = replaceOnce(html, /<link rel="stylesheet" href="styles\.css">/, '<style>\n' + css + '\n</style>', 'stylesheet link');
html = replaceOnce(html, /\s*<link rel="manifest" href="manifest\.webmanifest">/, '', 'manifest link');
html = replaceOnce(html, /<link rel="icon" href="icon-192\.png">/, '<link rel="icon" href="' + dataUri('icon-192.png') + '">', 'icon link');
html = replaceOnce(html, /<link rel="apple-touch-icon" href="icon-192\.png">/, '<link rel="apple-touch-icon" href="' + dataUri('icon-192.png') + '">', 'touch icon');
html = replaceOnce(html, /src="famat-logo\.png"/, 'src="' + dataUri('famat-logo.png') + '"', 'logo');
for (const [name] of scripts) {
  html = replaceOnce(html, new RegExp('\\s*<script defer src="' + name.replace('.', '\\.') + '"></script>'), '', name + ' tag');
}
// Scripts run at the end of <body>, which matches the deferred order of the hosted site.
const inline = '<script>window.MAT_SINGLE_FILE = true;</script>\n' +
  scripts.map(([name, code]) => '<script data-source="' + name + '" data-sha="' + sha(code) + '">\n' + safeScript(code) + '\n</script>').join('\n') + '\n';
html = replaceOnce(html, /<\/body>/, inline + '</body>', 'closing body');
html = html.replace('<!doctype html>', '<!doctype html>\n<!-- Mu Alpha Theta Timer - single-file offline build. Built by build_single.js from site\\ (' +
  scripts.map(([n, c]) => n + ' ' + sha(c)).join(', ') + ', styles.css ' + sha(css) + '). Do not edit by hand. -->');

if (/(?:src|href)="(?!data:|#)[^"]+"/i.test(html.replace(/<a [^>]*>/gi, ''))) throw new Error('External reference left in single file');
fs.writeFileSync(out, html, 'utf8');
console.log('Wrote ' + out + ' (' + Buffer.byteLength(html) + ' bytes)');
