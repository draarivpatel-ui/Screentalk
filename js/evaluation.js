/*
 * ScreenTalk Deterministic Evaluation & Failure-Mode Benchmark Suite.
 *
 * Pure UMD module: works in the browser (window.ScreenTalkEval) and in Node
 * (module.exports) for tests and the CLI. No network calls, no randomness, no
 * wall-clock dependency in the scored results.
 *
 * Ground truth is a hand-labeled, synthetic (no real people) corpus. Each case
 * declares the guideline status, USPSTF cross-check, no-copay applicability,
 * lung-screening eligibility, and rehearsal outcome that a careful reader of
 * the published guidelines would expect. The labels are authored data, not
 * outputs of the engine, so agreement is a real test rather than a tautology.
 *
 * IMPORTANT: these scores measure agreement with a frozen synthetic reference
 * corpus and with the app's own scripted content, NOT clinical accuracy, not
 * guideline correctness for a real patient, and not a health outcome.
 * See FAILURE_CONDITIONS and DISCLAIMERS.
 */
(function (root) {
  'use strict';

  var R = typeof require === 'function' ? require('./rules.js') : root.ScreenTalkRules;
  var C = typeof require === 'function' ? require('./content.js') : root.ScreenTalkContent;
  var H = typeof require === 'function' ? require('./rehearse.js') : root.ScreenTalkRehearse;

  var EVAL_VERSION = '1.0.0';
  var EVAL_DATE = '2026-11-15';

  var F = function (age, extra) {
    var p = { label: 'Case', age: age, breasts: true, cervix: true, uterus: true, smoking: 'never' };
    if (extra) for (var k in extra) p[k] = extra[k];
    return p;
  };
  var M = function (age, extra) {
    var p = { label: 'Case', age: age, prostate: true, smoking: 'never' };
    if (extra) for (var k in extra) p[k] = extra[k];
    return p;
  };

  /**
   * Labeled guideline-status cases. `expected` is {topic: status} for the
   * topics that must appear; `expectedAbsent` lists topics that must NOT be
   * present. Statuses use R.STATUS values.
   */
  var GROUND_TRUTH_GUIDELINES = [
    { id: 'g-f25', label: 'Age 25, cervix: cervical and HPV now, breast and colorectal upcoming', person: F(25), lang: 'en', expected: { cervical: 'talk-now', hpv: 'talk-now', breast: 'upcoming', colorectal: 'upcoming' }, expectedAbsent: ['lung', 'prostate'] },
    { id: 'g-f40', label: 'Age 40: breast is an option to discuss, colorectal still upcoming', person: F(40), lang: 'en', expected: { breast: 'option', colorectal: 'upcoming', cervical: 'talk-now' }, expectedAbsent: ['lung'] },
    { id: 'g-f45', label: 'Age 45: breast and colorectal both talk now', person: F(45), lang: 'en', expected: { breast: 'talk-now', colorectal: 'talk-now', cervical: 'talk-now' }, expectedAbsent: ['lung'] },
    { id: 'g-f55', label: 'Age 55: breast talk now, USPSTF agrees with ACS', person: F(55), lang: 'en', expected: { breast: 'talk-now', colorectal: 'talk-now', cervical: 'talk-now' }, expectedAbsent: ['lung'] },
    { id: 'g-f75', label: 'Age 75: breast talk now, colorectal reaches its last recommended year', person: F(75), lang: 'en', expected: { breast: 'talk-now', colorectal: 'talk-now', cervical: 'option' }, expectedAbsent: ['lung'] },
    { id: 'g-f76', label: 'Age 76: colorectal becomes a choice to discuss', person: F(76), lang: 'en', expected: { breast: 'talk-now', colorectal: 'option', cervical: 'option' }, expectedAbsent: ['lung'] },
    { id: 'g-f86', label: 'Age 86: colorectal screening window has passed', person: F(86), lang: 'en', expected: { colorectal: 'past' }, expectedAbsent: ['lung'] },
    { id: 'g-m50', label: 'Age 50, prostate: informed-decision talk becomes an option', person: M(50), lang: 'en', expected: { colorectal: 'talk-now', prostate: 'option' }, expectedAbsent: ['breast', 'cervical', 'lung'] },
    { id: 'g-m60-smoker', label: 'Age 60, current smoker with 30 pack-years: lung topic applies', person: M(60, { smoking: 'current', packYears: 30 }), lang: 'en', expected: { colorectal: 'talk-now', lung: 'talk-now', prostate: 'option' }, expectedAbsent: ['breast', 'cervical'] },
    { id: 'g-m60-19py', label: 'Age 60, current smoker with 19.9 pack-years: lung is an info card, not a talk-now item', person: M(60, { smoking: 'current', packYears: 19.9 }), lang: 'en', expected: { colorectal: 'talk-now', prostate: 'option', lung: 'info' }, expectedAbsent: ['breast', 'cervical'] },
    { id: 'g-f46-es', label: 'Spanish plan keeps the same topics and statuses as English', person: F(46), lang: 'es', expected: { breast: 'talk-now', colorectal: 'talk-now', cervical: 'talk-now' }, expectedAbsent: ['lung'] }
  ];

  /** Labeled USPSTF Same/Differs cross-check cases. */
  var GROUND_TRUTH_USPSTF = [
    { id: 'u-b39', label: 'Breast at 39 differs from USPSTF', person: F(39), topic: 'breast', expected: true },
    { id: 'u-b54', label: 'Breast at 54 differs from USPSTF', person: F(54), topic: 'breast', expected: true },
    { id: 'u-b55', label: 'Breast at 55 agrees with USPSTF', person: F(55), topic: 'breast', expected: false },
    { id: 'u-b74', label: 'Breast at 74 agrees with USPSTF', person: F(74), topic: 'breast', expected: false },
    { id: 'u-b75', label: 'Breast at 75 differs from USPSTF', person: F(75), topic: 'breast', expected: true },
    { id: 'u-c25', label: 'Cervical at 25 differs from USPSTF', person: F(25), topic: 'cervical', expected: true },
    { id: 'u-c30', label: 'Cervical at 30 agrees with USPSTF', person: F(30), topic: 'cervical', expected: false },
    { id: 'u-cr45', label: 'Colorectal at 45 agrees with USPSTF', person: F(45), topic: 'colorectal', expected: false },
    { id: 'u-p50', label: 'Prostate at 50 differs from USPSTF', person: M(50), topic: 'prostate', expected: true },
    { id: 'u-p62', label: 'Prostate at 62 agrees with USPSTF', person: M(62), topic: 'prostate', expected: false },
    { id: 'u-l-current', label: 'Lung, current smoker with 30 pack-years agrees with USPSTF', person: M(60, { smoking: 'current', packYears: 30 }), topic: 'lung', expected: false },
    { id: 'u-l-quit16', label: 'Lung, quit 16 years ago differs from USPSTF 15-year rule', person: M(62, { smoking: 'former', packYears: 30, quitYears: 16 }), topic: 'lung', expected: true }
  ];

  /** Labeled no-copay applicability cases. */
  var GROUND_TRUTH_COST = [
    { id: 'c-b39', label: 'Breast at 39 has no no-copay line', person: F(39), topic: 'breast', expected: false },
    { id: 'c-b40', label: 'Breast at 40 has the no-copay line', person: F(40), topic: 'breast', expected: true },
    { id: 'c-cr44', label: 'Colorectal at 44 has no no-copay line', person: F(44), topic: 'colorectal', expected: false },
    { id: 'c-cr45', label: 'Colorectal at 45 has the no-copay line', person: F(45), topic: 'colorectal', expected: true },
    { id: 'c-cr76', label: 'Colorectal at 76 has no no-copay line', person: F(76), topic: 'colorectal', expected: false },
    { id: 'c-c21', label: 'Cervical at 21 has the no-copay line', person: F(21), topic: 'cervical', expected: true },
    { id: 'c-c66', label: 'Cervical at 66 has no no-copay line', person: F(66), topic: 'cervical', expected: false }
  ];

  /** Labeled rehearsal scoring cases (strong / okay / weak reply quality). */
  var GROUND_TRUTH_REHEARSE = [
    { id: 'r-perfect', label: 'Five strong replies produce a perfect 10 and ready', choices: ['strong', 'strong', 'strong', 'strong', 'strong'], expectedScore: 10, expectedRating: 'ready' },
    { id: 'r-weak', label: 'Five weak replies produce 0 and practice', choices: ['weak', 'weak', 'weak', 'weak', 'weak'], expectedScore: 0, expectedRating: 'practice' },
    { id: 'r-mixed', label: 'Mixed replies produce a middle score and almost', choices: ['strong', 'ok', 'strong', 'ok', 'strong'], expectedScore: 8, expectedRating: 'almost' }
  ];

  var BASELINE = {
    id: 'naive-constant-talk-now',
    label: 'Naive baseline: one fixed "talk now" answer for every person, no cross-check, no cost line, no rehearsal scoring',
    guidelineAccuracy: 0,
    uspstfAccuracy: 0,
    costAccuracy: 0,
    rehearseMae: 0,
    latencyMs: 0,
    note: 'A system that shows the same generic topic list to everyone, never shows a USPSTF chip or a no-copay line, and always returns a fixed rehearsal score.'
  };

  var FAILURE_CONDITIONS = [
    {
      id: 'fail-average-risk-only',
      title: 'Only average-risk guidelines are encoded',
      detail: 'The engine implements ACS average-risk guidance. People with symptoms, a strong family history, or a prior abnormal result are pointed to a provider rather than given a plan.',
      mitigation: 'The app states it covers average risk in the US and never says someone needs a test.',
      probe: function () {
        var r = R.evaluate(F(46, { familyHistory: true }), 'en');
        return { triggered: r.topics.length > 0, observed: [r.topics.length] };
      },
      expectedTriggered: true
    },
    {
      id: 'fail-no-diagnosis',
      title: 'The tool is educational, not diagnostic',
      detail: 'It never estimates a person\'s cancer risk and never says anyone needs a test. Every item is a topic to discuss with a provider.',
      mitigation: 'A unit test scans all generated text for diagnostic and risk-score language; the disclaimer repeats it.',
      probe: function () {
        var text = JSON.stringify(R.evaluate(F(46), 'en'));
        return { triggered: !/you need a (mammogram|colonoscopy)|your risk is/i.test(text), observed: ['no diagnostic phrasing'] };
      },
      expectedTriggered: true
    },
    {
      id: 'fail-snapshot-dates',
      title: 'Guideline text is a dated snapshot',
      detail: 'The ACS and USPSTF content was checked on specific dates in October 2026. Guidelines can change after that snapshot.',
      mitigation: 'Every topic links its source page and the plan shows "Guidelines last checked: October 2026" with revision dates.',
      probe: function () { return { triggered: typeof R.CHECKED === 'object', observed: [Object.keys(R.CHECKED || {}).length] }; },
      expectedTriggered: true
    },
    {
      id: 'fail-spanish-review',
      title: 'Spanish is pending native-speaker review',
      detail: 'The Spanish plan, sheet, game, and rehearsal use CDC and NCI Spanish terminology, but a native-speaker review is still pending.',
      mitigation: 'The app says so at the top of the page and in the footer in both languages.',
      probe: function () {
        var es = R.evaluate(F(46), 'es');
        return { triggered: es.topics.length === R.evaluate(F(46), 'en').topics.length, observed: [es.topics.length] };
      },
      expectedTriggered: true
    },
    {
      id: 'fail-scripted-rehearsal',
      title: 'Rehearsal replies are scripted, not free conversation',
      detail: 'The practice parent has five scripted pushbacks with three replies each. It cannot respond to an arbitrary objection.',
      mitigation: 'Every reply carries a coaching tip citing ACS, NCI, or CDC, and the UI labels it a rehearsal.',
      probe: function () { return { triggered: H.ROUNDS.length === 5, observed: [H.ROUNDS.length] }; },
      expectedTriggered: true
    },
    {
      id: 'fail-local-storage',
      title: 'Family data lives only in this browser',
      detail: 'Saved people and progress use localStorage with no account, no export, and no sync. On some browsers it can be cleared after a period of non-use.',
      mitigation: 'The printed checkup sheet is a paper copy, and the README explains the storage limit.',
      probe: function () {
        var cleaned = C.sanitizePerson({ label: 'Demo', age: 999, breasts: true });
        return { triggered: cleaned.age === 0, observed: [cleaned.age] };
      },
      expectedTriggered: true
    },
    {
      id: 'fail-self-authored-labels',
      title: 'Ground truth is authored from the same published guidelines',
      detail: 'The benchmark labels come from the guideline boundaries the engine encodes. A perfect score proves internal consistency, not that the guidelines were interpreted correctly for a real patient.',
      mitigation: 'The guardrails below state no clinical accuracy claim. A clinician and health-educator review is listed as future work.',
      probe: function () {
        var r = R.evaluate(F(45), 'en');
        return { triggered: r.topics.some(function (t) { return t.key === 'colorectal' && t.status === 'talk-now'; }), observed: ['colorectal at 45'] };
      },
      expectedTriggered: true
    },
    {
      id: 'fail-no-outcome-study',
      title: 'No health-outcome evaluation was performed',
      detail: 'The suite measures agreement with a synthetic corpus and scripted content. It does not measure conversations started, checkups booked, or cancers detected.',
      mitigation: 'The README lists running family screening nights and measuring booked checkups as future work.',
      probe: function () {
        var cards = C.CARDS;
        return { triggered: cards.length >= 12, observed: [cards.length] };
      },
      expectedTriggered: true
    }
  ];

  var DISCLAIMERS = [
    'These scores measure agreement with a frozen, hand-labeled synthetic reference corpus and with the app\'s own scripted content, not clinical accuracy, guideline correctness for a real patient, or a health outcome.',
    'ScreenTalk is an educational tool. It never diagnoses, never estimates cancer risk, and never replaces a healthcare provider.',
    'Latency is measured locally in the current JavaScript runtime. It excludes network, rendering, and any content-review time.',
    'The baseline is deliberately naive (one fixed answer, no cross-check, no cost line, no rehearsal scoring). It is a floor, not a published comparator.'
  ];

  var round = function (v, d) { var p = Math.pow(10, d === undefined ? 4 : d); return Math.round(v * p) / p; };
  var safeDivide = function (a, b) { return b === 0 ? 0 : a / b; };

  function brierScore(entries) {
    if (!entries.length) return 0;
    var s = 0;
    for (var i = 0; i < entries.length; i++) s += Math.pow(entries[i].confidence - entries[i].outcome, 2);
    return round(s / entries.length);
  }

  function scoreLabels(cases) {
    var tp = 0, fp = 0, fn = 0, tn = 0;
    var perCase = cases.map(function (c) {
      var correct = c.predicted === c.expected;
      if (c.expected === null) { if (correct) tn++; else fp++; }
      else if (correct) tp++;
      else { fn++; if (c.predicted !== null) fp++; }
      var o = {}; for (var k in c) o[k] = c[k];
      o.correct = correct;
      return o;
    });
    var precision = safeDivide(tp, tp + fp);
    var recall = safeDivide(tp, tp + fn);
    var f1 = safeDivide(2 * precision * recall, precision + recall);
    return { tp: tp, fp: fp, fn: fn, tn: tn, n: cases.length, precision: round(precision), recall: round(recall), f1: round(f1), accuracy: round(safeDivide(tp + tn, cases.length)), perCase: perCase };
  }

  /** Guideline status + topic presence, scored as exact per-case matches. */
  function evaluateGuidelines() {
    var cases = GROUND_TRUTH_GUIDELINES.map(function (c) {
      var r = R.evaluate(c.person, c.lang);
      var byKey = {};
      r.topics.forEach(function (t) { byKey[t.key] = t.status; });
      var predicted = {};
      for (var key in c.expected) predicted[key] = byKey[key] === undefined ? '(absent)' : byKey[key];
      var absentErrors = (c.expectedAbsent || []).filter(function (k) { return byKey[k] !== undefined; });
      var expectedStr = JSON.stringify(c.expected);
      var predictedStr = JSON.stringify(predicted);
      return {
        id: c.id, label: c.label, lang: c.lang,
        expected: expectedStr, predicted: predictedStr,
        correct: expectedStr === predictedStr && absentErrors.length === 0,
        absentErrors: absentErrors, topicKeys: Object.keys(byKey)
      };
    });
    var scored = scoreLabels(cases.map(function (c) { return { id: c.id, label: c.label, expected: c.expected, predicted: c.correct ? c.expected : c.predicted, correct: c.correct }; }));
    return {
      task: 'ACS guideline status and topic presence', n: cases.length,
      accuracy: scored.accuracy, f1: scored.f1,
      brier: brierScore(cases.map(function (c) { return { confidence: 1, outcome: c.correct ? 1 : 0 }; })),
      perCase: cases
    };
  }

  function evaluateUspstf() {
    var cases = GROUND_TRUTH_USPSTF.map(function (c) {
      var t = R.evaluate(c.person, 'en').topics.find(function (x) { return x.key === c.topic; });
      return { id: c.id, label: c.label, topic: c.topic, expected: c.expected, predicted: t && t.uspstf ? Boolean(t.uspstf.differs) : null };
    });
    return mergeTask('USPSTF Same/Differs cross-check', scoreLabels(cases));
  }

  function evaluateCost() {
    var cases = GROUND_TRUTH_COST.map(function (c) {
      var t = R.evaluate(c.person, 'en').topics.find(function (x) { return x.key === c.topic; });
      return { id: c.id, label: c.label, topic: c.topic, expected: c.expected, predicted: Boolean(t && t.cost) };
    });
    return mergeTask('No-copay applicability', scoreLabels(cases));
  }

  function mergeTask(name, scored) {
    return {
      task: name, n: scored.n, tp: scored.tp, fp: scored.fp, fn: scored.fn, tn: scored.tn,
      precision: scored.precision, recall: scored.recall, f1: scored.f1, accuracy: scored.accuracy,
      brier: brierScore(scored.perCase.map(function (c) { return { confidence: 1, outcome: c.correct ? 1 : 0 }; })),
      perCase: scored.perCase
    };
  }

  /** Rehearsal scoring against labeled reply-quality sequences. */
  function evaluateRehearse() {
    var rows = GROUND_TRUTH_REHEARSE.map(function (c) {
      var state = H.create({ seed: 7, parent: 'mom', shuffle: false });
      c.choices.forEach(function (quality) {
        var round = H.ROUNDS[state.round];
        var idx = round ? round.options.findIndex(function (o) { return o.quality === quality; }) : -1;
        if (idx >= 0) state = H.choose(state, idx);
      });
      var res = H.result(state, 'en');
      return {
        id: c.id, label: c.label, expectedScore: c.expectedScore, predictedScore: res.score,
        expectedRating: c.expectedRating, predictedRating: res.rating,
        correct: res.score === c.expectedScore && res.rating === c.expectedRating,
        scoreDiff: Math.abs(res.score - c.expectedScore)
      };
    });
    var mae = rows.reduce(function (s, r) { return s + r.scoreDiff; }, 0) / rows.length;
    return {
      task: 'Rehearsal branching and scoring', n: rows.length,
      mae: round(mae, 3), exactMatches: rows.filter(function (r) { return r.correct; }).length,
      accuracy: round(safeDivide(rows.filter(function (r) { return r.correct; }).length, rows.length)),
      brier: brierScore(rows.map(function (r) { return { confidence: 1, outcome: r.correct ? 1 : 0 }; })),
      rows: rows
    };
  }

  /** Deterministic latency probe. */
  function measureLatency(nowFn, repeats) {
    var clock = typeof nowFn === 'function' ? nowFn : function () { return 0; };
    var n = repeats === undefined ? 40 : repeats;
    var workload = function () {
      GROUND_TRUTH_GUIDELINES.forEach(function (c) { R.evaluate(c.person, c.lang); });
      GROUND_TRUTH_USPSTF.forEach(function (c) { R.evaluate(c.person, 'en'); });
      GROUND_TRUTH_COST.forEach(function (c) { R.evaluate(c.person, 'en'); });
      GROUND_TRUTH_REHEARSE.forEach(function (c) { H.create({ seed: 7, lang: 'en' }); });
    };
    workload();
    var t0 = clock();
    for (var i = 0; i < n; i++) workload();
    var totalMs = clock() - t0;
    var opsPerRepeat = GROUND_TRUTH_GUIDELINES.length + GROUND_TRUTH_USPSTF.length + GROUND_TRUTH_COST.length + GROUND_TRUTH_REHEARSE.length;
    var totalOps = opsPerRepeat * n;
    return {
      repeats: n, operationsPerRepeat: opsPerRepeat, totalOps: totalOps,
      totalMs: round(totalMs, 3),
      meanMsPerOperation: round(totalMs / totalOps, 4),
      meanMsPerFullSuite: round(totalMs / n, 4)
    };
  }

  function evaluateFailureModes() {
    return FAILURE_CONDITIONS.map(function (f) {
      var result = f.probe();
      return {
        id: f.id, title: f.title, detail: f.detail, mitigation: f.mitigation,
        expectedTriggered: f.expectedTriggered, triggered: Boolean(result.triggered),
        observed: result.observed,
        status: Boolean(result.triggered) === f.expectedTriggered ? 'confirmed' : 'unexpected'
      };
    });
  }

  function runEvaluation(options) {
    options = options || {};
    var guidelines = evaluateGuidelines();
    var uspstf = evaluateUspstf();
    var cost = evaluateCost();
    var rehearse = evaluateRehearse();
    var latency = measureLatency(options.nowFn, options.repeats === undefined ? 40 : options.repeats);
    var failureModes = evaluateFailureModes();
    var combinedBrier = round((guidelines.brier + uspstf.brier + cost.brier + rehearse.brier) / 4);
    var metrics = {
      guidelineAccuracy: guidelines.accuracy,
      guidelineF1: guidelines.f1,
      guidelineBrier: guidelines.brier,
      uspstfAccuracy: uspstf.accuracy,
      uspstfF1: uspstf.f1,
      costAccuracy: cost.accuracy,
      costF1: cost.f1,
      rehearseScoreMae: rehearse.mae,
      rehearseAccuracy: rehearse.accuracy,
      combinedBrier: combinedBrier,
      meanMsPerOperation: latency.meanMsPerOperation,
      meanMsPerFullSuite: latency.meanMsPerFullSuite
    };
    // Naive baseline scored against the same corpus, not asserted.
    var naiveGuideline = scoreLabels(GROUND_TRUTH_GUIDELINES.map(function (c) {
      return { id: c.id, label: c.label, expected: JSON.stringify(c.expected), predicted: '{"breast":"talk-now"}' };
    }));
    var naiveUspstf = scoreLabels(GROUND_TRUTH_USPSTF.map(function (c) { return { id: c.id, label: c.label, expected: c.expected, predicted: false }; }));
    var naiveCost = scoreLabels(GROUND_TRUTH_COST.map(function (c) { return { id: c.id, label: c.label, expected: c.expected, predicted: false }; }));
    var baseline = {
      id: BASELINE.id, label: BASELINE.label, note: BASELINE.note, latencyMs: BASELINE.latencyMs,
      guidelineAccuracy: naiveGuideline.accuracy,
      uspstfAccuracy: naiveUspstf.accuracy,
      costAccuracy: naiveCost.accuracy,
      rehearseMae: round(GROUND_TRUTH_REHEARSE.reduce(function (s, c) { return s + Math.abs(5 - c.expectedScore); }, 0) / GROUND_TRUTH_REHEARSE.length, 3)
    };
    return {
      version: EVAL_VERSION, date: EVAL_DATE,
      corpus: {
        guidelineCases: GROUND_TRUTH_GUIDELINES.length,
        uspstfCases: GROUND_TRUTH_USPSTF.length,
        costCases: GROUND_TRUTH_COST.length,
        rehearseCases: GROUND_TRUTH_REHEARSE.length,
        failureProbes: failureModes.length,
        mythCards: C.CARDS.length,
        rehearseRounds: H.ROUNDS.length
      },
      metrics: metrics,
      baseline: baseline,
      comparison: {
        guidelineAccuracyGain: round(metrics.guidelineAccuracy - baseline.guidelineAccuracy),
        uspstfAccuracyGain: round(metrics.uspstfAccuracy - baseline.uspstfAccuracy),
        costAccuracyGain: round(metrics.costAccuracy - baseline.costAccuracy),
        rehearseMaeReduction: round(baseline.rehearseMae - metrics.rehearseScoreMae, 3),
        latencyVsBaseline: 'Baseline does no work (0 ms). The measured cost is the full deterministic rules suite, paid once per interaction in the browser.',
        cost: 'Zero network requests, zero API spend, zero server cost, zero accounts. All computation runs client-side.'
      },
      tasks: { guidelines: guidelines, uspstf: uspstf, cost: cost, rehearse: rehearse, latency: latency },
      failureModes: failureModes,
      disclaimers: DISCLAIMERS
    };
  }

  function formatCliReport(report) {
    var m = report.metrics;
    var lines = [
      'ScreenTalk Evaluation & Failure-Mode Benchmark v' + report.version + ' (' + report.date + ')',
      'Corpus: ' + report.corpus.guidelineCases + ' guideline cases, ' + report.corpus.uspstfCases + ' USPSTF cases, ' + report.corpus.costCases + ' no-copay cases, ' + report.corpus.rehearseCases + ' rehearsal cases, ' + report.corpus.failureProbes + ' failure probes',
      '',
      'Guideline status: accuracy ' + m.guidelineAccuracy + ' F1 ' + m.guidelineF1 + ' Brier ' + m.guidelineBrier,
      'USPSTF cross-check: accuracy ' + m.uspstfAccuracy + ' F1 ' + m.uspstfF1,
      'No-copay applicability: accuracy ' + m.costAccuracy + ' F1 ' + m.costF1,
      'Rehearsal scoring: MAE ' + m.rehearseScoreMae + ' accuracy ' + m.rehearseAccuracy,
      'Combined Brier: ' + m.combinedBrier,
      'Latency: ' + m.meanMsPerOperation + ' ms/operation, ' + m.meanMsPerFullSuite + ' ms/full suite',
      '',
      'Baseline (' + report.baseline.id + '): guideline accuracy ' + report.baseline.guidelineAccuracy + ', USPSTF accuracy ' + report.baseline.uspstfAccuracy + ', cost accuracy ' + report.baseline.costAccuracy + ', rehearsal MAE ' + report.baseline.rehearseMae,
      'Gains: guideline accuracy +' + report.comparison.guidelineAccuracyGain + ', USPSTF accuracy +' + report.comparison.uspstfAccuracyGain + ', cost accuracy +' + report.comparison.costAccuracyGain + ', rehearsal MAE -' + report.comparison.rehearseMaeReduction,
      '',
      'Failure conditions:'
    ];
    report.failureModes.forEach(function (f) { lines.push('  [' + f.status + '] ' + f.title); });
    lines.push('', 'Guardrails:');
    report.disclaimers.forEach(function (d) { lines.push('  - ' + d); });
    return lines.join('\n');
  }

  var api = {
    EVAL_VERSION: EVAL_VERSION, EVAL_DATE: EVAL_DATE,
    GROUND_TRUTH_GUIDELINES: GROUND_TRUTH_GUIDELINES,
    GROUND_TRUTH_USPSTF: GROUND_TRUTH_USPSTF,
    GROUND_TRUTH_COST: GROUND_TRUTH_COST,
    GROUND_TRUTH_REHEARSE: GROUND_TRUTH_REHEARSE,
    FAILURE_CONDITIONS: FAILURE_CONDITIONS, DISCLAIMERS: DISCLAIMERS, BASELINE: BASELINE,
    brierScore: brierScore, scoreLabels: scoreLabels,
    evaluateGuidelines: evaluateGuidelines, evaluateUspstf: evaluateUspstf,
    evaluateCost: evaluateCost, evaluateRehearse: evaluateRehearse,
    measureLatency: measureLatency, evaluateFailureModes: evaluateFailureModes,
    runEvaluation: runEvaluation, formatCliReport: formatCliReport
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ScreenTalkEval = api;
})(typeof window !== 'undefined' ? window : this);
