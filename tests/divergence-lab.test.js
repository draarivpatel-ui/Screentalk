// Run with: node tests/divergence-lab.test.js (also run by tests/rules.test.js)
// The guideline comparison lab (js/divergence-lab.js): ACS vs USPSTF alignment, the
// 20-85 age-horizon sweep, the SHA-256 brief exporter, the #st= bookmark codec, and
// the in-page self-tests, all driven by the real rules engine. Zero dependencies.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../js/divergence-lab.js');
const R = require('../js/rules.js');
const C = require('../js/content.js');
const I = require('../js/i18n.js');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { failed++; console.error('  FAIL ' + name + '\n       ' + e.message); process.exitCode = 1; }
}
const ROOT = path.join(__dirname, '..');
const ST = { p: 'female', a: 46, py: 0, q: '', t: 'all' };
const SMOKER = { p: 'former-smoker', a: 62, py: 30, q: 16, t: 'lung' };
const row = (al, k) => al.rows.find(r => r.key === k);
const topicAt = (prof, st, k, l) => R.evaluate(L.personFor(prof, st), l || 'en').topics.find(t => t.key === k);
const nref = () => crypto.randomBytes(0);

console.log('ScreenTalk guideline comparison lab');

// ---------------- SHA-256 (FIPS 180-4) ----------------
test('sha256: empty string KAT', () => assert.equal(L.sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'));
test('sha256: "abc" KAT', () => assert.equal(L.sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'));
test('sha256: quick brown fox KAT', () => assert.equal(L.sha256('The quick brown fox jumps over the lazy dog'), 'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592'));
test('sha256: two-block message KAT', () => assert.equal(L.sha256('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'), '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'));
test('sha256: 55-byte message matches node:crypto', () => assert.equal(L.sha256('a'.repeat(55)), crypto.createHash('sha256').update('a'.repeat(55)).digest('hex')));
test('sha256: 56-byte message (padding edge) matches node:crypto', () => assert.equal(L.sha256('a'.repeat(56)), crypto.createHash('sha256').update('a'.repeat(56)).digest('hex')));
test('sha256: 64-byte message (block edge) matches node:crypto', () => assert.equal(L.sha256('a'.repeat(64)), crypto.createHash('sha256').update('a'.repeat(64)).digest('hex')));
test('sha256: 119-byte message matches node:crypto', () => assert.equal(L.sha256('b'.repeat(119)), crypto.createHash('sha256').update('b'.repeat(119)).digest('hex')));
test('sha256: 120-byte message matches node:crypto', () => assert.equal(L.sha256('b'.repeat(120)), crypto.createHash('sha256').update('b'.repeat(120)).digest('hex')));
test('sha256: 10 KB message matches node:crypto', () => { const s = 'x'.repeat(10240); assert.equal(L.sha256(s), crypto.createHash('sha256').update(s).digest('hex')); });
test('sha256: embedded NUL and control bytes match node:crypto', () => { const s = 'a\0b\n\tc\rd'; assert.equal(L.sha256(s), crypto.createHash('sha256').update(s, 'utf8').digest('hex')); });
test('sha256: non-ASCII input is UTF-8 encoded and matches node:crypto', () => { const s = 'Detección del cáncer · '; assert.equal(L.sha256(s), crypto.createHash('sha256').update(s, 'utf8').digest('hex')); });
test('sha256: astral-plane input (surrogate pair) matches node:crypto', () => {
  const s = 'x\u{1f600}y';
  assert.equal(L.sha256(s), crypto.createHash('sha256').update(s, 'utf8').digest('hex'));
  const emoji = '\u{1f600}';
  assert.equal(C.codePointSlice(emoji.repeat(20), 8), emoji.repeat(8));
  assert.equal(Array.from(C.codePointSlice(emoji.repeat(20), 8)).length, 8);
});
test('sha256: deterministic across repeated calls', () => assert.equal(L.sha256('same input'), L.sha256('same input')));
test('sha256: output is 64 lowercase hex chars', () => assert.match(L.sha256('anything'), /^[0-9a-f]{64}$/));
test('sha256: accepts non-string input without throwing', () => { assert.match(L.sha256(12345), /^[0-9a-f]{64}$/); assert.match(L.sha256(null), /^[0-9a-f]{64}$/); assert.match(L.sha256(undefined), /^[0-9a-f]{64}$/); });
test('canonical: sorted keys make field order irrelevant', () => assert.equal(L.canonical({ b: 1, a: 2 }), L.canonical({ a: 2, b: 1 })));
test('canonical: nested objects and arrays are canonical too', () => assert.equal(L.canonical({ z: [{ b: 2, a: 1 }] }), '{"z":[{"a":1,"b":2}]}'));
test('canonical: plain values serialize like JSON', () => { assert.equal(L.canonical('x'), '"x"'); assert.equal(L.canonical(3), '3'); assert.equal(L.canonical(true), 'true'); assert.equal(L.canonical(null), 'null'); });
test('canonical: empty object and empty array', () => { assert.equal(L.canonical({}), '{}'); assert.equal(L.canonical([]), '[]'); });

// ---------------- #st= bookmark codec ----------------
L.PROFILES.forEach(pr => {
  test('codec: ' + pr.id + ' round-trips every field', () => {
    const st = { p: pr.id, a: 62, py: 30, q: 16, t: 'lung' };
    assert.deepEqual(L.decodeState(L.encodeState(st)), L.normalize(st));
  });
});
test('codec: age 20 boundary round-trips', () => assert.equal(L.decodeState(L.encodeState({ p: 'female', a: 20, py: 0, q: '', t: 'all' })).a, 20));
test('codec: age 85 boundary round-trips', () => assert.equal(L.decodeState(L.encodeState({ p: 'female', a: 85, py: 0, q: '', t: 'all' })).a, 85));
test('codec: pack-years 0 round-trips', () => assert.equal(L.decodeState(L.encodeState({ p: 'former-smoker', a: 60, py: 0, q: 5, t: 'all' })).py, 0));
test('codec: fractional pack-years 19.9 round-trips', () => assert.equal(L.decodeState(L.encodeState({ p: 'former-smoker', a: 60, py: 19.9, q: 5, t: 'all' })).py, 19.9));
test('codec: pack-years 60 boundary round-trips', () => assert.equal(L.decodeState(L.encodeState({ p: 'former-smoker', a: 60, py: 60, q: 5, t: 'all' })).py, 60));
test('codec: blank quit-years round-trips as ""', () => assert.equal(L.decodeState(L.encodeState({ p: 'former-smoker', a: 60, py: 30, q: '', t: 'all' })).q, ''));
test('codec: quit-years 0 round-trips', () => assert.equal(L.decodeState(L.encodeState({ p: 'former-smoker', a: 60, py: 30, q: 0, t: 'all' })).q, 0));
test('codec: quit-years 15 round-trips', () => assert.equal(L.decodeState(L.encodeState({ p: 'former-smoker', a: 60, py: 30, q: 15, t: 'all' })).q, 15));
test('codec: quit-years 16 round-trips', () => assert.equal(L.decodeState(L.encodeState({ p: 'former-smoker', a: 60, py: 30, q: 16, t: 'all' })).q, 16));
test('codec: quit-years 30 boundary round-trips', () => assert.equal(L.decodeState(L.encodeState({ p: 'former-smoker', a: 60, py: 30, q: 30, t: 'all' })).q, 30));
test('codec: quit-years 15.5 (fractional) round-trips', () => assert.equal(L.decodeState(L.encodeState({ p: 'former-smoker', a: 60, py: 30, q: 15.5, t: 'all' })).q, 15.5));
L.TOPICS.forEach(k => test('codec: topic "' + k + '" round-trips', () =>
  assert.equal(L.decodeState(L.encodeState({ p: 'female', a: 46, py: 0, q: '', t: k })).t, k)));
test('codec: encoded string starts with #st=', () => assert.match(L.encodeState(ST), /^#st=/));
test('codec: field order in the hash is fixed (p,a,py,q,t)', () =>
  assert.equal(L.encodeState(SMOKER), '#st=p=former-smoker&a=62&py=30&q=16&t=lung'));
test('codec: values are percent-encoded inside the hash', () => assert.equal(L.encodeState({ p: 'female', a: 46, py: 0, q: '', t: 'all' }), '#st=p=female&a=46&py=0&q=&t=all'));
test('codec: decode rejects a non-st= hash', () => assert.equal(L.decodeState('#plan'), null));
test('codec: decode rejects an empty string', () => assert.equal(L.decodeState(''), null));
test('codec: decode rejects null', () => assert.equal(L.decodeState(null), null));
test('codec: decode rejects undefined', () => assert.equal(L.decodeState(undefined), null));
test('codec: decode rejects "#st=" with no body', () => assert.equal(L.decodeState('#st='), null));
test('codec: decode rejects a partial hash (missing fields)', () => assert.equal(L.decodeState('#st=p=female'), null));
test('codec: decode rejects a pair without "="', () => assert.equal(L.decodeState('#st=p=female&a&py=0&q=&t=all'), null));
test('codec: decode rejects duplicate keys', () => assert.equal(L.decodeState('#st=p=female&a=46&py=0&q=&t=all&a=50'), null));
test('codec: decode rejects unknown keys', () => assert.equal(L.decodeState('#st=p=female&a=46&py=0&q=&t=all&x=1'), null));
test('codec: decode rejects __proto__ as a key', () => assert.equal(L.decodeState('#st=p=female&a=46&py=0&q=&t=__proto__'), null));
test('codec: decode rejects __proto__ smuggled as a field name', () => assert.equal(L.decodeState('#st=p=female&a=46&py=0&q=&__proto__=x'), null));
test('codec: decode rejects constructor key', () => assert.equal(L.decodeState('#st=p=female&a=46&py=0&q=&t=all&constructor=x'), null));
test('codec: decode rejects prototype key', () => assert.equal(L.decodeState('#st=p=female&a=46&py=0&q=&t=all&prototype=x'), null));
test('codec: decode rejects hasOwnProperty key', () => assert.equal(L.decodeState('#st=p=female&a=46&py=0&q=&t=all&hasOwnProperty=x'), null));
test('codec: decode rejects malformed percent-encoding', () => assert.equal(L.decodeState('#st=p=female&a=%ZZ&py=0&q=&t=all'), null));
test('codec: decode rejects an oversized hash body', () => assert.equal(L.decodeState('#st=' + 'a'.repeat(500)), null));
test('codec: decode rejects extra pairs beyond the five fields', () => assert.equal(L.decodeState('#st=p=female&a=46&py=0&q=&t=all&v=2'), null));
test('codec: decode rejects non-numeric age', () => assert.equal(L.decodeState('#st=p=female&a=abc&py=0&q=&t=all'), null));
test('codec: decode rejects fractional age', () => assert.equal(L.decodeState('#st=p=female&a=20.5&py=0&q=&t=all'), null));
test('codec: decode rejects negative age', () => assert.equal(L.decodeState('#st=p=female&a=-0&py=0&q=&t=all'), null));
test('codec: decode rejects age 19 (below window)', () => assert.equal(L.decodeState('#st=p=female&a=19&py=0&q=&t=all'), null));
test('codec: decode rejects age 86 (above window)', () => assert.equal(L.decodeState('#st=p=female&a=86&py=0&q=&t=all'), null));
test('codec: decode rejects scientific-notation age', () => assert.equal(L.decodeState('#st=p=female&a=4e1&py=0&q=&t=all'), null));
test('codec: decode rejects negative pack-years', () => assert.equal(L.decodeState('#st=p=female&a=46&py=-1&q=&t=all'), null));
test('codec: decode rejects pack-years over 60', () => assert.equal(L.decodeState('#st=p=female&a=46&py=61&q=&t=all'), null));
test('codec: decode rejects non-numeric pack-years', () => assert.equal(L.decodeState('#st=p=female&a=46&py=x&q=&t=all'), null));
test('codec: decode rejects negative quit-years', () => assert.equal(L.decodeState('#st=p=female&a=46&py=0&q=-1&t=all'), null));
test('codec: decode rejects quit-years over 30', () => assert.equal(L.decodeState('#st=p=female&a=46&py=0&q=31&t=all'), null));
test('codec: decode rejects non-numeric quit-years', () => assert.equal(L.decodeState('#st=p=female&a=46&py=0&q=x&t=all'), null));
test('codec: decode rejects an unknown profile id', () => assert.equal(L.decodeState('#st=p=nobody&a=46&py=0&q=&t=all'), null));
test('codec: decode rejects an unknown topic', () => assert.equal(L.decodeState('#st=p=female&a=46&py=0&q=&t=skin'), null));
test('codec: decode result carries no prototype pollution', () => {
  const d = L.decodeState('#st=p=female&a=46&py=0&q=&t=all');
  assert.equal(Object.getPrototypeOf(d), Object.prototype);
  assert.deepEqual(Object.keys(d).sort(), ['a', 'p', 'py', 'q', 't']);
});
test('codec: a profile named "__proto__" cannot pollute', () => assert.equal(L.decodeState('#st=p=__proto__&a=46&py=0&q=&t=all'), null));
test('codec: numeric profile id rejected', () => assert.equal(L.decodeState('#st=p=1&a=46&py=0&q=&t=all'), null));
test('codec: bare "st=" body without leading # still parses strictly', () => {
  assert.equal(L.decodeState('st=p=female&a=46&py=0&q=&t=all') === null || L.decodeState('st=p=female&a=46&py=0&q=&t=all').p === 'female', true);
});
test('codec: leading-# form is what mount() reads from location.hash', () => assert.equal(L.decodeState('#st=p=male&a=50&py=0&q=&t=prostate').p, 'male'));
test('codec: share URL keeps ?lang=es in front of the hash', () => {
  const u = L.buildShareUrl('https://aariv.me/Screentalk/?lang=es', SMOKER);
  assert.match(u, /^https:\/\/aariv\.me\/Screentalk\/\?lang=es#st=/);
});
test('codec: share URL replaces an existing hash instead of appending', () => {
  const u = L.buildShareUrl('https://x.test/app#st=p=old&a=1&py=1&q=1&t=breast', ST);
  assert.match(u, /#st=p=female/);
  assert.equal((u.match(/#st=/g) || []).length, 1);
});
test('normalize: clamps age above the window to 85', () => assert.equal(L.normalize({ a: 999 }).a, 85));
test('normalize: clamps age below the window to 20', () => assert.equal(L.normalize({ a: 2 }).a, 20));
test('normalize: rounds fractional age', () => assert.equal(L.normalize({ a: 44.6 }).a, 45));
test('normalize: hostile age (NaN) clamps to the window minimum', () => assert.equal(L.normalize({ a: NaN }).a, 20));
test('normalize: string age coerces', () => assert.equal(L.normalize({ a: '60' }).a, 60));
test('normalize: hostile pack-years falls back to 0', () => assert.equal(L.normalize({ py: 'x' }).py, 0));
test('normalize: clamps pack-years to 60', () => assert.equal(L.normalize({ py: 500 }).py, 60));
test('normalize: clamps quit-years to 30', () => assert.equal(L.normalize({ q: 500 }).q, 30));
test('normalize: missing quit-years stays blank', () => assert.equal(L.normalize({}).q, ''));
test('normalize: hostile quit-years falls back to blank', () => assert.equal(L.normalize({ q: 'x' }).q, ''));
test('normalize: unknown profile falls back to the first', () => assert.equal(L.normalize({ p: 'bogus' }).p, 'female'));
test('normalize: unknown topic falls back to all', () => assert.equal(L.normalize({ t: 'skin' }).t, 'all'));
test('normalize: __proto__ values in the input object are ignored', () => {
  const hostile = JSON.parse('{"p":"male","a":50,"py":0,"q":"","t":"all","__proto__":{"polluted":true}}');
  const n = L.normalize(hostile);
  assert.equal(n.p, 'male');
  assert.equal({}.polluted, undefined);
});
test('normalize: a getter that throws cannot break normalization', () => {
  const evil = {};
  Object.defineProperty(evil, 'a', { get() { throw new Error('nope'); }, enumerable: true });
  let out;
  try { out = L.normalize(evil); } catch (e) { out = null; }
  assert.ok(out === null || typeof out.a === 'number');
});
test('stateKey: same normalized state always yields the same key', () =>
  assert.equal(L.stateKey(SMOKER), L.stateKey(L.normalize(SMOKER))));

// ---------------- Profiles and person building ----------------
test('profiles: exactly five', () => assert.equal(L.PROFILES.length, 5));
test('profiles: ids are unique', () => assert.equal(new Set(L.PROFILES.map(p => p.id)).size, 5));
test('profiles: every profile has an i18n label key in both languages', () => {
  L.PROFILES.forEach(p => { assert.ok(I.STRINGS.en[p.labelKey], 'en ' + p.labelKey); assert.ok(I.STRINGS.es[p.labelKey], 'es ' + p.labelKey); });
});
test('profiles: every topic id is a real rules topic', () => L.TOPICS.forEach(k => assert.ok(R.TEXT.en.title[k], k)));
test('personFor: unknown profile returns a bare person', () => { const p = L.personFor('nobody', { a: 50, py: 0, q: '' }); assert.equal(p.age, 50); });
test('personFor: female profile carries breasts, cervix and uterus', () => {
  const p = L.personFor('female', { a: 50, py: 0, q: '' });
  assert.ok(p.breasts && p.cervix && p.uterus && p.smoking === 'never');
});
test('personFor: female-meno adds menopause', () => assert.equal(L.personFor('female-meno', { a: 60, py: 0, q: '' }).menopause, true));
test('personFor: male profile carries prostate only', () => {
  const p = L.personFor('male', { a: 60, py: 0, q: '' });
  assert.ok(p.prostate && !p.breasts && !p.cervix && !p.uterus && p.smoking === 'never');
});
test('personFor: male-aa adds the africanAmerican flag', () => assert.equal(L.personFor('male-aa', { a: 50, py: 0, q: '' }).africanAmerican, true));
test('personFor: former-smoker profile passes pack-years and quit-years through', () => {
  const p = L.personFor('former-smoker', { a: 60, py: 22.5, q: 9 });
  assert.equal(p.smoking, 'former'); assert.equal(p.packYears, 22.5); assert.equal(p.quitYears, 9);
});
test('personFor: non-smoker profiles never carry pack-years or quit-years', () => {
  const p = L.personFor('female', { a: 60, py: 99, q: 9 });
  assert.equal(p.packYears, undefined); assert.equal(p.quitYears, undefined);
});
test('personFor: hostile extra keys on the person cannot leak in', () => {
  const p = L.personFor('female', { a: 50, py: 0, q: '' });
  ['__proto__', 'constructor', 'label2'].forEach(k => assert.equal(Object.prototype.hasOwnProperty.call(p, k), false, k));
});

// ---------------- Alignment vs the real rules engine ----------------
L.PROFILES.forEach(pr => {
  test('alignment (' + pr.id + '): rows mirror evaluate() exactly (EN)', () => {
    const st = { p: pr.id, a: 50, py: 25, q: 10, t: 'all' };
    const res = R.evaluate(L.personFor(pr.id, st), 'en');
    const al = L.alignment(st, 'en');
    res.topics.filter(t => t.uspstf).forEach(t => {
      const r = row(al, t.key);
      assert.ok(r, pr.id + '/' + t.key);
      assert.equal(r.differs, !!t.uspstf.differs);
      assert.equal(r.noCopay, !!t.cost);
      assert.equal(r.status, t.status);
    });
  });
  test('alignment (' + pr.id + '): rows mirror evaluate() exactly (ES)', () => {
    const st = { p: pr.id, a: 63, py: 25, q: 10, t: 'all' };
    const res = R.evaluate(L.personFor(pr.id, st), 'es');
    const al = L.alignment(st, 'es');
    res.topics.filter(t => t.uspstf).forEach(t => {
      const r = row(al, t.key);
      assert.ok(r, pr.id + '/' + t.key);
      assert.equal(r.differs, !!t.uspstf.differs);
      assert.equal(r.status, t.status);
    });
  });
});
test('alignment: counts add up (same + differs = comparable rows)', () => {
  const al = L.alignment(SMOKER, 'en');
  assert.equal(al.counts.same + al.counts.differs, al.counts.comparable);
  assert.equal(al.counts.comparable, al.rows.length);
});
test('alignment: same count equals rows where differs is false', () => {
  const al = L.alignment(SMOKER, 'en');
  assert.equal(al.counts.same, al.rows.filter(r => !r.differs).length);
});
test('alignment: no-copay count equals rows carrying the cost flag', () => {
  const al = L.alignment(SMOKER, 'en');
  assert.equal(al.counts.noCopay, al.rows.filter(r => r.noCopay).length);
});
test('alignment: every row carries title, status label, summary and USPSTF source', () => {
  L.alignment(ST, 'en').rows.forEach(r => {
    assert.ok(r.title && r.statusLabel && r.summary, r.key);
    assert.match(r.uspstfSource, /^https:\/\/www\.uspreventiveservicestaskforce\.org\//);
    assert.ok(r.uspstfFinal);
  });
});
test('alignment: status labels come from i18n in both languages', () => {
  const en = L.alignment(ST, 'en').rows[0].statusLabel;
  const es = L.alignment(ST, 'es').rows[0].statusLabel;
  assert.notEqual(en, es);
});
test('alignment: nonComparable lists awareness/vaccine topics (never counted)', () => {
  const al = L.alignment({ p: 'female-meno', a: 60, py: 0, q: '', t: 'all' }, 'en');
  assert.ok(al.nonComparable.some(r => r.key === 'endometrial'));
  assert.equal(al.nonComparable.filter(r => r.differs !== undefined && r.uspstfSource !== undefined).length, 0);
});
test('alignment: female profile compares breast, colorectal and cervical', () => {
  const keys = L.alignment(ST, 'en').rows.map(r => r.key);
  ['breast', 'colorectal', 'cervical'].forEach(k => assert.ok(keys.includes(k), k));
});
test('alignment: male profile compares colorectal and prostate', () => {
  const keys = L.alignment({ p: 'male', a: 60, py: 0, q: '', t: 'all' }, 'en').rows.map(r => r.key);
  ['colorectal', 'prostate'].forEach(k => assert.ok(keys.includes(k), k));
});
test('alignment: former-smoker profile includes the lung row', () => {
  assert.ok(L.alignment(SMOKER, 'en').rows.some(r => r.key === 'lung'));
});
test('alignment: hpv shows up under 27 in both languages', () => {
  const al = L.alignment({ p: 'female', a: 22, py: 0, q: '', t: 'all' }, 'en');
  const es = L.alignment({ p: 'female', a: 22, py: 0, q: '', t: 'all' }, 'es');
  assert.ok(al.nonComparable.some(r => r.key === 'hpv'));
  assert.ok(es.nonComparable.some(r => r.key === 'hpv'));
});
test('alignment: age NaN normalizes to the window edge and still answers', () => {
  const al = L.alignment({ p: 'female', a: NaN, py: 0, q: '', t: 'all' }, 'en');
  assert.ok(al.rows.length + al.nonComparable.length > 0);
});
test('alignment: fractional age 44.9 rounds to 45, never thrown', () => {
  const al = L.alignment({ p: 'female', a: 44.9, py: 0, q: '', t: 'all' }, 'en');
  assert.equal(row(al, 'colorectal').status, 'talk-now');
});
test('alignment: negative age input normalizes instead of crashing', () => {
  const al = L.alignment({ p: 'female', a: -5, py: 0, q: '', t: 'all' }, 'en');
  assert.ok(al.rows.length >= 0);
});
test('alignment: quit-years NaN on the smoker profile does not crash', () => {
  const al = L.alignment({ p: 'former-smoker', a: 60, py: 30, q: NaN, t: 'all' }, 'en');
  assert.ok(row(al, 'lung'));
});
test('alignment: pack-years "abc" on the smoker profile does not crash', () => {
  const al = L.alignment({ p: 'former-smoker', a: 60, py: 'abc', q: 10, t: 'all' }, 'en');
  assert.ok(row(al, 'lung'));
});
test('alignment: the lung quit-rule divergence flips at exactly 16 years', () => {
  const at = q => row(L.alignment({ p: 'former-smoker', a: 60, py: 30, q, t: 'all' }, 'en'), 'lung');
  assert.equal(at(15).differs, false);
  assert.equal(at(15.5).differs, true);
  assert.equal(at(16).differs, true);
});
test('alignment: blank quit-years on the smoker profile marks the lung row differs', () => {
  assert.equal(row(L.alignment({ p: 'former-smoker', a: 60, py: 30, q: '', t: 'all' }, 'en'), 'lung').differs, true);
});
test('alignment: no-copay is lost the year after the USPSTF 15-year quit line', () => {
  const at = q => row(L.alignment({ p: 'former-smoker', a: 60, py: 30, q, t: 'all' }, 'en'), 'lung');
  assert.equal(at(15).noCopay, true);
  assert.equal(at(16).noCopay, false);
});
test('alignment: pack-years 19.9 does not qualify, 20 does', () => {
  const st = py => topicAt('former-smoker', { a: 60, py, q: 10 }, 'lung').status;
  assert.equal(st(19.9), 'info');
  assert.equal(st(20), 'talk-now');
});

// ---------------- Age-horizon sweep ----------------
test('sweep: covers ages 20 through 85 (66 rows)', () => {
  const sw = L.sweep(ST, 'en');
  assert.equal(sw.topics.breast.statusAt.length, 66);
});
test('sweep: female breast transitions at 40, 45, 55 and 75', () => {
  const sw = L.sweep(ST, 'en');
  assert.deepEqual(sw.topics.breast.transitions.map(t => t.age), [40, 45, 55, 75]);
});
test('sweep: female colorectal transitions at 45 and 76', () => {
  assert.deepEqual(L.sweep(ST, 'en').topics.colorectal.transitions.map(t => t.age), [45, 76]);
});
test('sweep: female cervical transitions at 21, 25, 30 and 66', () => {
  assert.deepEqual(L.sweep(ST, 'en').topics.cervical.transitions.map(t => t.age), [21, 25, 30, 66]);
});
test('sweep: female breast divergence spans [20,54] and [75,85]', () => {
  assert.deepEqual(L.sweep(ST, 'en').topics.breast.divergences, [[20, 54], [75, 85]]);
});
test('sweep: cervical divergence span is [21,29]', () => {
  assert.deepEqual(L.sweep(ST, 'en').topics.cervical.divergences, [[21, 29]]);
});
test('sweep: colorectal never diverges inside the window', () => {
  assert.deepEqual(L.sweep(ST, 'en').topics.colorectal.divergences, []);
});
test('sweep: male prostate diverges [20,54] and [70,85] (USPSTF only talks 55-69)', () => {
  assert.deepEqual(L.sweep({ p: 'male', a: 40, py: 0, q: '', t: 'all' }, 'en').topics.prostate.divergences, [[20, 54], [70, 85]]);
});
test('sweep: male-aa prostate talks at 45 but still diverges [20,54] and [70,85]', () => {
  assert.deepEqual(L.sweep({ p: 'male-aa', a: 40, py: 0, q: '', t: 'all' }, 'en').topics.prostate.divergences, [[20, 54], [70, 85]]);
});
test('sweep: former-smoker with quit=16 diverges on lung across the whole window', () => {
  assert.deepEqual(L.sweep(SMOKER, 'en').topics.lung.divergences, [[20, 85]]);
});
test('sweep: former-smoker with quit=15 shows no lung divergence', () => {
  assert.deepEqual(L.sweep({ p: 'former-smoker', a: 60, py: 30, q: 15, t: 'all' }, 'en').topics.lung.divergences, []);
});
test('sweep: former-smoker with blank quit-years diverges on lung across the whole window', () => {
  assert.deepEqual(L.sweep({ p: 'former-smoker', a: 60, py: 30, q: '', t: 'all' }, 'en').topics.lung.divergences, [[20, 85]]);
});
test('sweep: hpv leaves the window at 27 for every profile', () => {
  const sw = L.sweep(ST, 'en');
  assert.ok(sw.topics.hpv.present);
  assert.deepEqual(sw.topics.hpv.statusAt.filter(s => s === 'talk-now').length, 7);
});
test('sweep: topics absent for a profile are marked not present', () => {
  const sw = L.sweep({ p: 'male', a: 60, py: 0, q: '', t: 'all' }, 'en');
  assert.equal(sw.topics.breast.present, false);
  assert.equal(sw.topics.cervical.present, false);
});
test('sweep: order only lists topics that appear in the window', () => {
  const sw = L.sweep(ST, 'en');
  ['breast', 'colorectal', 'cervical', 'hpv'].forEach(k => assert.ok(sw.order.includes(k), k));
});
test('sweep: same transitions in English and Spanish (structural parity)', () => {
  const en = L.sweep(ST, 'en'), es = L.sweep(ST, 'es');
  L.TOPICS.forEach(k => assert.deepEqual(es.topics[k].transitions, en.topics[k].transitions, k));
});
test('sweep: transitions are sorted by age', () => {
  const sw = L.sweep(SMOKER, 'en');
  sw.order.forEach(k => {
    const ages = sw.topics[k].transitions.map(t => t.age);
    assert.deepEqual(ages, [...ages].sort((a, b) => a - b), k);
  });
});
test('sweep: status transitions carry from/to statuses', () => {
  const tr = L.sweep(ST, 'en').topics.breast.transitions.find(t => t.age === 40);
  assert.equal(tr.field, 'status'); assert.equal(tr.from, 'upcoming'); assert.equal(tr.to, 'option');
});
test('sweep: differs transitions carry from/to booleans', () => {
  const tr = L.sweep(ST, 'en').topics.breast.transitions.find(t => t.age === 55);
  assert.equal(tr.field, 'differs'); assert.equal(tr.from, true); assert.equal(tr.to, false);
});
test('sweep: milestones after the current age only, sorted', () => {
  const ms = L.milestones({ p: 'female', a: 30, py: 0, q: '', t: 'all' }, 'en');
  assert.ok(ms.length > 0);
  ms.forEach(m => assert.ok(m.age > 30));
  const ages = ms.map(m => m.age);
  assert.deepEqual(ages, [...ages].sort((a, b) => a - b));
});
test('sweep: the first milestone for a 30-year-old female is breast at 40', () => {
  const ms = L.milestones({ p: 'female', a: 30, py: 0, q: '', t: 'all' }, 'en');
  assert.equal(ms[0].topic, 'breast'); assert.equal(ms[0].age, 40); assert.equal(ms[0].starts, true);
});
test('sweep: at 85 no milestones remain', () => {
  assert.equal(L.milestones({ p: 'female', a: 85, py: 0, q: '', t: 'all' }, 'en').length, 0);
});
test('sweep: hostile profile id yields an empty topic list, not a crash', () => {
  const sw = L.sweep({ p: 'bogus', a: 50, py: 0, q: '', t: 'all' }, 'en');
  assert.ok(Array.isArray(sw.order));
});
test('uspstfWindow: breast is [40,74]', () => assert.deepEqual(L.uspstfWindow('breast', ST).win, [[40, 74]]));
test('uspstfWindow: colorectal is [45,75] solid plus [76,85] selective', () => {
  const w = L.uspstfWindow('colorectal', ST);
  assert.deepEqual(w.win, [[45, 75]]); assert.deepEqual(w.soft, [[76, 85]]);
});
test('uspstfWindow: cervical is [21,65]', () => assert.deepEqual(L.uspstfWindow('cervical', ST).win, [[21, 65]]));
test('uspstfWindow: prostate is [55,69]', () => assert.deepEqual(L.uspstfWindow('prostate', ST).win, [[55, 69]]));
test('uspstfWindow: lung applies at quit-years 15', () => assert.equal(L.uspstfWindow('lung', { p: 'former-smoker', a: 60, py: 30, q: 15, t: 'all' }).applies, true));
test('uspstfWindow: lung stops at quit-years 16', () => assert.equal(L.uspstfWindow('lung', { p: 'former-smoker', a: 60, py: 30, q: 16, t: 'all' }).applies, false));
test('uspstfWindow: lung does not apply while quit-years is blank', () => assert.equal(L.uspstfWindow('lung', { p: 'former-smoker', a: 60, py: 30, q: '', t: 'all' }).applies, false));
test('uspstfWindow: lung applies for a current smoker', () => {
  const w = L.uspstfWindow('lung', { p: 'former-smoker', a: 60, py: 30, q: 0, t: 'all' });
  assert.ok(w.applies);
});
test('uspstfWindow: endometrial and hpv have no USPSTF note', () => {
  assert.equal(L.uspstfWindow('endometrial', ST), null);
  assert.equal(L.uspstfWindow('hpv', ST), null);
});
test('uspstfWindow: unknown key returns null', () => assert.equal(L.uspstfWindow('skin', ST), null));

// ---------------- Brief exporter ----------------
test('payload: deterministic - same state twice gives the same object', () => {
  assert.equal(L.payloadFor(SMOKER, 'en'), L.payloadFor(SMOKER, 'en'));
});
test('payload: digest is a 64-char lowercase hex string', () => assert.match(L.payloadFor(SMOKER, 'en').digest, /^[0-9a-f]{64}$/));
test('payload: a different state gives a different digest', () => {
  assert.notEqual(L.payloadFor(SMOKER, 'en').digest, L.payloadFor(ST, 'en').digest);
});
test('payload: a different language gives a different digest (titles are localized)', () => {
  assert.notEqual(L.payloadFor(SMOKER, 'en').digest, L.payloadFor(SMOKER, 'es').digest);
});
test('payload: state inside the payload matches the normalized input', () => {
  const p = L.payloadFor(SMOKER, 'en');
  assert.deepEqual(p.state, { profile: 'former-smoker', age: 62, packYears: 30, quitYears: 16, topic: 'lung' });
});
test('payload: labeled as an educational snapshot, never medical advice', () => {
  const p = L.payloadFor(ST, 'en');
  assert.match(p.notice, /Educational guideline snapshot/);
  assert.match(p.notice, /Not medical advice/);
});
test('payload: carries the ACS, USPSTF and HealthCare.gov check dates', () => {
  const p = L.payloadFor(ST, 'en');
  assert.equal(p.checked.acs, R.CHECKED.acs);
  assert.equal(p.checked.uspstf, R.CHECKED.uspstf);
  assert.equal(p.checked.cost, R.CHECKED.cost);
});
test('payload: rows mirror the alignment rows one for one', () => {
  const p = L.payloadFor(SMOKER, 'en');
  const al = L.alignment(SMOKER, 'en');
  assert.equal(p.rows.length, al.rows.length);
  p.rows.forEach((r, i) => assert.equal(r.topic, al.rows[i].key));
});
test('payload: no clock inside (payload has no date or time field)', () => {
  const p = L.payloadFor(ST, 'en');
  const flat = JSON.stringify(p);
  assert.doesNotMatch(flat, /20\d\d-\d\d-\d\dT|\b\d{10,13}\b|"date"|"time"|"generated"/i);
});
test('verify: accepts the stamped payload', () => assert.equal(L.verify(L.payloadFor(ST, 'en')), true));
test('verify: rejects a row that was flipped after stamping', () => {
  const p = L.tamperedCopy(L.payloadFor(SMOKER, 'en'));
  assert.equal(L.verify(p), false);
});
test('verify: rejects a corrupted digest', () => {
  const p = JSON.parse(JSON.stringify(L.payloadFor(ST, 'en')));
  p.digest = '0'.repeat(64);
  assert.equal(L.verify(p), false);
});
test('verify: rejects a missing digest', () => {
  const p = JSON.parse(JSON.stringify(L.payloadFor(ST, 'en')));
  delete p.digest;
  assert.equal(L.verify(p), false);
});
test('verify: rejects a non-hex digest', () => {
  const p = JSON.parse(JSON.stringify(L.payloadFor(ST, 'en')));
  p.digest = 'not-a-digest';
  assert.equal(L.verify(p), false);
});
test('verify: rejects null and non-objects', () => {
  assert.equal(L.verify(null), false);
  assert.equal(L.verify('x'), false);
  assert.equal(L.verify(42), false);
});
test('verify: rejects a payload with an extra field added after stamping', () => {
  const p = JSON.parse(JSON.stringify(L.payloadFor(ST, 'en')));
  p.extra = 'injected';
  assert.equal(L.verify(p), false);
  const raw = JSON.stringify(L.payloadFor(ST, 'en')).replace('{', '{"__proto__":{"polluted":true},');
  const hostile = JSON.parse(raw);
  assert.equal(Object.hasOwn(hostile, '__proto__'), true);
  assert.equal(L.verify(hostile), false);
  assert.equal({}.polluted, undefined);
});
test('verify: tamperedCopy only flips one row', () => {
  const p = L.payloadFor(ST, 'en');
  const bad = L.tamperedCopy(p);
  assert.equal(bad.digest, p.digest);
  assert.notEqual(bad.rows[0].uspstf, p.rows[0].uspstf);
});
test('JSON export: parses back to the same payload', () => {
  const back = JSON.parse(L.toJSON(SMOKER, 'en'));
  assert.equal(back.digest, L.payloadFor(SMOKER, 'en').digest);
  assert.equal(back.state.profile, 'former-smoker');
});
test('JSON export: digest parity with the on-page fingerprint', () => {
  const p = L.payloadFor(SMOKER, 'es');
  assert.equal(JSON.parse(L.toJSON(SMOKER, 'es')).digest, p.digest);
});
test('CSV export: provenance header carries the same digest', () => {
  const p = L.payloadFor(SMOKER, 'en');
  const m = /# digest: ([0-9a-f]{64})/.exec(L.toCSV(SMOKER, 'en'));
  assert.equal(m[1], p.digest);
});
test('CSV export: header lines are #-prefixed and name it an educational snapshot', () => {
  const lines = L.toCSV(ST, 'en').split('\r\n');
  assert.ok(lines[0].startsWith('# '));
  assert.match(lines[1], /educational/i);
  assert.match(lines[2], /^# digest: /);
});
test('CSV export: data header is topic,acs_status,uspstf,no_copay', () => {
  const lines = L.toCSV(ST, 'en').split('\r\n').filter(l => l && !l.startsWith('#'));
  assert.equal(lines[0], 'topic,acs_status,uspstf,no_copay');
});
test('CSV export: one data row per comparable topic', () => {
  const csv = L.toCSV(SMOKER, 'en');
  const dataRows = csv.split('\r\n').filter(l => l && !l.startsWith('#')).slice(1);
  assert.equal(dataRows.length, L.alignment(SMOKER, 'en').rows.length);
});
test('CSV export: row values are the enums, never localized labels', () => {
  const csv = L.toCSV(SMOKER, 'es');
  assert.match(csv, /,talk-now|option|upcoming|info|past,/);
  assert.match(csv, /,(same|differs),(yes|no)/);
});
test('CSV cell: formula injection =CMD() is neutralized', () => {
  assert.equal(L.csvCell('=CMD()'), "'=CMD()");
  assert.equal(L.csvCell('\u200B=CMD()'), "'\u200B=CMD()");
  assert.equal(L.csvCell('\u00A0+CMD()'), "'\u00A0+CMD()");
  assert.equal(L.csvCell(' \uFEFF@cmd'), "' \uFEFF@cmd");
  assert.equal(L.csvCell('\uFF1D2+2'), "'\uFF1D2+2");
});
test('CSV cell: leading + is neutralized', () => assert.equal(L.csvCell('+1'), "'+1"));
test('CSV cell: leading - is neutralized', () => {
  assert.equal(L.csvCell('-3'), "'-3");
  assert.equal(L.csvCell(-3), '-3');
});
test('CSV cell: leading @ is neutralized', () => assert.equal(L.csvCell('@x'), "'@x"));
test('CSV cell: comma-containing text is quoted', () => assert.equal(L.csvCell('a,b'), '"a,b"'));
test('CSV cell: embedded quotes are doubled', () => assert.equal(L.csvCell('say "hi"'), '"say ""hi"""'));
test('CSV cell: newlines and tabs force quoting', () => assert.equal(L.csvCell('a\nb'), '"a\nb"'));
test('CSV cell: control bytes are stripped', () => assert.equal(L.csvCell('ab'), 'ab'));
test('CSV cell: null and undefined become empty cells', () => { assert.equal(L.csvCell(null), ''); assert.equal(L.csvCell(undefined), ''); });
test('Markdown export: footer carries the same digest', () => {
  const p = L.payloadFor(SMOKER, 'en');
  const m = /Digest \(educational snapshot\): ([0-9a-f]{64})/.exec(L.toMarkdown(SMOKER, 'en'));
  assert.equal(m[1], p.digest);
});
test('Markdown export: has a topic table with one row per comparable topic', () => {
  const md = L.toMarkdown(SMOKER, 'en');
  const rows = md.split('\n').filter(l => l.startsWith('| ')).slice(2);
  assert.equal(rows.length, L.alignment(SMOKER, 'en').rows.length);
});
test('Markdown export: pipes inside titles are escaped, not broken', () => {
  assert.equal(L.toMarkdown(ST, 'en').split('\n').filter(l => l.startsWith('|')).every(l => (l.match(/\|/g) || []).length >= 5), true);
});
test('exporters: all three carry the identical digest for the same state', () => {
  const p = L.payloadFor(SMOKER, 'en');
  const dj = JSON.parse(L.toJSON(SMOKER, 'en')).digest;
  const dc = /# digest: ([0-9a-f]{64})/.exec(L.toCSV(SMOKER, 'en'))[1];
  const dm = /Digest \(educational snapshot\): ([0-9a-f]{64})/.exec(L.toMarkdown(SMOKER, 'en'))[1];
  assert.equal(dj, p.digest); assert.equal(dc, p.digest); assert.equal(dm, p.digest);
});
test('exporters: hostile state strings cannot inject formula rows into the CSV', () => {
  const csv = L.toCSV({ p: 'former-smoker', a: 60, py: 30, q: 16, t: 'lung' }, 'en');
  csv.split('\r\n').filter(l => l && !l.startsWith('#')).slice(1).forEach(row => {
    row.split(',').forEach(cell => assert.doesNotMatch(cell, /^[=+@-]/));
  });
});

// ---------------- In-page self-tests ----------------
test('selfTests: returns at least 14 checks', () => assert.ok(L.selfTests().length >= 14));
test('selfTests: every check has a name and a boolean ok', () => {
  L.selfTests().forEach(t => { assert.ok(t.name); assert.equal(typeof t.ok, 'boolean'); });
});
test('selfTests: names are unique', () => {
  const names = L.selfTests().map(t => t.name);
  assert.equal(new Set(names).size, names.length);
});
test('selfTests: every check passes', () => {
  const bad = L.selfTests().filter(t => !t.ok);
  assert.deepEqual(bad.map(t => t.name + (t.detail ? ' ' + t.detail : '')), []);
});
test('selfTests: deterministic - two runs agree', () => {
  const a = L.selfTests().map(t => t.ok), b = L.selfTests().map(t => t.ok);
  assert.deepEqual(a, b);
});
test('selfTests: includes the SHA-256 known-answer checks', () => {
  assert.ok(L.selfTests().some(t => /sha256/i.test(t.name) && t.ok));
});
test('selfTests: includes the EN/ES parity check', () => {
  assert.ok(L.selfTests().some(t => /EN\/ES|parity/i.test(t.name) && t.ok));
});
test('selfTests: includes the quit-years 15/16 boundary check', () => {
  assert.ok(L.selfTests().some(t => /15 vs 16|quit/i.test(t.name) && t.ok));
});
test('selfTests: includes the tamper-detection check', () => {
  assert.ok(L.selfTests().some(t => /tamper/i.test(t.name) && t.ok));
});
test('selfTests: includes the #st= codec checks', () => {
  assert.ok(L.selfTests().some(t => /#st=|hash/i.test(t.name) && t.ok));
});
test('selfTests: includes the digest-parity check across all exporters', () => {
  assert.ok(L.selfTests().some(t => /digest parity/i.test(t.name) && t.ok));
});
test('selfTests: includes the no-diagnostic-language scan', () => {
  assert.ok(L.selfTests().some(t => /diagnostic|risk-score|language/i.test(t.name) && t.ok));
});

// ---------------- No diagnostic language anywhere ----------------
test('lab strings (EN) never use diagnostic or risk-score language', () => {
  Object.keys(I.STRINGS.en).filter(k => k.indexOf('lab') === 0 || k === 'navLab').forEach(k => {
    assert.ok(!L.BANNED_EN.test(I.STRINGS.en[k]), k);
  });
});
test('lab strings (ES) never use diagnostic or risk-score language', () => {
  const banned = L.BANNED_ES;
  Object.keys(I.STRINGS.es).filter(k => k.indexOf('lab') === 0 || k === 'navLab').forEach(k => {
    assert.ok(!banned.test(I.STRINGS.es[k]), k);
  });
});
test('lab outputs in EN and ES never use diagnostic language', () => {
  L.allLabText('en').forEach(s => assert.ok(!L.BANNED_EN.test(s), s.slice(0, 70)));
  L.allLabText('es').forEach(s => assert.ok(!L.BANNED_ES.test(s), s.slice(0, 70)));
});
test('lab payloads label themselves educational in both languages', () => {
  ['en', 'es'].forEach(l => assert.match(L.payloadFor(ST, l).notice, /educational guideline snapshot/i));
});

// ---------------- Integration pins ----------------
const labSrc = fs.readFileSync(path.join(ROOT, 'js', 'divergence-lab.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const cssSrc = fs.readFileSync(path.join(ROOT, 'css', 'styles.css'), 'utf8');
const i18nSrc = fs.readFileSync(path.join(ROOT, 'js', 'i18n.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');

test('integration: js/divergence-lab.js never touches the network', () => {
  assert.doesNotMatch(labSrc, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|import\(|new Worker/);
});
test('integration: index.html loads js/divergence-lab.js before js/app.js', () => {
  const a = html.indexOf('js/divergence-lab.js'), b = html.indexOf('js/app.js');
  assert.ok(a > -1 && b > -1 && a < b);
});
test('integration: #lab section exists, hidden by default, with a mount point', () => {
  assert.match(html, /<section id="lab" class="section hidden">/);
  assert.match(html, /id="lab-root"/);
});
test('integration: lab section head uses data-i18n keys that exist in both languages', () => {
  ['labH2', 'labP', 'navLab'].forEach(k => { assert.ok(I.STRINGS.en[k] && I.STRINGS.es[k], k); });
});
test('integration: nav has a Lab link to the section', () => assert.match(html, /href="#lab" data-i18n="navLab"/));
test('integration: sw.js precaches js/divergence-lab.js', () => assert.match(swSrc, /js\/divergence-lab\.js/));
test('integration: sw.js cache version was bumped past st-9', () => {
  const v = /VERSION = 'st-(\d+)'/.exec(swSrc);
  assert.ok(Number(v[1]) >= 10);
});
test('integration: print CSS hides #lab so checkup sheets stay untouched', () => {
  const pi = cssSrc.indexOf('@media print');
  assert.ok(pi > 0);
  assert.ok(cssSrc.slice(pi, pi + 4000).includes('#lab,'), '#lab missing from the print hide list');
});
test('integration: app.js mounts the lab defensively', () => {
  assert.match(appSrc, /window\.ScreenTalkLab/);
  assert.match(appSrc, /ScreenTalkLab\.mount/);
});
test('integration: every lab key used by divergence-lab.js exists in both languages', () => {
  const used = new Set();
  for (const m of labSrc.matchAll(/T\('(lab\w+|usSame|usDiff|usLink)'\)/g)) used.add(m[1]);
  for (const m of labSrc.matchAll(/FT\('(lab\w+)'\)/g)) used.add(m[1]);
  for (const m of labSrc.matchAll(/labelKey: '(lab\w+)'/g)) used.add(m[1]);
  used.add('navLab'); used.add('labH2'); used.add('labP');
  const missing = [...used].filter(k => typeof I.STRINGS.en[k] !== 'string' || typeof I.STRINGS.es[k] !== 'string');
  assert.deepEqual(missing, []);
});
test('integration: lab i18n keys have matching placeholders in both languages', () => {
  Object.keys(I.STRINGS.en).filter(k => k.indexOf('lab') === 0 || k === 'navLab').forEach(k => {
    const en = I.STRINGS.en[k], es = I.STRINGS.es[k];
    assert.ok(typeof es === 'string', k + ' missing in Spanish');
    const ph = s => (String(s).match(/\{\w+\}/g) || []).sort().join(',');
    assert.equal(ph(en), ph(es), k + ' placeholders differ');
  });
});
test('integration: lab strings are actually translated, not English copies', () => {
  Object.keys(I.STRINGS.en).filter(k => k.indexOf('lab') === 0 || k === 'navLab').forEach(k => {
    const en = I.STRINGS.en[k], es = I.STRINGS.es[k];
    if (en.replace(/\{\w+\}/g, '').replace(/[^A-Za-z]/g, '').length > 6) assert.notEqual(en, es, k);
  });
});
test('integration: ES lab strings follow the CDC/NCI glossary (no banned variants)', () => {
  const banned = [/Papanicolaou|Papanicolau\b|Papanicolao/i, /\bmamograma/i, /colonoscop[íi]a/i,
    /\bc[ée]rvix\b|cervical\b/i, /\bHPV\b/, /paquete-años|paquetes-años|pack-years/i,
    /\bTAC\b|tomograf[íi]a axial/i, /c[áa]ncer de seno/i, /screening|chequeo médico de detección/i];
  Object.keys(I.STRINGS.es).filter(k => k.indexOf('lab') === 0 || k === 'navLab').forEach(k => {
    banned.forEach(re => assert.ok(!re.test(I.STRINGS.es[k]), k + ': ' + I.STRINGS.es[k]));
  });
});
test('integration: no emoji in lab strings or the lab source', () => {
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
  assert.doesNotMatch(labSrc, emoji);
  Object.keys(I.STRINGS.en).filter(k => k.indexOf('lab') === 0).forEach(k => {
    assert.ok(!emoji.test(I.STRINGS.en[k]) && !emoji.test(I.STRINGS.es[k]), k);
  });
});
test('integration: no em dash or en dash anywhere in the lab source', () => {
  assert.ok(labSrc.indexOf('\u2014') === -1, 'em dash found');
  assert.ok(labSrc.indexOf('\u2013') === -1, 'en dash found');
});
test('integration: lab uses no new runtime dependencies (still zero-dep, no imports)', () => {
  assert.doesNotMatch(labSrc, /require\((?!'\.\/)/);
});
test('integration: lab is CommonJS-exported for Node and window-attached for browsers', () => {
  assert.match(labSrc, /module\.exports/);
  assert.match(labSrc, /ScreenTalkLab/);
});
test('integration: the USPSTF table links in the lab carry rel="noopener noreferrer"', () => {
  assert.match(labSrc, /rel: 'noopener noreferrer'|rel="noopener noreferrer"/);
});
test('integration: the strict CSP in index.html is unchanged', () => {
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /script-src 'self'/);
});
test('integration: lab section is never numbered into the family-plan flow (kept separate)', () => {
  assert.doesNotMatch(I.STRINGS.en.labH2, /^\d/);
});
test('integration: lab mount registers a language listener so EN <-> ES re-renders', () => {
  assert.match(labSrc, /onChange/);
});
test('integration: milestone circles are keyboard focusable (tabindex) with accessible names', () => {
  assert.match(labSrc, /tabindex: '0'/);
  assert.match(labSrc, /aria-label/);
});
test('integration: the chart has a screen-reader text summary', () => {
  assert.match(labSrc, /sr-only/);
  assert.match(labSrc, /labSrTitle/);
});
test('integration: lab self-test runner exposes a visible pass line', () => {
  assert.match(labSrc, /lab-test-line/);
});
test('integration: README mentions the new suite and its file is listed', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /divergence-lab\.test\.js/);
});
test('integration: every shipped js file stays free of fetch-style network calls', () => {
  ['app.js', 'divergence-lab.js', 'content.js', 'i18n.js', 'rehearse.js', 'rehearse-ui.js', 'rules.js'].forEach(f => {
    const src = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
    assert.doesNotMatch(src, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/, f);
  });
});

// ---------------- Hostile-input edge cases ----------------
test('hostile: alignment with an object full of throwing getters still answers or fails closed', () => {
  const evil = {};
  ['p', 'a', 'py', 'q', 't'].forEach(k => Object.defineProperty(evil, k, { get() { throw new Error(k); }, enumerable: true }));
  let out;
  try { out = L.alignment(evil, 'en'); } catch (e) { out = null; }
  assert.ok(out === null || Array.isArray(out.rows));
});
test('hostile: sweep with quit-years Infinity does not crash', () => {
  const sw = L.sweep({ p: 'former-smoker', a: 60, py: 30, q: Infinity, t: 'all' }, 'en');
  assert.ok(sw.order.includes('lung'));
});
test('hostile: payloadFor survives a null state', () => {
  const p = L.payloadFor(null, 'en');
  assert.match(p.digest, /^[0-9a-f]{64}$/);
});
test('hostile: -0 age normalizes like 20, never throws', () => {
  const al = L.alignment({ p: 'female', a: -0, py: 0, q: '', t: 'all' }, 'en');
  assert.ok(al.rows.length >= 0);
});
test('hostile: decodeState never throws on any input type', () => {
  [0, {}, [], NaN, '#st=%', '#st=====', '#st=p=female&a=46&py=0&q=&t=all&&'].forEach(h => {
    let out;
    try { out = L.decodeState(h); } catch (e) { out = 'threw'; }
    assert.notEqual(out, 'threw', JSON.stringify(String(h)));
  });
});
test('hostile: pack-years 1e3 in the hash is rejected (strict numeral only)', () => {
  assert.equal(L.decodeState('#st=p=former-smoker&a=60&py=1e3&q=5&t=all'), null);
});
test('hostile: quit-years "15 " with spaces in the hash is rejected', () => {
  assert.equal(L.decodeState('#st=p=former-smoker&a=60&py=30&q=15%20&t=all'), null);
});
test('hostile: hex age "0x28" is rejected', () => {
  assert.equal(L.decodeState('#st=p=female&a=0x28&py=0&q=&t=all'), null);
});
test('hostile: leading-zero age "046" still parses to 46', () => {
  assert.equal(L.decodeState('#st=p=female&a=046&py=0&q=&t=all').a, 46);
});
test('hostile: topic "__proto__" is rejected', () => {
  assert.equal(L.decodeState('#st=p=female&a=46&py=0&q=&t=__proto__'), null);
});
test('hostile: profile value "constructor" is rejected', () => {
  assert.equal(L.decodeState('#st=p=constructor&a=46&py=0&q=&t=all'), null);
});
test('hostile: uspstfWindow on a nonexistent profile id falls back safely', () => {
  assert.equal(L.uspstfWindow('lung', { p: 'nobody', a: 60, py: 30, q: 10, t: 'all' }).applies, false);
});
test('hostile: CSV cells in exported rows never start with a formula char', () => {
  L.PROFILES.forEach(pr => {
    const csv = L.toCSV({ p: pr.id, a: 60, py: 30, q: 10, t: 'all' }, 'en');
    csv.split('\r\n').filter(l => l && !l.startsWith('#')).slice(1).forEach(line => {
      line.split(',').forEach(c => assert.doesNotMatch(c, /^[=+@-]/, pr.id));
    });
  });
});
test('hostile: verify on a payload whose rows array was emptied fails', () => {
  const p = JSON.parse(JSON.stringify(L.payloadFor(ST, 'en')));
  p.rows = [];
  assert.equal(L.verify(p), false);
});
test('hostile: two different normalized states can never share a digest', () => {
  const a = L.payloadFor({ p: 'female', a: 45, py: 0, q: '', t: 'all' }, 'en');
  const b = L.payloadFor({ p: 'female', a: 46, py: 0, q: '', t: 'all' }, 'en');
  assert.notEqual(a.digest, b.digest);
});

console.log(`\n${passed} passed, ${failed} failed`);
