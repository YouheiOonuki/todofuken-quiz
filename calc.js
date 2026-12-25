// ===========================
// こども都道府県クイズ — 出題ロジック（画面から切り離した純粋関数）
// ブラウザでは window.Calc、Node（テスト）では module.exports で使う
// ===========================
(function (root) {
  'use strict';

  var RUBY_RE = /\{([^|{}]+)\|([^{}]+)\}/g;

  /**
   * {漢字|よみ} の書き方を、表示の段階に合わせて変換する
   * level: 'kana'（ひらがなだけ）| 'ruby'（漢字にふりがな。HTML）| 'kanji'（漢字だけ）
   * ruby のときは HTML を返すので、ほかの文字はエスケープする
   */
  function ruby(text, level) {
    var s = String(text == null ? '' : text);
    if (level === 'ruby') {
      var out = '', last = 0, m;
      RUBY_RE.lastIndex = 0;
      while ((m = RUBY_RE.exec(s))) {
        out += esc(s.slice(last, m.index)) + '<ruby>' + esc(m[1]) + '<rt>' + esc(m[2]) + '</rt></ruby>';
        last = RUBY_RE.lastIndex;
      }
      return out + esc(s.slice(last));
    }
    return s.replace(RUBY_RE, function (_, kanji, kana) { return level === 'kana' ? kana : kanji; });
  }
  function esc(s) {
    return s.replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
  }

  /** 決まった順の乱数（テストで結果を固定できるように）。seed が同じなら同じ並び */
  function rng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(list, rand) {
    var a = list.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rand() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  var MODES = ['touch', 'name', 'shape', 'capital', 'fact'];

  /** そのモードで出題できる都道府県（地方で絞る。県庁所在地のモードでは東京都を除く） */
  function candidates(prefs, mode, regions) {
    return prefs.filter(function (p) {
      if (regions && regions.length && regions.indexOf(p.region) < 0) return false;
      if (mode === 'capital' && !p.cap) return false;
      return true;
    });
  }

  /**
   * 1 回分（count 問）の問題を作る
   * opts = { mode, regions: ['kanto', ...]（空なら全国）, count: 10, seed, choices: 4 }
   * 問題: { mode, code（正解の都道府県）, fact（名物・名所のとき）, choices（4 択のとき。正解を含む並び）}
   * 選択肢のまぎらわしさ: 正解と同じ地方から先に選ぶ（地方で絞っていないとき）。足りなければ全国から
   * 名物・名所では、その名物でも知られる別の県（data.js の also）を選択肢に入れない
   */
  function makeRound(prefs, opts) {
    var rand = rng(opts.seed || Date.now());
    var pool = candidates(prefs, opts.mode, opts.regions);
    var count = Math.min(opts.count || 10, pool.length);
    var nChoices = opts.choices || 4;
    var picked = shuffle(pool, rand).slice(0, count);
    return picked.map(function (p) {
      var q = { mode: opts.mode, code: p.code };
      var also = [];
      if (opts.mode === 'fact') {
        var i = Math.floor(rand() * p.facts.length);
        q.fact = p.facts[i];
        also = p.also[i];
      }
      if (opts.mode !== 'touch') {
        var others = candidates(prefs, opts.mode, null).filter(function (x) { return x.code !== p.code && also.indexOf(x.code) < 0; });
        var same = shuffle(others.filter(function (x) { return x.region === p.region; }), rand);
        var rest = shuffle(others.filter(function (x) { return x.region !== p.region; }), rand);
        var wrong = same.slice(0, Math.min(nChoices - 1, 2)).concat(rest).slice(0, nChoices - 1);
        if (wrong.length < nChoices - 1) wrong = wrong.concat(same.slice(2)).slice(0, nChoices - 1);
        q.choices = shuffle([p.code].concat(wrong.map(function (x) { return x.code; })), rand);
      }
      return q;
    });
  }

  function isCorrect(q, answerCode) { return +answerCode === q.code; }

  /** 県ごとの記録（正解した回数）を更新した新しいオブジェクトを返す */
  function record(stats, code, correct) {
    var s = Object.assign({}, stats || {});
    var r = Object.assign({ ok: 0, ng: 0 }, s[code] || {});
    if (correct) r.ok += 1; else r.ng += 1;
    s[code] = r;
    return s;
  }

  /** 「おぼえた県」: 正解が threshold 回以上 */
  function learned(stats, threshold) {
    var t = threshold || 3;
    return Object.keys(stats || {}).filter(function (k) { return stats[k].ok >= t; }).map(Number).sort(function (a, b) { return a - b; });
  }

  /** 「おぼえた ちず」の段: 正解 0 回・1 回・2 回・threshold 回以上を 0〜3 に（3 が「おぼえた」と同じ） */
  function step(r, threshold) {
    var t = threshold || 3;
    var ok = r && r.ok > 0 ? Math.floor(r.ok) : 0;
    return ok >= t ? 3 : Math.min(ok, 2);
  }

  /** ファイルから読み込んだ記録を今の形にそろえる（県コード 1〜47 と、0 以上の整数の回数だけ残す） */
  function normalizeStats(stats) {
    var out = {};
    if (!stats || typeof stats !== 'object' || Array.isArray(stats)) return out;
    Object.keys(stats).forEach(function (k) {
      var code = Number(k), r = stats[k];
      if (!Number.isInteger(code) || code < 1 || code > 47 || String(code) !== k || !r || typeof r !== 'object') return;
      var ok = Math.floor(Number(r.ok)), ng = Math.floor(Number(r.ng));
      out[code] = { ok: ok > 0 ? ok : 0, ng: ng > 0 ? ng : 0 };
    });
    return out;
  }

  // --- 地図をキーボードで選ぶ（「さがして タッチ」。県の形は大きくせず、矢印キーで県を移る） ---
  /** 県の形（map.svg の path の d。M と Z と点だけ）から、いちばん大きい島の箱のまん中を出す。
   *  県全体の箱のまん中だと、飛び地・離島のある 9 県で形の外に落ちる（鹿児島は奄美、沖縄は差し込みの枠いっぱい） */
  function shapeCenter(d) {
    var best = null, bestArea = -1;
    String(d).split('Z').forEach(function (s) {
      var pts = s.replace('M', '').trim().split(/\s+/).filter(Boolean).map(function (p) { return p.split(',').map(Number); });
      if (pts.length < 3) return;
      var a = 0;
      for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
      a = Math.abs(a / 2);
      if (a > bestArea) { bestArea = a; best = pts; }
    });
    if (!best) return null;
    var xs = best.map(function (p) { return p[0]; }), ys = best.map(function (p) { return p[1]; });
    return [(Math.min.apply(null, xs) + Math.max.apply(null, xs)) / 2, (Math.min.apply(null, ys) + Math.max.apply(null, ys)) / 2];
  }

  var DIRS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
  /** from の県から dir の向き（その向きの ±45° の中）で、中心がいちばん近い県。無ければ null（動かない）。
   *  centers は { code: [x, y] }、codes は選べる県（地方で絞っているときはその地方の県） */
  function nextPref(centers, codes, from, dir) {
    var v = DIRS[dir], c0 = centers[from];
    if (!v || !c0) return null;
    var best = null, bestD = Infinity;
    codes.forEach(function (code) {
      if (code === from || !centers[code]) return;
      var dx = centers[code][0] - c0[0], dy = centers[code][1] - c0[1];
      var along = dx * v[0] + dy * v[1], side = Math.abs(dx * v[1] - dy * v[0]);
      if (along <= 0 || along < side) return;
      var dist = Math.hypot(dx, dy);
      if (dist < bestD) { bestD = dist; best = code; }
    });
    return best;
  }

  // --- バックアップファイル（README「ツールを追加するとき」20。決定 D31） ---
  // 形式: { tool, version, exportedAt, data }。data はブラウザに保存しているものと同じ形
  var BACKUP_VERSION = 1;

  /** 書き出すファイル名: <ツール名>-backup-YYYYMMDD.json（日付は端末の時計） */
  function backupFileName(tool, date) {
    var d = date || new Date();
    return tool + '-backup-' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '.json';
  }

  /** 書き出す中身 */
  function buildBackup(tool, data, date) {
    return { tool: tool, version: BACKUP_VERSION, exportedAt: (date || new Date()).toISOString(), data: data };
  }

  /**
   * 読み込んだファイルの文字列を確かめる。中身の正規化は画面側の既存の関数で行う
   * @returns {{ok: true, data: object} | {ok: false, error: string}} error は画面にそのまま出す文
   */
  function parseBackup(text, tool, requiredKeys) {
    var o;
    try { o = JSON.parse(text); } catch (e) { o = null; }
    if (!o || typeof o !== 'object' || Array.isArray(o) || typeof o.tool !== 'string') {
      return { ok: false, error: 'ファイルを読み取れませんでした。このツールの「ファイルに書き出す」で作った .json ファイルを選んでください。' };
    }
    if (o.tool !== tool) {
      return { ok: false, error: 'ほかのツール（' + o.tool.slice(0, 40) + '）のファイルです。このツールで書き出したファイルを選んでください。' };
    }
    if (o.version !== BACKUP_VERSION) {
      return { ok: false, error: typeof o.version === 'number' && o.version > BACKUP_VERSION
        ? '新しいバージョンのツールで書き出したファイルのため読み込めません。ページを再読み込みしてから、もう一度お試しください。'
        : 'ファイルの形式が正しくないため読み込めません。このツールの「おうちのかたへ：ファイルに かきだす」で保存したファイルを選んでください。' };
    }
    var data = o.data;
    var missing = !data || typeof data !== 'object' || Array.isArray(data) ||
      (requiredKeys || []).some(function (k) { return data[k] === undefined || data[k] === null; });
    if (missing) return { ok: false, error: 'ファイルの中身が足りないため読み込めません。このツールの「おうちのかたへ：ファイルに かきだす」で保存したファイルを選んでください。' };
    return { ok: true, data: data };
  }

  var Calc = { ruby: ruby, rng: rng, shuffle: shuffle, MODES: MODES, candidates: candidates, makeRound: makeRound, isCorrect: isCorrect, record: record, learned: learned, step: step, normalizeStats: normalizeStats, shapeCenter: shapeCenter, nextPref: nextPref, backupFileName: backupFileName, buildBackup: buildBackup, parseBackup: parseBackup };
  if (typeof module !== 'undefined' && module.exports) module.exports = Calc;
  else root.Calc = Calc;
})(this);
