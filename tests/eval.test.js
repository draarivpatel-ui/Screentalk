// Run with: node tests/eval.test.js (also run by tests/rules.test.js)
// The deterministic evaluation module must agree with its own hand-labeled corpus on every task,
// keep every failure-mode probe in the expected state, and stay honest about what its scores mean.
const assert = require('node:assert/strict');
const V = require('../js/evaluation.js');
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { failed++; console.error('  FAIL ' + name + '\n       ' + e.message); process.exitCode = 1; }
}
console.log('ScreenTalk evaluation suite');

test('module loads in Node and exposes the documented API', () => {
  ['runEvaluation', 'evaluateGuidelines', 'evaluateUspstf', 'evaluateCost', 'evaluateRehearse',
    'measureLatency', 'evaluateFailureModes', 'formatCliReport'].forEach(k => assert.equal(typeof V[k], 'function'));
  assert.ok(V.GROUND_TRUTH_GUIDELINES.length >= 10);
  assert.ok(V.GROUND_TRUTH_USPSTF.length >= 10);
  assert.ok(V.GROUND_TRUTH_COST.length >= 7);
  assert.ok(V.GROUND_TRUTH_REHEARSE.length >= 3);
});

test('guideline task hits full accuracy and F1 on its labeled corpus', () => {
  const g = V.evaluateGuidelines();
  assert.equal(g.n, V.GROUND_TRUTH_GUIDELINES.length);
  assert.equal(g.accuracy, 1);
  assert.equal(g.f1, 1);
  assert.equal(g.brier, 0);
  assert.ok(g.perCase.every(c => c.correct), 'mislabeled: ' + JSON.stringify(g.perCase.filter(c => !c.correct).map(c => c.id)));
});

test('USPSTF Same/Differs task hits full accuracy on every published edge', () => {
  const u = V.evaluateUspstf();
  assert.equal(u.accuracy, 1);
  assert.ok(u.perCase.every(c => c.correct));
});

test('no-copay task hits full accuracy', () => {
  const c = V.evaluateCost();
  assert.equal(c.accuracy, 1);
  assert.ok(c.perCase.every(x => x.correct));
});

test('rehearsal task reproduces the labeled scores exactly', () => {
  const r = V.evaluateRehearse();
  assert.equal(r.mae, 0);
  assert.equal(r.accuracy, 1);
  const byId = {};
  r.rows.forEach(row => { byId[row.id] = row; });
  assert.equal(byId['r-perfect'].predictedScore, 10);
  assert.equal(byId['r-perfect'].predictedRating, 'ready');
  assert.equal(byId['r-weak'].predictedScore, 0);
  assert.equal(byId['r-weak'].predictedRating, 'practice');
  assert.equal(byId['r-mixed'].predictedScore, 8);
  assert.equal(byId['r-mixed'].predictedRating, 'almost');
});

test('every failure-mode probe lands in its expected state', () => {
  const fm = V.evaluateFailureModes();
  assert.ok(fm.length >= 5);
  const unexpected = fm.filter(f => f.status !== 'confirmed');
  assert.deepEqual(unexpected.map(f => f.id), []);
});

test('runEvaluation aggregates tasks, corpus counts and the naive baseline', () => {
  const rep = V.runEvaluation({ nowFn: () => 0, repeats: 2 });
  assert.equal(rep.corpus.guidelineCases, V.GROUND_TRUTH_GUIDELINES.length);
  assert.equal(rep.corpus.uspstfCases, V.GROUND_TRUTH_USPSTF.length);
  assert.equal(rep.corpus.costCases, V.GROUND_TRUTH_COST.length);
  assert.equal(rep.corpus.rehearseCases, V.GROUND_TRUTH_REHEARSE.length);
  assert.equal(rep.metrics.guidelineAccuracy, 1);
  assert.equal(rep.metrics.rehearseScoreMae, 0);
  assert.ok(rep.baseline.guidelineAccuracy < 1, 'naive baseline must score below the engine');
  assert.ok(rep.comparison.guidelineAccuracyGain > 0);
  assert.ok(rep.corpus.mythCards > 0 && rep.corpus.rehearseRounds === 5);
});

test('latency probe is deterministic under an injected clock', () => {
  let t = 0;
  const lat = V.measureLatency(() => (t += 10), 4);
  assert.equal(lat.repeats, 4);
  assert.equal(lat.totalMs, 10, 'clock is read once before and once after the loop');
  assert.equal(lat.meanMsPerFullSuite, 2.5);
  assert.ok(lat.totalOps > 0);
  assert.ok(lat.meanMsPerOperation >= 0);
});

test('formatCliReport prints the corpus, metrics, baseline and guardrails', () => {
  const txt = V.formatCliReport(V.runEvaluation({ nowFn: () => 0, repeats: 1 }));
  assert.match(txt, /ScreenTalk Evaluation/);
  assert.match(txt, /guideline cases/);
  assert.match(txt, /Failure conditions:/);
  assert.match(txt, /Guardrails:/);
  assert.match(txt, /\[confirmed\]/);
});

test('the report never claims clinical accuracy or patient outcomes', () => {
  const rep = V.runEvaluation({ nowFn: () => 0, repeats: 1 });
  const txt = V.formatCliReport(rep);
  assert.match(txt, /NOT clinical accuracy|not clinical|agreement/i);
  rep.disclaimers.forEach(d => assert.match(d, /./));
});

test('scoreLabels confusion math is correct on a known mix', () => {
  const s = V.scoreLabels([
    { id: 'a', expected: 'x', predicted: 'x' },
    { id: 'b', expected: 'x', predicted: 'y' },
    { id: 'c', expected: null, predicted: null },
    { id: 'd', expected: null, predicted: 'x' }
  ]);
  assert.equal(s.tp, 1); assert.equal(s.fn, 1); assert.equal(s.tn, 1); assert.equal(s.fp, 2);
  assert.equal(s.precision, 0.3333); assert.equal(s.recall, 0.5); assert.equal(s.f1, 0.4); assert.equal(s.accuracy, 0.5);
});

test('brierScore is 0 for confident correct and 1 for confident wrong', () => {
  assert.equal(V.brierScore([{ confidence: 1, outcome: 1 }, { confidence: 1, outcome: 1 }]), 0);
  assert.equal(V.brierScore([{ confidence: 1, outcome: 0 }]), 1);
  assert.equal(V.brierScore([]), 0);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
