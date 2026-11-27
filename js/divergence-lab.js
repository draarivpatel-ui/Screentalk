/*
 * ScreenTalk guideline comparison lab
 * An interactive workbench that compares the American Cancer Society (ACS) screening
 * guidelines with the U.S. Preventive Services Task Force (USPSTF) recommendations,
 * topic by topic, using the real rules engine (js/rules.js) on both sides.
 *
 * This is education, not diagnosis. It never says someone "needs" a test and never
 * estimates anyone's cancer risk. Every number comes from evaluate() in rules.js.
 *
 * Pure JavaScript, no build step, no network calls. The pure parts (alignment, sweep,
 * SHA-256 brief exporter, #st= bookmark codec, self-tests) run in Node for tests;
 * mount() draws the section in the browser and is called from app.js.
 */
(function (root) {
  'use strict';

  var isNode = typeof module !== 'undefined' && module.exports;
  var R = isNode ? require('./rules.js') : root.ScreenTalkRules;
  var I = isNode ? require('./i18n.js') : root.ScreenTalkI18n;

  var TOPICS = ['breast', 'colorectal', 'cervical', 'lung', 'prostate', 'endometrial', 'hpv'];
  var AGE_MIN = 20, AGE_MAX = 85, PY_MAX = 60, Q_MAX = 30;

  // ---------- Five fixed body-trait profiles ----------
  // The sliders supply age, pack-years and years since quitting; everything else about
  // the person comes from the chosen profile, mirroring the family-plan form.
  var PROFILES = [
    { id: 'female', labelKey: 'labProf1',
      person: { breasts: true, cervix: true, uterus: true, smoking: 'never' } },
    { id: 'female-meno', labelKey: 'labProf2',
      person: { breasts: true, cervix: true, uterus: true, menopause: true, smoking: 'never' } },
    { id: 'male', labelKey: 'labProf3',
      person: { prostate: true, smoking: 'never' } },
    { id: 'male-aa', labelKey: 'labProf4',
      person: { prostate: true, africanAmerican: true, smoking: 'never' } },
    { id: 'former-smoker', labelKey: 'labProf5',
      person: { breasts: true, cervix: true, uterus: true, smoking: 'former' } }
  ];

  // USPSTF recommended windows, mirroring the USPSTF text in rules.js (checked Oct 11, 2026).
  // win = where USPSTF recommends screening; soft = a selective/per-person range.
  var USPSTF_WIN = {
    breast: { win: [[40, 74]], soft: [] },
    colorectal: { win: [[45, 75]], soft: [[76, 85]] },
    cervical: { win: [[21, 65]], soft: [] },
    lung: { win: [[50, 80]], soft: [] },
    prostate: { win: [[55, 69]], soft: [] }
  };

  var SCHEMA = { p: 1, a: 1, py: 1, q: 1, t: 1 };

  function hasOwn(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  function num(v) {
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    if (typeof v !== 'string') return NaN;
    var s = v.trim();
    if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
    return Number(s);
  }
  function lang(l) { return l === 'es' ? 'es' : 'en'; }
  function profileById(id) {
    for (var i = 0; i < PROFILES.length; i++) if (PROFILES[i].id === id) return PROFILES[i];
    return null;
  }
  function profileIndex(id) {
    for (var i = 0; i < PROFILES.length; i++) if (PROFILES[i].id === id) return i;
    return -1;
  }

  /** Build a rules-engine person from a profile id and the lab inputs {a, py, q}. */
  function personFor(profileId, st) {
    var prof = profileById(profileId);
    var p = { label: 'Lab', age: st ? st.a : 0 };
    if (!prof) return p;
    var keys = ['breasts', 'cervix', 'uterus', 'prostate', 'menopause', 'africanAmerican', 'prostateFamily', 'familyHistory', 'smoking'];
    keys.forEach(function (k) { if (hasOwn(prof.person, k)) p[k] = prof.person[k]; });
    if (prof.person.smoking === 'former' || prof.person.smoking === 'current') {
      p.packYears = st ? st.py : 0;
      if (prof.person.smoking === 'former') p.quitYears = st && st.q !== undefined ? st.q : '';
    }
    return p;
  }

  // ---------- State shape ----------
  // { p: profile id, a: age 20-85 int, py: pack-years 0-60, q: '' or 0-30, t: topic or 'all' }
  function clampN(v, lo, hi) { var n = num(v); if (!(n >= lo)) return lo; return n > hi ? hi : n; }
  function normalize(st) {
    st = st && typeof st === 'object' ? st : {};
    var p = hasOwn(st, 'p') && profileById(st.p) ? st.p : 'female';
    var a = Math.round(clampN(hasOwn(st, 'a') ? st.a : 46, AGE_MIN, AGE_MAX));
    var py = Math.round(clampN(hasOwn(st, 'py') ? st.py : 0, 0, PY_MAX) * 10) / 10;
    var qv = hasOwn(st, 'q') ? st.q : '';
    var q = qv === '' || qv == null || !isFinite(num(qv)) ? '' : Math.round(clampN(qv, 0, Q_MAX) * 10) / 10;
    var t = hasOwn(st, 't') && (st.t === 'all' || TOPICS.indexOf(st.t) >= 0) ? st.t : 'all';
    return { p: p, a: a, py: py, q: q, t: t };
  }

  // ---------- #st= bookmark codec ----------
  // Strict and fail-closed: only the five schema keys, in fixed order on write, each
  // read through hasOwnProperty so __proto__/constructor keys can never leak in.
  function encodeState(st) {
    var s = normalize(st);
    return '#st=' + ['p', 'a', 'py', 'q', 't'].map(function (k) {
      return k + '=' + encodeURIComponent(String(s[k]));
    }).join('&');
  }
  function decodeComponent(s) {
    try { return decodeURIComponent(s); } catch (e) { return null; }
  }
  function decodeState(hash) {
    var h = String(hash == null ? '' : hash);
    if (h.charAt(0) === '#') h = h.slice(1);
    if (h.indexOf('st=') !== 0) return null;
    var body = h.slice(3);
    if (body === '' || body.length > 200) return null;
    var parts = body.split('&');
    if (parts.length !== 5) return null;
    var raw = {};
    for (var i = 0; i < parts.length; i++) {
      var kv = parts[i].split('=');
      if (kv.length !== 2) return null;
      var k = decodeComponent(kv[0]);
      var v = decodeComponent(kv[1]);
      if (k == null || v == null) return null;
      if (!hasOwn(SCHEMA, k)) return null;      // unknown keys (incl. __proto__, constructor) rejected
      if (hasOwn(raw, k)) return null;           // duplicate keys rejected
      raw[k] = v;
    }
    for (var kk in SCHEMA) {
      if (!hasOwn(SCHEMA, kk)) continue;         // own keys only (defense in depth)
      if (!hasOwn(raw, kk)) return null;         // all five fields required
    }
    if (!profileById(raw.p)) return null;
    if (!/^\d+$/.test(raw.a)) return null;
    var a = Number(raw.a);
    if (a < AGE_MIN || a > AGE_MAX) return null;
    if (!/^\d+(\.\d+)?$/.test(raw.py)) return null;
    var py = Number(raw.py);
    if (py < 0 || py > PY_MAX) return null;
    var q = '';
    if (raw.q !== '') {
      if (!/^\d+(\.\d+)?$/.test(raw.q)) return null;
      q = Number(raw.q);
      if (q < 0 || q > Q_MAX) return null;
    }
    if (raw.t !== 'all' && TOPICS.indexOf(raw.t) < 0) return null;
    return { p: raw.p, a: a, py: py, q: q, t: raw.t };
  }
  /** Base URL for share links: current page without the hash (keeps ?lang=es). */
  function buildShareUrl(base, st) {
    return String(base || '').split('#')[0] + encodeState(st);
  }
  function stateKey(st) {
    var s = normalize(st);
    return s.p + '|' + s.a + '|' + s.py + '|' + s.q + '|' + s.t;
  }

  // ---------- Alignment: ACS vs USPSTF, topic by topic ----------
  function statusLabels(l) {
    var m = I && I.t ? I.t(l, 'status') : null;
    return m && typeof m === 'object' ? m : {};
  }
  function alignment(state, l) {
    var st = normalize(state);
    var res = R.evaluate(personFor(st.p, st), l);
    var labels = statusLabels(l);
    var rows = [], nonComparable = [];
    (res.topics || []).forEach(function (t) {
      var row = {
        key: t.key, title: t.title, status: t.status,
        statusLabel: labels[t.status] || t.status,
        summary: t.summary, source: t.source, revised: t.revised, checked: t.checked
      };
      if (t.uspstf) {
        row.differs = !!t.uspstf.differs;
        row.uspstfText = t.uspstf.text;
        row.uspstfSource = t.uspstf.source;
        row.uspstfFinal = t.uspstf.final;
        row.noCopay = !!t.cost;
        row.costText = t.cost ? t.cost.text : '';
        rows.push(row);
      } else {
        nonComparable.push(row);
      }
    });
    var same = rows.filter(function (r) { return !r.differs; }).length;
    var diff = rows.filter(function (r) { return r.differs; }).length;
    var cost = rows.filter(function (r) { return r.noCopay; }).length;
    return {
      state: st, rows: rows, nonComparable: nonComparable,
      counts: { same: same, differs: diff, noCopay: cost, comparable: rows.length },
      timeline: res.timeline || []
    };
  }

  // ---------- Age-horizon sweep, 20..85 ----------
  // Evaluates the active profile at every age in the window and records where each
  // topic's ACS status or USPSTF Same/Differs answer changes, plus the spans where
  // the two guidelines differ.
  function sweep(state, l) {
    var st = normalize(state);
    var map = {};
    TOPICS.forEach(function (k) {
      map[k] = { key: k, present: false, transitions: [], divergences: [], statusAt: [], differsAt: [] };
    });
    for (var a = AGE_MIN; a <= AGE_MAX; a++) {
      var res = R.evaluate(personFor(st.p, { a: a, py: st.py, q: st.q }), l);
      var seen = {};
      (res.topics || []).forEach(function (t) {
        seen[t.key] = true;
        var m = map[t.key];
        m.present = true;
        m.statusAt.push(t.status);
        m.differsAt.push(t.uspstf ? !!t.uspstf.differs : null);
      });
      TOPICS.forEach(function (k) {
        if (!seen[k]) { map[k].statusAt.push(null); map[k].differsAt.push(null); }
      });
    }
    TOPICS.forEach(function (k) {
      var m = map[k];
      if (!m.present) return;
      for (var i = 1; i < m.statusAt.length; i++) {
        var age = AGE_MIN + i;
        if (m.statusAt[i] !== m.statusAt[i - 1]) {
          m.transitions.push({ age: age, field: 'status', from: m.statusAt[i - 1], to: m.statusAt[i] });
        }
        if (m.differsAt[i] !== m.differsAt[i - 1]) {
          m.transitions.push({ age: age, field: 'differs', from: m.differsAt[i - 1], to: m.differsAt[i] });
        }
      }
      m.transitions.sort(function (x, y) { return x.age - y.age; });
      var start = -1;
      for (var j = 0; j <= m.differsAt.length; j++) {
        var d = j < m.differsAt.length ? m.differsAt[j] : null;
        if (d === true && start < 0) start = j;
        if (d !== true && start >= 0) { m.divergences.push([AGE_MIN + start, AGE_MIN + j - 1]); start = -1; }
      }
    });
    var order = TOPICS.filter(function (k) { return map[k].present; });
    return { state: st, topics: map, order: order };
  }

  /** Upcoming milestones: every recorded transition strictly after the state's age. */
  function milestones(state, l) {
    var st = normalize(state);
    var sw = sweep(st, l);
    var out = [];
    sw.order.forEach(function (k) {
      sw.topics[k].transitions.forEach(function (tr) {
        if (tr.age > st.a) {
          out.push({
            topic: k, age: tr.age, field: tr.field, from: tr.from, to: tr.to,
            starts: tr.field === 'status' && tr.from === 'upcoming'
          });
        }
      });
    });
    out.sort(function (x, y) { return x.age - y.age || (x.topic < y.topic ? -1 : 1); });
    return out;
  }

  /** USPSTF window for a topic in the current state; null when USPSTF has no note. */
  function uspstfWindow(key, st) {
    if (!hasOwn(USPSTF_WIN, key)) return null;
    var w = USPSTF_WIN[key];
    var applies = true;
    if (key === 'lung') {
      var prof = profileById(st.p);
      var smoking = prof && prof.person.smoking;
      applies = smoking === 'current' ||
        (smoking === 'former' && st.q !== '' && num(st.q) <= 15);
    }
    return { win: w.win, soft: w.soft, applies: applies };
  }

  /**
   * ACS window for a topic: timeline band segments when the engine supplies them,
   * otherwise contiguous runs of talk-now (solid) and option (soft) statuses.
   * Returns { segs: [{from,to,soft}], note: null|'awareness'|'pygate' }.
   */
  function acsWindow(key, st, timeline) {
    var band = null;
    (timeline || []).forEach(function (b) { if (b.key === key) band = b; });
    if (band) {
      return {
        segs: (band.segments || [{ start: band.start, end: band.end }]).map(function (sg) {
          return { from: sg.start, to: Math.min(sg.end, 90), soft: !!sg.soft };
        }), note: null
      };
    }
    if (key === 'endometrial') return { segs: [], note: 'awareness' };
    if (key === 'lung') return { segs: [], note: 'pygate' };
    if (key === 'hpv') return { segs: [{ from: 20, to: 26, soft: false }], note: null };
    return { segs: [], note: null };
  }

  // ---------- FIPS 180-4 SHA-256 (pure JS, unkeyed) ----------
  var K256 = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  function utf8bytes(s) {
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        var d = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
        if (d >= 0xdc00 && d <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; }
        else c = 0xfffd;
      } else if (c >= 0xdc00 && c <= 0xdfff) c = 0xfffd;
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }
  function sha256hex(str) {
    function rr(v, a) { return (v >>> a) | (v << (32 - a)); }
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var bytes = utf8bytes(String(str));
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    // 64-bit big-endian length (messages here stay far below 2^32 bits)
    bytes.push(0, 0, 0, 0, (bitLen >>> 24) & 255, (bitLen >>> 16) & 255, (bitLen >>> 8) & 255, bitLen & 255);
    var W = new Array(64);
    for (var b = 0; b < bytes.length; b += 64) {
      for (var t = 0; t < 16; t++) {
        W[t] = (bytes[b + t * 4] << 24) | (bytes[b + t * 4 + 1] << 16) | (bytes[b + t * 4 + 2] << 8) | bytes[b + t * 4 + 3];
      }
      for (t = 16; t < 64; t++) {
        var s0 = rr(W[t - 15], 7) ^ rr(W[t - 15], 18) ^ (W[t - 15] >>> 3);
        var s1 = rr(W[t - 2], 17) ^ rr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
        W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
      }
      var a = H[0], bb = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = rr(e, 6) ^ rr(e, 11) ^ rr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K256[t] + W[t]) | 0;
        var S0 = rr(a, 2) ^ rr(a, 13) ^ rr(a, 22);
        var maj = (a & bb) ^ (a & c) ^ (bb & c);
        var t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + bb) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var hex = '';
    for (var i = 0; i < 8; i++) {
      var v = H[i] >>> 0;
      for (var s = 28; s >= 0; s -= 4) hex += '0123456789abcdef'[(v >>> s) & 15];
    }
    return hex;
  }

  // ---------- Canonical JSON (sorted keys, so the digest is stable) ----------
  // Iterative so a deeply nested value cannot overflow the call stack; cycles are rejected.
  function canonical(root) {
    function prim(v) {
      if (v === undefined || typeof v === 'function') return { drop: true };
      if (v === null || typeof v !== 'object') return { text: JSON.stringify(v) };
      return null;
    }
    var first = prim(root);
    if (first) return first.drop ? undefined : first.text;
    var active = [], stack = [{ v: root, keys: null, i: 0, parts: null, prefix: '' }], answer = '';
    function emit(text) {
      var parent = stack[stack.length - 1];
      if (!parent) { answer = text; return; }
      parent.parts.push(parent.prefix + text);
      parent.prefix = '';
    }
    while (stack.length) {
      var fr = stack[stack.length - 1];
      if (fr.keys === null) {
        if (active.indexOf(fr.v) >= 0) throw new Error('cyclic structure cannot be canonicalized');
        active.push(fr.v);
        fr.keys = Array.isArray(fr.v) ? true : Object.keys(fr.v).sort();
        fr.parts = [];
      }
      if (fr.keys === true) {
        if (fr.i < fr.v.length) {
          var av = fr.v[fr.i++], ap = prim(av);
          if (ap) { if (!ap.drop) emit(ap.text); else emit('null'); }
          else stack.push({ v: av, keys: null, i: 0, parts: null, prefix: '' });
          continue;
        }
        active.pop(); stack.pop(); emit('[' + fr.parts.join(',') + ']'); continue;
      }
      if (fr.i < fr.keys.length) {
        var key = fr.keys[fr.i++], ov = fr.v[key], op = prim(ov);
        if (op) { if (!op.drop) emit(JSON.stringify(key) + ':' + op.text); }
        else { fr.prefix = JSON.stringify(key) + ':'; stack.push({ v: ov, keys: null, i: 0, parts: null, prefix: '' }); }
        continue;
      }
      active.pop(); stack.pop(); emit('{' + fr.parts.join(',') + '}');
    }
    return answer;
  }

  // ---------- Guideline brief exporter ----------
  // ONE canonical digest-stamped payload per state key: the on-page fingerprint, the
  // JSON export, the CSV provenance header and the Markdown footer all reuse it, so
  // they always show the same digest. Nothing inside depends on a clock.
  var payloadCache = {};
  function payloadFor(state, l) {
    var st = normalize(state);
    l = lang(l);
    var key = stateKey(st) + '|' + l;
    if (hasOwn(payloadCache, key)) return payloadCache[key];
    var al = alignment(st, l);
    var ms = milestones(st, l);
    var payload = {
      tool: 'screentalk-guideline-comparison-lab',
      notice: 'Educational guideline snapshot. Not medical advice, not a diagnosis.',
      lang: l,
      state: { profile: st.p, age: st.a, packYears: st.py, quitYears: st.q, topic: st.t },
      counts: al.counts,
      rows: al.rows.map(function (r) {
        return { topic: r.key, title: r.title, acsStatus: r.status, uspstf: r.differs ? 'differs' : 'same', noCopay: r.noCopay };
      }),
      skipped: al.nonComparable.map(function (r) { return { topic: r.key, title: r.title, acsStatus: r.status }; }),
      milestones: ms.map(function (m) { return { topic: m.topic, age: m.age, field: m.field, from: m.from, to: m.to }; }),
      checked: { acs: R.CHECKED.acs, uspstf: R.CHECKED.uspstf, cost: R.CHECKED.cost }
    };
    payload.digest = sha256hex(canonical(payload));
    payloadCache[key] = payload;
    return payload;
  }
  function verify(payload) {
    if (!payload || typeof payload !== 'object' || typeof payload.digest !== 'string') return false;
    if (!/^[0-9a-f]{64}$/.test(payload.digest)) return false;
    var copy = Object.create(null);
    Object.keys(payload).forEach(function (k) { if (k !== 'digest') copy[k] = payload[k]; });
    return sha256hex(canonical(copy)) === payload.digest;
  }
  function toJSON(state, l) {
    return JSON.stringify(payloadFor(state, l), null, 2) + '\n';
  }
  /** CSV cell safety: neutralize spreadsheet formulas and quote text that needs it. */
  function csvCell(v) {
    var s = String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
    if (typeof v !== 'number' && /^[\s\p{Cf}\p{Cc}]*[=+\-@\t\r]/u.test(s.normalize('NFKC'))) s = "'" + s;
    if (/[",\r\n\t]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function toCSV(state, l) {
    var p = payloadFor(state, l);
    var st = p.state;
    var lines = [
      '# ScreenTalk guideline comparison lab',
      '# ' + p.notice,
      '# digest: ' + p.digest,
      '# state: p=' + st.profile + ' a=' + st.age + ' py=' + st.packYears + ' q=' + st.quitYears + ' t=' + st.topic + ' lang=' + p.lang,
      '',
      'topic,acs_status,uspstf,no_copay'
    ];
    p.rows.forEach(function (r) {
      lines.push([csvCell(r.title), csvCell(r.acsStatus), csvCell(r.uspstf), csvCell(r.noCopay ? 'yes' : 'no')].join(','));
    });
    return lines.join('\r\n') + '\r\n';
  }
  function mdCell(s) { return String(s == null ? '' : s).replace(/\|/g, '\\|'); }
  function toMarkdown(state, l) {
    var p = payloadFor(state, l);
    var st = p.state;
    var lines = [
      '# ScreenTalk guideline comparison lab',
      '',
      p.notice,
      '',
      'State: profile=' + st.profile + ', age=' + st.age + ', pack-years=' + st.packYears +
        ', quit-years=' + (st.quitYears === '' ? '(blank)' : st.quitYears) + ', topic=' + st.topic + ', lang=' + p.lang,
      '',
      '| Topic | ACS status | USPSTF | No copay |',
      '| --- | --- | --- | --- |'
    ];
    p.rows.forEach(function (r) {
      lines.push('| ' + mdCell(r.title) + ' | ' + mdCell(r.acsStatus) + ' | ' + mdCell(r.uspstf) + ' | ' + (r.noCopay ? 'yes' : 'no') + ' |');
    });
    lines.push('', 'Digest (educational snapshot): ' + p.digest, '');
    return lines.join('\n');
  }
  /** A copy of the current payload with one field changed, to show verify() catching it. */
  function tamperedCopy(payload) {
    var copy = JSON.parse(JSON.stringify(payload));
    if (copy.rows.length) copy.rows[0].uspstf = copy.rows[0].uspstf === 'same' ? 'differs' : 'same';
    else copy.counts.same += 1;
    return copy;
  }

  // ---------- Deterministic in-page self-tests ----------
  var BANNED_EN = /(you have cancer|diagnos(e|is) you|your risk is|risk score|% chance|you need a|you are at risk)/i;
  var BANNED_ES = /(tienes cáncer|tiene cáncer\b|te diagnostica|tu riesgo es|puntaje de riesgo|% de probabilidad|necesitas una|estás en riesgo)/i;
  function allLabText(l) {
    var out = [];
    var S = I.STRINGS[lang(l)];
    Object.keys(S).forEach(function (k) {
      if (k.indexOf('lab') === 0 || k === 'navLab') out.push(typeof S[k] === 'string' ? S[k] : JSON.stringify(S[k]));
    });
    PROFILES.forEach(function (pr) {
      var al = alignment({ p: pr.id, a: 50, py: 20, q: 10, t: 'all' }, l);
      al.rows.forEach(function (r) { out.push(r.title, r.summary, r.statusLabel, r.uspstfText, r.costText); });
      al.nonComparable.forEach(function (r) { out.push(r.title, r.summary); });
    });
    return out;
  }
  function selfTests() {
    var out = [];
    function t(name, fn) {
      try { out.push({ name: name, ok: fn() !== false }); }
      catch (e) { out.push({ name: name, ok: false, detail: String(e && e.message || e) }); }
    }
    function eq(a, b, msg) { if (a !== b) throw new Error((msg || 'mismatch') + ': ' + JSON.stringify(a) + ' != ' + JSON.stringify(b)); }
    t('sha256 KAT: empty string', function () {
      eq(sha256hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    });
    t('sha256 KAT: "abc"', function () {
      eq(sha256hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    });
    t('sha256 KAT: quick brown fox', function () {
      eq(sha256hex('The quick brown fox jumps over the lazy dog'), 'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592');
    });
    t('sha256 KAT: two-block message', function () {
      eq(sha256hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
        '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
    });
    t('EN/ES parity: same topics and statuses at every age 0-120 for all 5 profiles', function () {
      PROFILES.forEach(function (pr) {
        for (var a = 0; a <= 120; a++) {
          var st = { a: a, py: 20, q: 10 };
          var en = R.evaluate(personFor(pr.id, st), 'en').topics;
          var es = R.evaluate(personFor(pr.id, st), 'es').topics;
          eq(en.map(function (x) { return x.key + ':' + x.status; }).join(','),
             es.map(function (x) { return x.key + ':' + x.status; }).join(','), pr.id + ' @' + a);
        }
      });
    });
    t('colorectal boundaries 44/45/75/76/85/86', function () {
      var st = function (a) { return R.evaluate(personFor('female', { a: a, py: 0, q: '' }), 'en').topics.filter(function (x) { return x.key === 'colorectal'; })[0].status; };
      eq(st(44), 'upcoming'); eq(st(45), 'talk-now'); eq(st(75), 'talk-now');
      eq(st(76), 'option'); eq(st(85), 'option'); eq(st(86), 'past');
    });
    t('breast boundaries 39/40/45/55', function () {
      var st = function (a) { return R.evaluate(personFor('female', { a: a, py: 0, q: '' }), 'en').topics.filter(function (x) { return x.key === 'breast'; })[0].status; };
      eq(st(39), 'upcoming'); eq(st(40), 'option'); eq(st(45), 'talk-now'); eq(st(55), 'talk-now');
    });
    t('lung pack-years 19.9 vs 20', function () {
      var st = function (py) { return R.evaluate(personFor('former-smoker', { a: 60, py: py, q: 10 }), 'en').topics.filter(function (x) { return x.key === 'lung'; })[0].status; };
      eq(st(19.9), 'info'); eq(st(20), 'talk-now');
    });
    t('quit-years 15 vs 16 flips USPSTF and the no-copay flag', function () {
      var row = function (q) {
        return alignment({ p: 'former-smoker', a: 60, py: 30, q: q, t: 'all' }, 'en').rows.filter(function (r) { return r.key === 'lung'; })[0];
      };
      eq(row(15).differs, false); eq(row(15).noCopay, true);
      eq(row(16).differs, true); eq(row(16).noCopay, false);
    });
    t('no diagnostic or risk-score language in lab strings or outputs (EN and ES)', function () {
      allLabText('en').forEach(function (s) { if (BANNED_EN.test(s)) throw new Error('EN banned text: ' + s.slice(0, 80)); });
      allLabText('es').forEach(function (s) { if (BANNED_ES.test(s)) throw new Error('ES banned text: ' + s.slice(0, 80)); });
    });
    t('CSV formula escaping', function () {
      eq(csvCell('=CMD()'), '\'=CMD()');
      eq(csvCell('+1'), '\'+1'); eq(csvCell('-3'), '\'-3'); eq(csvCell('@x'), '\'@x');
      eq(csvCell('a,b'), '"a,b"');
    });
    t('digest parity: page fingerprint = JSON = CSV header = Markdown footer', function () {
      var st = { p: 'former-smoker', a: 62, py: 30, q: 16, t: 'lung' };
      var p = payloadFor(st, 'en');
      eq(JSON.parse(toJSON(st, 'en')).digest, p.digest);
      var csvDigest = /# digest: ([0-9a-f]{64})/.exec(toCSV(st, 'en'))[1];
      eq(csvDigest, p.digest);
      var mdDigest = /Digest \(educational snapshot\): ([0-9a-f]{64})/.exec(toMarkdown(st, 'en'))[1];
      eq(mdDigest, p.digest);
    });
    t('tamper detection: verify() accepts the stamped payload and rejects a changed one', function () {
      var p = payloadFor({ p: 'female', a: 46, py: 0, q: '', t: 'all' }, 'en');
      eq(verify(p), true);
      eq(verify(tamperedCopy(p)), false);
    });
    t('#st= round-trip on canonical states', function () {
      PROFILES.forEach(function (pr) {
        var st = { p: pr.id, a: 62, py: 30, q: 16, t: 'lung' };
        var back = decodeState(encodeState(st));
        var n = normalize(st);
        eq(JSON.stringify(back), JSON.stringify(n), pr.id);
      });
    });
    t('#st= hostile hashes fail closed', function () {
      ['#st=p=__proto__&a=46&py=0&q=&t=all', '#st=p=female&a=46&py=0&q=&t=all&x=1',
        '#st=p=female&a=abc&py=0&q=&t=all', '#st=p=female&a=46&py=0&q=99&t=all',
        '#st=p=female&a=46&py=0&q=&t=all&constructor=x', '#foo', '', '#st=', '#st=p=female'].forEach(function (h) {
          eq(decodeState(h), null, h);
        });
    });
    t('sweep finds the documented transition ages', function () {
      var sw = sweep({ p: 'female', a: 30, py: 0, q: '', t: 'all' }, 'en');
      var at = function (k) { return sw.topics[k].transitions.map(function (x) { return x.age; }).join(','); };
      eq(at('breast'), '40,45,55,75'); eq(at('colorectal'), '45,76'); eq(at('cervical'), '21,25,30,66');
    });
    return out;
  }

  // ---------- Browser mount ----------
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'class') n.className = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function L() { return I.getLang ? I.getLang() : 'en'; }
  function T(key) { return I.t(L(), key); }
  function FT(key, vars) { return I.fmt(I.t(L(), key), vars); }

  function mount(sectionId, rootId) {
    if (typeof document === 'undefined' || !R || !I) return false;
    var section = document.getElementById(sectionId || 'lab');
    var host = document.getElementById(rootId || 'lab-root');
    if (!section || !host) return false;
    var state = null;
    try { state = decodeState(root.location ? root.location.hash : ''); } catch (e) { state = null; }
    state = normalize(state || { p: 'female', a: 46, py: 0, q: '', t: 'all' });
    var els = {};

    function smokerActive() { return profileById(state.p).person.smoking === 'former'; }
    function announce(msg) {
      var live = document.getElementById('status-live');
      if (live) live.textContent = msg;
    }
    function writeHash() {
      try { root.history.replaceState(null, '', buildShareUrl(root.location.href, state)); } catch (e) { /* file:// or sandboxed */ }
      if (els.link) els.link.value = buildShareUrl(root.location.href, state);
    }

    // ----- control shell (rebuilt on language change) -----
    function buildShell() {
      host.innerHTML = '';
      var card = el('div', { class: 'card lab-card' });

      var profWrap = el('div', { class: 'lab-row' }, [el('span', { class: 'lab-label', id: 'lab-prof-label', text: T('labProfile') })]);
      var chips = el('div', { class: 'chips', role: 'group', 'aria-labelledby': 'lab-prof-label' });
      PROFILES.forEach(function (pr, i) {
        var b = el('button', { type: 'button', class: 'chip lab-prof' + (state.p === pr.id ? ' active' : ''), 'data-prof': pr.id, 'aria-pressed': state.p === pr.id ? 'true' : 'false', text: T(pr.labelKey) });
        b.addEventListener('click', function () {
          state.p = pr.id;
          chips.querySelectorAll('.lab-prof').forEach(function (x, j) {
            x.classList.toggle('active', j === i);
            x.setAttribute('aria-pressed', j === i ? 'true' : 'false');
          });
          refresh();
        });
        chips.appendChild(b);
      });
      profWrap.appendChild(chips);
      card.appendChild(profWrap);

      // sliders
      var grid = el('div', { class: 'lab-controls' });
      function slider(id, label, min, max, step, val, disabled) {
        var lab = el('label', { class: 'lab-slider', for: id }, [
          el('span', null, [label + ' ', el('b', { id: id + '-v', text: String(val) })])
        ]);
        var inp = el('input', { type: 'range', id: id, min: String(min), max: String(max), step: String(step), value: String(val) });
        if (disabled) inp.disabled = true;
        inp.setAttribute('aria-label', label);
        inp.addEventListener('input', function () {
          var v = num(inp.value);
          if (id === 'lab-age') state.a = Math.round(v);
          else if (id === 'lab-py') state.py = Math.round(v * 10) / 10;
          else if (id === 'lab-quit') state.q = Math.round(v * 10) / 10;
          document.getElementById(id + '-v').textContent = inp.value;
          refresh();
        });
        var wrap = el('div', { class: 'lab-slider-wrap' }, [lab, inp]);
        grid.appendChild(wrap);
        return inp;
      }
      els.age = slider('lab-age', T('labAge'), AGE_MIN, AGE_MAX, 1, state.a, false);
      els.py = slider('lab-py', T('labPy'), 0, PY_MAX, 0.5, state.py, !smokerActive());
      els.quit = slider('lab-quit', T('labQuit'), 0, Q_MAX, 1, state.q === '' ? 0 : state.q, !smokerActive() || state.q === '');

      var qWrap = el('div', { class: 'lab-quit-wrap' });
      var qb = el('input', { type: 'checkbox', id: 'lab-qblank' });
      qb.checked = state.q === '';
      qb.disabled = !smokerActive();
      qb.addEventListener('change', function () {
        state.q = qb.checked ? '' : num(els.quit.value);
        els.quit.disabled = qb.checked || !smokerActive();
        refresh();
      });
      qWrap.appendChild(el('label', { class: 'check', for: 'lab-qblank' }, [qb, el('span', { text: T('labQuitBlank') })]));
      qWrap.appendChild(el('p', { class: 'hint', text: T('labSmokeOff') }));
      grid.appendChild(qWrap);

      var tSel = el('select', { id: 'lab-topic-sel', 'aria-label': T('labTopic') });
      tSel.appendChild(el('option', { value: 'all', text: T('labAll') }));
      TOPICS.forEach(function (k) {
        var title = (R.TEXT[L()].title || {})[k] || k;
        tSel.appendChild(el('option', { value: k, text: title }));
      });
      tSel.value = state.t;
      tSel.addEventListener('change', function () { state.t = tSel.value; refresh(); });
      grid.appendChild(el('div', { class: 'lab-slider-wrap' }, [
        el('label', { class: 'lab-slider', for: 'lab-topic-sel' }, [el('span', { text: T('labTopic') })]), tSel]));
      card.appendChild(grid);

      els.out = el('div', { class: 'lab-out', id: 'lab-out' });
      card.appendChild(els.out);
      host.appendChild(card);
    }

    // ----- results -----
    function rangeText(a, b) { return FT('labWindow', { a: a, b: b }); }
    function spanText(spans) {
      if (!spans.length) return T('labNever');
      return spans.map(function (s) { return rangeText(s[0], s[1]); }).join(', ');
    }
    function milestoneText(m) {
      var title = (R.TEXT[L()].title || {})[m.topic] || m.topic;
      if (m.starts) return FT('labMileStart', { topic: title, age: m.age });
      return FT(m.field === 'status' ? 'labMileAcs' : 'labMileUs', { topic: title, age: m.age });
    }

    function renderTable(al) {
      var wrap = el('div', { class: 'lab-table-wrap' });
      var table = el('table', { class: 'lab-table' });
      var headTr = el('tr', null, [
        el('th', { scope: 'col', text: T('labThTopic') }),
        el('th', { scope: 'col', text: T('labThAcs') }),
        el('th', { scope: 'col', text: T('labThUs') }),
        el('th', { scope: 'col', text: T('labThCost') })
      ]);
      table.appendChild(el('thead', null, [headTr]));
      var tb = el('tbody');
      al.rows.forEach(function (r) {
        var tr = el('tr', { class: state.t === r.key ? 'lab-focus' : '' });
        tr.appendChild(el('td', null, [el('strong', { text: r.title }), el('span', { class: 'lab-topic-src', text: ' ' + r.summary })]));
        tr.appendChild(el('td', null, [el('span', { class: 'badge ' + r.status, text: r.statusLabel })]));
        tr.appendChild(el('td', null, [
          el('span', { class: 'us-chip ' + (r.differs ? 'diff' : 'same'), text: T(r.differs ? 'usDiff' : 'usSame') }), ' ',
          el('a', { href: r.uspstfSource, target: '_blank', rel: 'noopener noreferrer', hreflang: 'en', text: T('usLink') })
        ]));
        tr.appendChild(el('td', { text: r.noCopay ? T('labThCost') : '-' }));
        tb.appendChild(tr);
      });
      table.appendChild(tb);
      wrap.appendChild(table);
      if (al.nonComparable.length) {
        wrap.appendChild(el('p', { class: 'hint lab-nonus', text: T('labNoUs') + ' ' + al.nonComparable.map(function (r) { return r.title; }).join(', ') }));
      }
      return wrap;
    }

    var NS = 'http://www.w3.org/2000/svg';
    function svgEl(tag, attrs, text, parent) {
      var n = document.createElementNS(NS, tag);
      Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
      if (text != null) n.textContent = text;
      parent.appendChild(n);
      return n;
    }

    function renderChart(al, sw) {
      var st = state;
      var rows = sw.order;
      var W = 960, left = 132, right = 16, top = 30, rowH = 62, foot = 8;
      var H = top + rows.length * rowH + foot;
      var x = function (a) { return left + (W - left - right) * (a - AGE_MIN) / (AGE_MAX - AGE_MIN); };
      var holder = el('div', { class: 'lab-chart' });
      var svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', T('labChartAria'));
      svg.setAttribute('focusable', 'false');

      for (var a = AGE_MIN; a <= AGE_MAX; a += 5) {
        svgEl('line', { x1: x(a), x2: x(a), y1: top - 8, y2: H - 4, stroke: '#ece7de', 'stroke-width': 1 }, null, svg);
        svgEl('text', { x: x(a), y: 18, 'text-anchor': 'middle', 'font-size': 12, fill: '#4b5565' }, String(a), svg);
      }
      svgEl('text', { x: 8, y: 18, 'font-size': 12, fill: '#4b5565' }, T('labChartAgeAxis'), svg);

      rows.forEach(function (k, ri) {
        var y = top + ri * rowH;
        var title = (R.TEXT[L()].title || {})[k] || k;
        svgEl('text', { x: 8, y: y + 22, 'font-size': 13, 'font-weight': 700, fill: '#1d2433' },
          title.length > 16 ? title.slice(0, 15) + '\u2026' : title, svg);
        svgEl('text', { x: left - 64, y: y + 12, 'font-size': 12, fill: '#4b5565' }, T('labChartAcs'), svg);
        svgEl('text', { x: left - 64, y: y + 30, 'font-size': 12, fill: '#4b5565' }, T('labChartUs'), svg);
        svgEl('line', { x1: left, x2: W - right, y1: y + 10, y2: y + 10, stroke: '#e8e2d8', 'stroke-width': 12 }, null, svg);
        svgEl('line', { x1: left, x2: W - right, y1: y + 28, y2: y + 28, stroke: '#e8e2d8', 'stroke-width': 12 }, null, svg);

        // ACS lane
        var aw = acsWindow(k, st, al.timeline);
        if (aw.note) {
          var noteKey = aw.note === 'awareness' ? 'labAwareness' : 'labPyGate';
          svgEl('text', { x: left + 4, y: y + 14, 'font-size': 12, fill: '#6b7280' }, T(noteKey), svg);
        } else {
          aw.segs.forEach(function (sg) {
            var sx = x(Math.max(sg.from, AGE_MIN)), ex = x(Math.min(sg.to, AGE_MAX));
            if (ex <= sx) return;
            svgEl('rect', {
              x: sx, y: y + 4, width: Math.max(3, ex - sx), height: 12, rx: 5,
              fill: '#0f766e', 'fill-opacity': sg.soft ? 0.35 : 1, stroke: '#0f766e', 'stroke-width': sg.soft ? 1.2 : 0
            }, null, svg);
          });
        }

        // USPSTF lane
        var uw = uspstfWindow(k, st);
        if (!uw) {
          svgEl('text', { x: left + 4, y: y + 32, 'font-size': 12, fill: '#6b7280' }, T('labNoUsLane'), svg);
        } else {
          var paint = function (rng, soft) {
            var sx = x(Math.max(rng[0], AGE_MIN)), ex = x(Math.min(rng[1], AGE_MAX));
            if (ex <= sx) return;
            if (uw.applies) {
              svgEl('rect', {
                x: sx, y: y + 22, width: Math.max(3, ex - sx), height: 12, rx: 5,
                fill: '#475569', 'fill-opacity': soft ? 0.35 : 0.85, stroke: '#475569', 'stroke-width': soft ? 1.2 : 0
              }, null, svg);
            } else {
              svgEl('rect', {
                x: sx, y: y + 22, width: Math.max(3, ex - sx), height: 12, rx: 5,
                fill: 'none', stroke: '#92400e', 'stroke-width': 1.4, 'stroke-dasharray': '4 3'
              }, null, svg);
            }
          };
          uw.win.forEach(function (r) { paint(r, false); });
          uw.soft.forEach(function (r) { paint(r, true); });
          if (!uw.applies) svgEl('text', { x: W - right - 4, y: y + 32, 'font-size': 12, fill: '#92400e', 'text-anchor': 'end' }, T('labChartStop'), svg);
        }

        // divergence strip
        var m = sw.topics[k];
        m.divergences.forEach(function (sp) {
          var sx = x(Math.max(sp[0], AGE_MIN)), ex = x(Math.min(sp[1], AGE_MAX));
          if (ex <= sx) return;
          svgEl('rect', { x: sx, y: y + 42, width: Math.max(3, ex - sx), height: 8, rx: 3, fill: '#f59e0b', 'fill-opacity': 0.55 }, null, svg);
          svgEl('polygon', { points: sx + ',' + (y + 46) + ' ' + (sx + 6) + ',' + (y + 42) + ' ' + (sx + 6) + ',' + (y + 50), fill: '#b45309' }, null, svg);
        });

        // milestone nodes (keyboard focusable)
        m.transitions.forEach(function (tr) {
          var cx = x(tr.age), cy = y + 46;
          var c = svgEl('circle', {
            cx: cx, cy: cy, r: 12, fill: '#ffffff',
            stroke: tr.field === 'status' ? '#0f766e' : '#b45309', 'stroke-width': 2.4,
            tabindex: '0', role: 'img', 'aria-label': milestoneText({ topic: k, age: tr.age, field: tr.field, from: tr.from, to: tr.to, starts: tr.field === 'status' && tr.from === 'upcoming' })
          }, null, svg);
          svgEl('title', {}, milestoneText({ topic: k, age: tr.age, field: tr.field, from: tr.from, to: tr.to, starts: tr.field === 'status' && tr.from === 'upcoming' }), c);
        });
      });

      // current-age marker
      var ax = x(st.a);
      svgEl('line', { x1: ax, x2: ax, y1: top - 8, y2: H - 4, stroke: '#1d2433', 'stroke-width': 2, 'stroke-dasharray': '4 3' }, null, svg);
      svgEl('polygon', { points: (ax - 7) + ',' + (top - 8) + ' ' + (ax + 7) + ',' + (top - 8) + ' ' + ax + ',' + top, fill: '#f59e0b', stroke: '#1d2433', 'stroke-width': 1.5 }, null, svg);

      holder.appendChild(svg);

      // screen-reader summary
      var sr = el('ul', { class: 'sr-only', 'aria-label': T('labSrTitle') });
      rows.forEach(function (k) {
        var title = (R.TEXT[L()].title || {})[k] || k;
        var aw2 = acsWindow(k, st, al.timeline);
        var acsTxt = aw2.note ? T(aw2.note === 'awareness' ? 'labAwareness' : 'labPyGate')
          : aw2.segs.map(function (sg) { return rangeText(Math.max(sg.from, AGE_MIN), Math.min(sg.to, AGE_MAX)) + (sg.soft ? T('labSoftTag') : ''); }).join(', ');
        var uw2 = uspstfWindow(k, st);
        var usTxt = !uw2 ? T('labNoUsLane')
          : (uw2.win.concat(uw2.soft).map(function (r) { return rangeText(r[0], r[1]); }).join(', ') + (uw2.applies ? '' : ' (' + T('labChartStop') + ')'));
        var m2 = sw.topics[k];
        var nxt = m2.transitions.filter(function (tr) { return tr.age > st.a; })[0];
        sr.appendChild(el('li', { text: title + ': ' + T('labChartAcs') + ' ' + acsTxt + '; ' + T('labChartUs') + ' ' + usTxt + '; ' +
          FT('labDiffAt', { ranges: spanText(m2.divergences) }) + (nxt ? ' ' + milestoneText({ topic: k, age: nxt.age, field: nxt.field, from: nxt.from, to: nxt.to, starts: nxt.field === 'status' && nxt.from === 'upcoming' }) : '') }));
      });
      holder.appendChild(sr);

      var legend = el('div', { class: 'legend lab-legend' });
      legend.appendChild(el('span', null, [el('i', { class: 'lab-sw-acs' }), T('labChartAcs')]));
      legend.appendChild(el('span', null, [el('i', { class: 'lab-sw-us' }), T('labChartUs')]));
      legend.appendChild(el('span', null, [el('i', { class: 'lab-sw-div' }), T('usDiff')]));
      legend.appendChild(el('span', null, [el('i', { class: 'lab-sw-ms' }), T('labLegMs')]));
      legend.appendChild(el('span', null, [el('i', { class: 'lab-sw-stop' }), T('labChartStop')]));
      holder.appendChild(legend);
      return holder;
    }

    function download(name, text, type) {
      var url = URL.createObjectURL(new Blob([text], { type: type }));
      var a = el('a', { href: url, download: name });
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }
    function copyText(text, ok, fail) {
      function fallback() {
        var ta = el('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.className = 'offscreen';
        document.body.appendChild(ta); ta.select();
        var okd = false;
        try { okd = document.execCommand('copy'); } catch (e) { okd = false; }
        document.body.removeChild(ta);
        if (okd) ok(); else fail();
      }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, fallback);
      else fallback();
    }

    function renderOut() {
      var l = L();
      var al = alignment(state, l);
      var sw = sweep(state, l);
      var out = els.out;
      out.innerHTML = '';

      out.appendChild(el('p', { class: 'lab-count', text: FT('labCount', { same: al.counts.same, diff: al.counts.differs, cost: al.counts.noCopay }) }));
      out.appendChild(renderTable(al));

      // milestones
      var ms = milestones(state, l);
      var mline = ms.length ? milestoneText(ms[0]) : T('labNone');
      out.appendChild(el('p', { class: 'lab-next' }, [el('strong', { text: T('labNext') + ': ' }), mline]));

      out.appendChild(renderChart(al, sw));

      // export bar
      var p = payloadFor(state, l);
      var bar = el('div', { class: 'lab-bar' });
      bar.appendChild(el('p', { class: 'lab-digest' }, [
        el('span', { text: T('labDigest') + ': ' }), el('code', { id: 'lab-digest-code', text: p.digest })
      ]));
      var btnRow = el('div', { class: 'form-actions lab-actions' });
      function addBtn(label, cls, fn, id) {
        var b = el('button', { type: 'button', class: 'btn ' + cls, text: label });
        if (id) b.id = id;
        b.addEventListener('click', fn);
        btnRow.appendChild(b);
        return b;
      }
      addBtn(T('labExpJson'), 'ghost small', function () { download('screentalk-guideline-snapshot.json', toJSON(state, L()), 'application/json'); });
      addBtn(T('labExpCsv'), 'ghost small', function () { download('screentalk-guideline-snapshot.csv', toCSV(state, L()), 'text/csv'); });
      addBtn(T('labExpMd'), 'ghost small', function () { download('screentalk-guideline-snapshot.md', toMarkdown(state, L()), 'text/markdown'); });
      addBtn(T('labShare'), 'ghost small', function () {
        copyText(buildShareUrl(root.location.href, state), function () { setStatus(T('labCopied')); announce(T('labCopied')); }, function () { setStatus(T('labCopyFail')); });
      }, 'lab-share');
      addBtn(T('labVerify'), 'ghost small', function () {
        var okd = verify(payloadFor(state, L()));
        setStatus(T(okd ? 'labVerified' : 'labTampered'));
        announce(T(okd ? 'labVerified' : 'labTampered'));
      }, 'lab-verify');
      addBtn(T('labTamper'), 'ghost small', function () {
        var bad = tamperedCopy(payloadFor(state, L()));
        var okd = verify(bad);
        setStatus(T(okd ? 'labVerified' : 'labTampered'));
        announce(T(okd ? 'labVerified' : 'labTampered'));
      }, 'lab-tamper');
      bar.appendChild(btnRow);
      els.status = el('p', { class: 'hint lab-status', id: 'lab-status', 'aria-live': 'polite' });
      bar.appendChild(els.status);
      bar.appendChild(el('label', { class: 'lab-link-label', for: 'lab-link' }, [el('span', { text: T('labShareLabel') })]));
      els.link = el('input', { type: 'text', id: 'lab-link', readonly: '', value: buildShareUrl(root.location.href, state) });
      bar.appendChild(els.link);

      // self-test runner
      var tr = el('div', { class: 'lab-tests' });
      var tb = el('button', { type: 'button', class: 'btn ghost small', id: 'lab-test-run', text: T('labTestRun') });
      var res = el('div', { class: 'lab-test-out', id: 'lab-test-out' });
      tb.addEventListener('click', function () {
        var results = selfTests();
        var okN = results.filter(function (r) { return r.ok; }).length;
        res.innerHTML = '';
        res.appendChild(el('p', { class: 'lab-test-line', id: 'lab-test-line', text: FT('labTestLine', { ok: okN, n: results.length }) }));
        var ul = el('ol', { class: 'lab-test-list' });
        results.forEach(function (r) {
          ul.appendChild(el('li', { class: r.ok ? 'lab-ok' : 'lab-fail', text: (r.ok ? 'PASS' : 'FAIL') + ' ' + r.name + (r.detail ? ' (' + r.detail + ')' : '') }));
        });
        res.appendChild(ul);
        announce(FT('labTestLine', { ok: okN, n: results.length }));
      });
      tr.appendChild(el('h3', { class: 'lab-h3', text: T('labTests') }));
      tr.appendChild(tb);
      tr.appendChild(res);
      bar.appendChild(tr);
      out.appendChild(bar);
      writeHash();
    }

    function setStatus(msg) { if (els.status) els.status.textContent = msg; }
    function refresh() {
      // keep slider enablement and the quit-blank checkbox in step with the profile
      var on = smokerActive();
      els.py.disabled = !on;
      els.quit.disabled = !on || state.q === '';
      var qb = document.getElementById('lab-qblank');
      if (qb) { qb.disabled = !on; if (!on) qb.checked = false; else qb.checked = state.q === ''; }
      if (!on) { state.py = 0; if (state.q !== '') state.q = ''; }
      document.getElementById('lab-age-v').textContent = String(state.a);
      document.getElementById('lab-py-v').textContent = String(state.py);
      document.getElementById('lab-quit-v').textContent = state.q === '' ? '' : String(state.q);
      renderOut();
    }

    buildShell();
    renderOut();
    section.classList.remove('hidden');
    I.onChange(function () {
      var keep = state;
      buildShell();
      state = keep;
      // restore control values after rebuild
      els.age.value = state.a; els.py.value = state.py;
      if (state.q !== '') els.quit.value = state.q;
      refresh();
    });
    return true;
  }

  var api = {
    PROFILES: PROFILES, TOPICS: TOPICS, AGE_MIN: AGE_MIN, AGE_MAX: AGE_MAX, PY_MAX: PY_MAX, Q_MAX: Q_MAX,
    USPSTF_WIN: USPSTF_WIN,
    personFor: personFor, normalize: normalize, encodeState: encodeState, decodeState: decodeState,
    buildShareUrl: buildShareUrl, stateKey: stateKey,
    alignment: alignment, sweep: sweep, milestones: milestones, uspstfWindow: uspstfWindow, acsWindow: acsWindow,
    sha256: sha256hex, canonical: canonical, payloadFor: payloadFor, verify: verify, tamperedCopy: tamperedCopy,
    toJSON: toJSON, toCSV: toCSV, toMarkdown: toMarkdown, csvCell: csvCell, selfTests: selfTests,
    allLabText: allLabText, BANNED_EN: BANNED_EN, BANNED_ES: BANNED_ES,
    mount: mount
  };
  if (isNode) module.exports = api;
  else root.ScreenTalkLab = api;
})(typeof window !== 'undefined' ? window : this);
