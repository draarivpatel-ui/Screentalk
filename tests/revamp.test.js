// Run with: node tests/revamp.test.js
// Regression checks for the local engineering revamp.
const assert = require('node:assert/strict');
const L = require('../js/divergence-lab.js');
const fs = require('node:fs');
const crypto = require('node:crypto');
let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { failed++; console.error('  FAIL ' + name + '\n       ' + e.message); process.exitCode = 1; } }

test('chip pressed-state color and background change atomically', () => {
  const css = fs.readFileSync('css/styles.css', 'utf8');
  const chip = css.match(/\.chip\s*\{[^}]+\}/)[0];
  assert.ok(!/transition:[^;]*(background-color|color|border-color)/.test(chip), chip);
});

test('CSV export neutralizes tab and carriage-return formula prefixes', () => {
  for (const x of ['\t=CMD()', '\r=CMD()']) {
    const out = L.csvCell(x).replace(/^"|"$/g, '');
    assert.equal(out[0], "'", out);
  }
});

test('canonical serialization drops undefined object fields like JSON', () => {
  assert.equal(L.canonical({ a: undefined, b: 1 }), '{"b":1}');
  assert.equal(L.canonical([undefined, 1]), '[null,1]');
});

test('canonical serialization rejects cyclic input instead of recursing forever', () => {
  const x = {}; x.self = x;
  assert.throws(() => L.canonical(x), /cyclic/i);
  let deep = 0;
  for (let i = 0; i < 5000; i++) deep = { a: deep };
  assert.equal(L.canonical(deep).length, 6 * 5000 + 1, 'deep input serializes without a stack overflow');
});

test('sha256 handles unpaired surrogate input without throwing', () => {
  assert.equal(L.sha256('\ud800'), crypto.createHash('sha256').update('\ud800', 'utf8').digest('hex'));
  assert.equal(L.sha256('x\udfffy'), crypto.createHash('sha256').update('x\udfffy', 'utf8').digest('hex'));
});
