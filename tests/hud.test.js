/**
 * HUD harness for LifelogOS/index.html — the pure client helpers that carry the
 * hour-block and week-view logic. No DOM: the functions under test are extracted from
 * the shipped file by balanced-brace scan, so the test can never drift from the source.
 *
 * Run: node tests/hud.test.js
 * TZ is forced to IST so isoWithOffset / lastClosedBlock are deterministic off the user's box.
 */
process.env.TZ = 'Asia/Kolkata';

var fs = require('fs');
var path = require('path');
var html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

// the app script is the <script> block with no src=
var scripts = [];
html.replace(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g, function (_, body) { scripts.push(body); return _; });
var js = scripts.sort(function (a, b) { return b.length - a.length; })[0];

/** Return the source of `function NAME(...){...}`, brace-balanced, skipping strings/comments. */
function extract(src, name) {
  var start = src.search(new RegExp('function\\s+' + name + '\\s*\\('));
  if (start < 0) throw new Error('function not found: ' + name);
  var i = src.indexOf('{', start), depth = 0, mode = null;
  for (; i < src.length; i++) {
    var c = src[i], n = src[i + 1];
    if (mode === 'line') { if (c === '\n') mode = null; continue; }
    if (mode === 'block') { if (c === '*' && n === '/') { mode = null; i++; } continue; }
    if (mode === 'str') { if (c === '\\') { i++; continue; } if (c === mode.q) mode = null; continue; }
    if (mode && mode.q) { if (c === '\\') { i++; continue; } if (c === mode.q) mode = null; continue; }
    if (c === '/' && n === '/') { mode = 'line'; i++; continue; }
    if (c === '/' && n === '*') { mode = 'block'; i++; continue; }
    if (c === '"' || c === "'" || c === '`') { mode = { q: c }; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('unbalanced braces in: ' + name);
}

var names = ['pad', 'isoWithOffset', 'floorHour', 'h12', 'mer', 'lastClosedBlock', 'rangeLabel', 'segmentDays', 'normKey', 'topSuggestions', 'mergeTranscript', 'isSlotLogged'];
var starterMatch = js.match(/var STARTER_SUGGESTIONS\s*=\s*\{[\s\S]*?\};/);
var starterCode = starterMatch ? starterMatch[0] : 'var STARTER_SUGGESTIONS = {};';
var combined = 'var HOUR = 3600000;\n' + starterCode + '\n' +
  names.map(function (n) { return extract(js, n); }).join('\n') +
  '\nreturn {' + names.join(',') + ',STARTER_SUGGESTIONS:STARTER_SUGGESTIONS};';
var F = (new Function(combined))();

var pass = 0, fail = 0;
function ck(cond, label, got) {
  if (cond) { console.log('  ok   ' + label); pass++; }
  else { console.log('  FAIL ' + label + (got !== undefined ? '   got: ' + JSON.stringify(got) : '')); fail++; }
}
function group(n) { console.log('\n' + n); }
function at(h, m) { return new Date(2026, 7, 23, h, m || 0, 0); } // local (IST) wall-clock

/* ---------------------------------------------------------------- */
group('time primitives');
ck(F.pad(3) === '03' && F.pad(12) === '12', 'pad zero-fills below 10 only');
ck(F.h12(at(16)) === 4 && F.mer(at(16)) === 'PM', '16:00 is 4 PM');
ck(F.h12(at(0)) === 12 && F.mer(at(0)) === 'AM', 'midnight is 12 AM');
ck(F.h12(at(12)) === 12 && F.mer(at(12)) === 'PM', 'noon is 12 PM');
var fl = F.floorHour(at(17, 49));
ck(fl.getMinutes() === 0 && fl.getSeconds() === 0 && fl.getHours() === 17, 'floorHour zeroes min/sec, keeps the hour');
ck(F.isoWithOffset(new Date(2026, 7, 23, 14, 3, 11)) === '2026-08-23T14:03:11+05:30',
   'isoWithOffset embeds the real IST offset', F.isoWithOffset(new Date(2026, 7, 23, 14, 3, 11)));

/* ---------------------------------------------------------------- */
group('lastClosedBlock  — the block a fresh entry defaults to');
ck(F.lastClosedBlock().getTime() === F.floorHour(new Date()).getTime() - 3600000,
   'is exactly one hour before the top of the current hour');

/* ---------------------------------------------------------------- */
group('rangeLabel  — a 5pm ping is about the "4 – 5 PM" block');
ck(F.rangeLabel(at(16)) === '4 – 5 PM', 'shared meridian collapses to one', F.rangeLabel(at(16)));
ck(F.rangeLabel(at(11)) === '11 AM – 12 PM', 'AM->PM shows both', F.rangeLabel(at(11)));
ck(F.rangeLabel(at(23)) === '11 PM – 12 AM', 'PM->AM across midnight shows both', F.rangeLabel(at(23)));
ck(F.rangeLabel(at(12)) === '12 – 1 PM', 'noon block', F.rangeLabel(at(12)));
ck(F.rangeLabel(at(0)) === '12 – 1 AM', 'midnight block', F.rangeLabel(at(0)));

/* ---------------------------------------------------------------- */
group('segmentDays  — logical days split on the day_start tick, not the calendar');
function r(slot, ds, s) { return { slot: slot, dayStart: !!ds, sentence: s, bucket: 'Needed' }; }
var week = [
  r('2026-08-20T22:00:00+05:30', false, 'leading-untick'),
  r('2026-08-21T07:00:00+05:30', true,  'thu-start'),
  r('2026-08-21T14:00:00+05:30', false, 'thu-mid'),
  r('2026-08-22T06:00:00+05:30', true,  'fri-start'),
  r('2026-08-24T08:00:00+05:30', true,  'sun-start'),
  r('2026-08-24T12:00:00+05:30', false, 'sun-noon')
];
var d = F.segmentDays(week);
ck(d.length === 4, 'four groups: a leading un-ticked run, then one per tick', d.length);
ck(d[0].entries.length === 1 && d[0].entries[0].sentence === 'leading-untick',
   'entries before any tick form their own leading group — nothing hidden');
ck(d[1].entries.map(function (x) { return x.sentence; }).join('+') === 'thu-start+thu-mid',
   'a tick opens a day that runs until the next tick');
ck(d[3].entries.length === 2 && d[3].start === '2026-08-24T08:00:00+05:30',
   'the last day starts at its own tick, spanning the 3-day gap since Friday');
ck(F.segmentDays([]).length === 0, 'empty log yields no days');

/* ---------------------------------------------------------------- */
group('topSuggestions  — past-week top 5 per bucket + starter backfill');
function e(slot, bucket, sentence, pending) {
  return { slot: slot, bucket: bucket, sentence: sentence, _pendingAction: pending || null };
}
var now = Date.parse('2026-12-25T17:00:00+05:30');
var hist = [
  // > 7 days old -> must be excluded
  e('2026-12-18T16:00:00+05:30', 'Wanted', 'old project', null),
  e('2026-12-18T16:00:00+05:30', 'Wanted', 'old project', null),
  // deleted locally -> must be excluded
  e('2026-12-25T10:00:00+05:30', 'Wanted', 'deleted entry', 'delete'),
  // bucket isolation
  e('2026-12-25T12:00:00+05:30', 'Needed', 'dinner', null),
  // case/whitespace folding, keeping latest casing
  e('2026-12-22T14:00:00+05:30', 'Wanted', 'BGMI', null),
  e('2026-12-25T14:00:00+05:30', 'Wanted', ' bgmi  ', null),
  e('2026-12-25T15:00:00+05:30', 'Wanted', 'bgmi', null),
  // tie on frequency (count=2): recency breaks tie (deep work Dec 24 beats anime Dec 20)
  e('2026-12-20T12:00:00+05:30', 'Wanted', 'anime', null),
  e('2026-12-20T13:00:00+05:30', 'Wanted', 'anime', null),
  e('2026-12-24T19:00:00+05:30', 'Wanted', 'deep work', null),
  e('2026-12-24T20:00:00+05:30', 'Wanted', 'deep work', null),
  // remaining single entries to test cap at 5
  e('2026-12-23T18:00:00+05:30', 'Wanted', 'reading', null),
  e('2026-12-24T21:00:00+05:30', 'Wanted', 'exam prep', null),
  e('2026-12-25T16:00:00+05:30', 'Wanted', 'walk', null)
];
var topW = F.topSuggestions(hist, 'Wanted', now, 5, {});
ck(topW.length === 5, 'caps suggestions at 5', topW);
ck(topW.join('|') === 'bgmi|deep work|anime|walk|exam prep',
   'ranks by frequency desc then recency desc, keeping latest casing and excluding old/deleted/other-bucket', topW);

var sparse = [
  e('2026-12-25T14:00:00+05:30', 'Wanted', 'BGMI', null),
  e('2026-12-25T16:00:00+05:30', 'Wanted', '5thSem exam prep', null)
];
var customFb = { Wanted: ['bgmi', 'webseries', 'gyst dev', 'reels', '8 ball pool'] };
var filled = F.topSuggestions(sparse, 'Wanted', now, 5, customFb);
ck(filled.join('|') === '5thSem exam prep|BGMI|webseries|gyst dev|reels',
   'backfills sparse history with starters without case-insensitive duplicates', filled);
ck(filled.indexOf('5thSem exam prep') < filled.indexOf('webseries') && filled.indexOf('BGMI') < filled.indexOf('webseries'),
   'live past-week entries rank ahead of starter fallbacks', filled);

var coldNeeded = F.topSuggestions([], 'Needed', now, 5);
var coldWanted = F.topSuggestions([], 'Wanted', now, 5);
var coldDrifted = F.topSuggestions([], 'Drifted', now, 5);
ck(coldNeeded.length === 5 && coldWanted.length === 5 && coldDrifted.length === 5,
   'ships 5 non-empty starter suggestions for each bucket when local history is empty',
   { n: coldNeeded.length, w: coldWanted.length, d: coldDrifted.length });

/* ---------------------------------------------------------------- */
group('mergeTranscript  — clean voice dictation merge');
ck(F.mergeTranscript('', 'dinner at home') === 'dinner at home', 'empty base yields trimmed spoken text');
ck(F.mergeTranscript('commute,', 'dinner') === 'commute, dinner', 'inserts space when base lacks trailing space');
ck(F.mergeTranscript('commute, ', 'dinner') === 'commute, dinner', 'does not double-space when base ends in space');
ck(F.mergeTranscript('commute', '   ') === 'commute', 'empty spoken text preserves base');

/* ---------------------------------------------------------------- */
group('isSlotLogged  — detects whether single selected hour will update');
ck(F.isSlotLogged(hist, '2026-12-25T12:00:00+05:30') === true, 'finds live entry in slot');
ck(F.isSlotLogged(hist, '2026-12-25T10:00:00+05:30') === false, 'ignores locally deleted entry in slot');
ck(F.isSlotLogged(hist, '2026-12-25T11:00:00+05:30') === false, 'returns false when slot is empty');

console.log('\nHUD: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
