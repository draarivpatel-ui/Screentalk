// Run with: node tests/boundaries.test.js (also run by tests/rules.test.js)
// Hostile and edge inputs: NaN and fractional ages, smoking-field edge cases, ICS injection,
// WCAG 2.1.4 shortcut scoping, CSP pins, and shipped-file hygiene.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const R = require('../js/rules.js');
const C = require('../js/content.js');
const H = require('../js/rehearse.js');
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { failed++; console.error('  FAIL ' + name + '\n       ' + e.message); process.exitCode = 1; }
}
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const F = (age, extra) => Object.assign({ label: 'Case', age: age, breasts: true, cervix: true, uterus: true, smoking: 'never' }, extra || {});
const M = (age, extra) => Object.assign({ label: 'Case', age: age, prostate: true, smoking: 'never' }, extra || {});
const topic = (p, key, l) => R.evaluate(p, l || 'en').topics.find(t => t.key === key);
const statuses = p => { const o = {}; R.evaluate(p, 'en').topics.forEach(t => { o[t.key] = t.status; }); return o; };
console.log('ScreenTalk boundary and hostile-input checks');

test('fractional ages floor consistently at the thresholds', () => {
  assert.equal(statuses(F(44.9)).breast, 'option');
  assert.equal(statuses(F(45.0)).breast, 'talk-now');
  assert.equal(statuses(F(44.99)).colorectal, 'upcoming');
  assert.equal(statuses(F(45.0)).colorectal, 'talk-now');
});

test('NaN, string and out-of-range ages never throw and never claim a status', () => {
  [NaN, 'abc', {}, null, -5, 999].forEach(a => {
    const r = R.evaluate(F(a), 'en');
    assert.ok(Array.isArray(r.topics), 'age ' + JSON.stringify(a));
    r.topics.forEach(t => assert.ok(Object.values(R.STATUS).includes(t.status)));
  });
});

test('pack-years helper rejects negatives and rounds to tenths', () => {
  assert.equal(R.packYears(-1, 20), 0);
  assert.equal(R.packYears(1, -5), 0);
  assert.equal(R.packYears(0.5, 20), 10);
  assert.equal(R.packYears(1, 19.95), 20);
});

test('lung edge: 19.9 pack-years is an info card at 50, 20 is talk-now', () => {
  const base = { smoking: 'current' };
  assert.equal(statuses(M(50, Object.assign({ packYears: 19.9 }, base))).lung, 'info');
  assert.equal(statuses(M(50, Object.assign({ packYears: 20 }, base))).lung, 'talk-now');
});

test('lung quit rule: 15 years stays USPSTF-eligible, 15.5 and 16 do not', () => {
  const mk = q => topic(M(62, { smoking: 'former', packYears: 30, quitYears: q }), 'lung');
  assert.equal(mk(15).uspstf.differs, false);
  assert.equal(mk(15.5).uspstf.differs, true);
  assert.equal(mk(16).uspstf.differs, true);
  assert.equal(mk(0).uspstf.differs, false);
  assert.equal(mk('').uspstf.differs, true, 'blank quit-year for a former smoker differs');
});

test('legacy smokes boolean still drives smoking status', () => {
  const lung = topic(M(60, { smoking: null, smokes: true, packYears: 30 }), 'lung');
  assert.ok(lung, 'smokes:true behaves like smoking:current when smoking is unset');
  assert.equal(statuses(M(60, { smoking: null, smokes: false, packYears: 30 })).lung, undefined);
});

test('unknown smoking strings degrade to the legacy/never path', () => {
  assert.equal(statuses(M(60, { smoking: 'sometimes', packYears: 30 })).lung, undefined);
  assert.ok(topic(M(60, { smoking: 'sometimes', smokes: true, packYears: 30 }), 'lung'));
});

test('evaluate output embeds no script or angle-bracket injection from the label', () => {
  const r = R.evaluate(F(50, { label: '<img src=x onerror=alert(1)>' }), 'en');
  const s = JSON.stringify(r);
  assert.ok(!s.includes('<img'), 'label must not reach guideline text');
});

test('ICS builder escapes user text and sanitizes the uid', () => {
  const ics = C.buildICS({
    title: 'Talk to Bob; the one with, commas\nand a newline',
    description: 'first line\\second\r\nthird',
    date: new Date(2026, 10, 5), now: new Date(Date.UTC(2026, 10, 1)), uid: 'a;b\r\nINJECTED:evil'
  });
  assert.ok(ics.includes('Bob\\; the one with\\, commas\\nand a newline'));
  assert.match(ics, /UID:[^\r\n]*@screentalk\.local/);
  assert.match(ics, /^UID:[\w.-]+@screentalk\.local$/m, 'uid is reduced to a safe charset');
  assert.ok(!/INJECTED:evil/.test(ics));
});

test('ICS folds long lines at 74 chars with a continuation space', () => {
  const long = 'x'.repeat(200);
  const ics = C.buildICS({ title: long, description: '', date: new Date(2026, 0, 1), now: new Date(Date.UTC(2026, 0, 1)), uid: 'u1' });
  const lines = ics.split('\r\n');
  lines.forEach((ln, i) => {
    assert.ok(ln.length <= 75, 'line ' + i + ' is ' + ln.length);
    if (i > 0 && lines[i - 1].length === 74) assert.equal(ln[0], ' ', 'continuation line must start with a space');
  });
});

test('sanitizePerson clamps hostile fields', () => {
  const p = C.sanitizePerson({ label: 'y'.repeat(200) + '<b>', age: 'abc', id: 'z'.repeat(200) + '\r\nEVIL:1', ppd: 99, years: -3, quitYears: 500, smoking: 'bad', progress: 'bad' }, R.packYears);
  assert.equal(p.label.length <= 24, true);
  assert.equal(p.age, 0);
  assert.ok(!/[\r\n]/.test(p.id));
  assert.equal(p.smoking, 'never');
  assert.equal(p.quitYears, '');
  assert.equal(p.progress, 'not-started');
});

test('rehearsal choose() ignores out-of-range and post-finish picks', () => {
  let s = H.create({ seed: 3, shuffle: false });
  const s2 = H.choose(s, 99);
  assert.deepEqual(s2, s, 'out-of-range pick is a no-op');
  while (!H.isDone(s)) s = H.choose(s, 0);
  const done = H.choose(s, 0);
  assert.deepEqual(done, s, 'picking after the last round is a no-op');
});

test('rehearsal keyboard shortcut is scoped to the component (WCAG 2.1.4)', () => {
  const src = read('js/rehearse-ui.js');
  assert.match(src, /box\.addEventListener\('keydown'/, 'handler is bound to the card, not document/window');
  assert.ok(!/document\.addEventListener\('keydown'|window\.addEventListener\('keydown'/.test(src), 'no global single-key handler');
  assert.match(src, /e\.altKey \|\| e\.ctrlKey \|\| e\.metaKey/, 'modifier guards present');
  assert.match(src, /SELECT/, 'select exclusion present');
});

test('CSP meta blocks everything the app does not need', () => {
  const html = read('index.html');
  const csp = (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /connect-src 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /base-uri 'none'/);
  assert.match(csp, /form-action 'none'/);
});

test('styles.css never sets smooth scrolling and JS honors reduced motion', () => {
  assert.ok(!/scroll-behavior:\s*smooth/.test(read('css/styles.css')));
  const app = read('js/app.js');
  assert.ok(!/scrollIntoView\(\{\s*behavior:\s*'smooth'\s*\}\)/.test(app), 'unconditional smooth scroll');
});

test('no em or en dashes in shipped source files', () => {
  ['index.html', 'sw.js', 'css/styles.css', 'js/app.js', 'js/rules.js', 'js/content.js', 'js/i18n.js', 'js/rehearse.js', 'js/rehearse-ui.js', 'js/evaluation.js'].forEach(f => {
    const t = read(f);
    assert.ok(!t.includes('\u2014'), 'em dash in ' + f);
    assert.ok(!t.includes('\u2013'), 'en dash in ' + f);
  });
});

test('every script index.html loads exists on disk and in the service-worker shell', () => {
  const html = read('index.html');
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
  assert.ok(scripts.length >= 5);
  const sw = read('sw.js');
  scripts.forEach(s => {
    assert.ok(fs.existsSync(path.join(__dirname, '..', s)), s + ' missing on disk');
    assert.ok(sw.includes("'" + s + "'") || sw.includes('"' + s + '"'), s + ' missing from sw SHELL');
  });
});

// ---------- Pass 2 adversarial regressions ----------

test('stored id is constrained to selector-safe characters', () => {
  ['x"', '"]', 'a\\b', 'x[y]', 'id with space', ''].forEach(id => {
    const p = C.sanitizePerson({ id: id, label: 'H', age: 50 }, R.packYears);
    assert.match(p.id, /^[\w-]+$/);
  });
});

test('app.js dedupes colliding ids at load', () => {
  const app = read('js/app.js');
  assert.match(app, /seen\[p\.id\]/);
  assert.match(app, /data-person=/);
});

test('choose() ignores inherited and non-integer option indices', () => {
  const s0 = H.create({ seed: 1, shuffle: false });
  ['constructor', '__proto__', 'length', '0.5', NaN].forEach(k => {
    const s1 = H.choose(s0, k);
    assert.equal(s1.round, s0.round);
    assert.equal(s1.score, s0.score);
  });
});

test('strict numeric coercion: blank, hex, exponent and array forms stay unknown', () => {
  assert.equal(R.packYears(' ', 10), 0);
  assert.equal(R.packYears('0xF', 1), 0);
  assert.equal(R.packYears('1e1', 2), 0);
  assert.equal(R.packYears([5], 2), 0);
  assert.equal(C.sanitizePerson({ smoking: 'former', quitYears: ' ', age: 60 }, R.packYears).quitYears, '');
  assert.equal(C.sanitizePerson({ smoking: 'former', quitYears: '0xF', age: 60 }, R.packYears).quitYears, '');
});

test('evaluate and sanitizePerson never throw on Symbols or throwing getters', () => {
  const r = R.evaluate({ get age() { throw new Error('x'); } });
  assert.deepEqual(r.topics, []);
  const r2 = R.evaluate({ age: Symbol() });
  assert.ok(Array.isArray(r2.topics));
  const p = C.sanitizePerson(new Proxy({}, { get() { throw new Error('x'); } }), R.packYears);
  assert.equal(p.label, 'Family member');
});

test('buildICS escapes a lone carriage return and never emits a raw one inside values', () => {
  const ics = C.buildICS({ title: 'X\rATTENDEE:mailto:e@x', description: 'd', date: new Date(2026, 0, 5), now: new Date(2026, 0, 1), uid: 'u1' });
  ics.split('\r\n').forEach(line => assert.equal(line.indexOf('\r'), -1));
  assert.doesNotMatch(ics, /\rATTENDEE/);
});

test('fold() keeps every physical line at or under 75 octets and never splits a surrogate pair', () => {
  const ics = C.buildICS({ title: 'Remind ' + 'é'.repeat(40) + ' ' + '\u{1f469}\u200d\u{1f469}\u200d\u{1f467}'.repeat(8) + ' about the checkup', date: new Date(2026, 0, 5), now: new Date(2026, 0, 1), uid: 'u1' });
  ics.split('\r\n').forEach(line => {
    assert.ok(Buffer.byteLength(line, 'utf8') <= 75, 'line too long: ' + Buffer.byteLength(line, 'utf8'));
    assert.doesNotMatch(line, /[\uD800-\uDBFF]$/);
    assert.doesNotMatch(line, /^[\uDC00-\uDFFF]/);
  });
});

test('an all-punctuation uid falls back instead of emitting a bare domain', () => {
  const ics = C.buildICS({ title: 't', date: new Date(2026, 0, 5), now: new Date(2026, 0, 1), uid: '!!!' });
  assert.match(ics, /UID:screentalk@screentalk\.local/);
});

test('sw.js only lets index navigations refresh the cached shell page and skips 206 responses', () => {
  const sw = read('sw.js');
  assert.match(sw, /isIndex/);
  assert.match(sw, /status !== 206/);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
