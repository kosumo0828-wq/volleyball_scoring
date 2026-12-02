const KEY = "volley-data";
let data = JSON.parse(localStorage.getItem(KEY) || '{"matches":[]}');

// 名簿と表示設定の初期化（古いデータには無いので補う）
if (!data.roster) {
  data.roster = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, num: String(i + 1), name: "" }));
}
if (!data.pref) data.pref = "name";      // "name" = 名前を大きく / "num" = 背番号を大きく

let cur = null;                  // 今開いている試合（配列内のオブジェクトへの参照）
let selPlayer = null;            // 選択中の選手のid
let selPt = null;                // 入力中のコース座標 { x, y }
let keep = false;                // 記録後も選手の選択を残すか
let statSet = 0;                 // 集計の対象セット（0 = 全体）
let mapPlayer = "all";           // コース図で絞り込む選手（idの文字列）
let redoStack = [];              // 取り消した記録（やり直し用）

const ACTIONS = { attack: "アタック", serve: "サーブ", receive: "レシーブ" };
const RESULTS = { kill: "決定", cont: "継続", miss: "ミス" };
// プレーごとの結果の呼び方（保存するのは kill / cont / miss のまま）
const LABEL = {
  attack:  { kill: "決定",   cont: "継続", miss: "ミス" },
  serve:   { kill: "エース", cont: "継続", miss: "ミス" },
  receive: { kill: "成功",   cont: "継続", miss: "ミス" }
};
const COLOR = { kill: "#2b8a3e", cont: "#1971c2", miss: "#c92a2a" };
const POS_ORDER = [4, 3, 2, 5, 6, 1];   // ローテ図の並び（上段＝前衛、下段＝後衛）
const DEFAULT_FMT = { sets: 3, pts: 25, finalPts: 15 };

const $ = id => document.getElementById(id);

function esc(s) {                // 名前などをHTMLに入れるときのエスケープ
  return String(s).replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function label(action, r) { return (LABEL[action] || RESULTS)[r]; }

function save() {
  localStorage.setItem(KEY, JSON.stringify(data));
}

/* ===================== 小さなメッセージ ===================== */
let toastTimer = null;
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 1400);
}

/* ===================== 名簿（名前と背番号） ===================== */
// idは、最初の12人は 1〜12（昔の記録と同じ）、追加した選手は "p..." の文字列
function rosterEntry(id) {
  return data.roster.find(e => String(e.id) === String(id));
}

// 画面に出す名前。設定に応じて、名前か背番号を優先する
function pname(id) {
  const e = rosterEntry(id);
  if (!e) return "#" + id;
  const u = e.num ? "#" + e.num : "";
  return data.pref === "num" ? (u || e.name || "?") : (e.name || u || "?");
}

// 名前と背番号の両方（集計表用）
function pfull(id) {
  const e = rosterEntry(id);
  if (!e) return "#" + id;
  if (e.name) return e.name + (e.num ? "（" + e.num + "）" : "");
  return e.num ? "#" + e.num : "?";
}

function rIdx(id) {              // 名簿の中での並び順
  const i = data.roster.findIndex(e => String(e.id) === String(id));
  return i < 0 ? 999 : i;
}
function sortIds(ids) {
  return ids.slice().sort((a, b) => rIdx(a) - rIdx(b));
}
function parseId(v) {            // <select>の文字列から、元のidに戻す
  const e = rosterEntry(v);
  return e ? e.id : 0;
}

function openRoster() {
  $("pref").value = data.pref;
  renderRoster();
  $("roster-dlg").showModal();
}
$("roster-btn").onclick = openRoster;
$("roster-btn2").onclick = openRoster;

function renderRoster() {
  const box = $("roster-list");
  box.innerHTML = "";
  data.roster.forEach(en => {
    const row = document.createElement("div");
    row.className = "rrow";

    const num = document.createElement("input");
    num.placeholder = "背番号";
    num.inputMode = "numeric";
    num.value = en.num || "";
    num.oninput = () => { en.num = num.value.trim(); save(); };

    const nm = document.createElement("input");
    nm.placeholder = "名前";
    nm.value = en.name || "";
    nm.oninput = () => { en.name = nm.value.trim(); save(); };

    const del = document.createElement("button");
    del.className = "sm";
    del.textContent = "✕";
    del.onclick = () => {
      const used = data.matches.some(m => m.events.some(e => String(e.player) === String(en.id)));
      const msg = used
        ? "この選手の記録が残っています。名簿から消しても記録は残りますが、表示が「#番号」になります。削除しますか？"
        : "この選手を名簿から削除しますか？";
      if (!confirm(msg)) return;
      data.roster = data.roster.filter(x => x !== en);
      if (selPlayer !== null && String(selPlayer) === String(en.id)) selPlayer = null;
      save();
      renderRoster();
    };

    row.append(num, nm, del);
    box.appendChild(row);
  });
}

$("roster-add").onclick = () => {
  data.roster.push({ id: "p" + Date.now(), num: "", name: "" });
  save();
  renderRoster();
  const last = $("roster-list").lastChild;
  if (last) last.querySelector("input").focus();
};

$("pref").onchange = () => {
  data.pref = $("pref").value;
  save();
  if (cur) refresh();
};

$("roster-close").onclick = () => {
  // 背番号の順に並べる（番号がない選手は最後）
  data.roster.sort((a, b) => {
    const x = parseInt(a.num, 10), y = parseInt(b.num, 10);
    if (isNaN(x) && isNaN(y)) return 0;
    if (isNaN(x)) return 1;
    if (isNaN(y)) return -1;
    return x - y;
  });
  save();
  $("roster-dlg").close();
  if (cur) refresh();
};

/* ===================== 画面の切り替え ===================== */
function showList() {
  cur = null;
  $("list-view").hidden = false;
  $("match-view").hidden = true;
  renderList();
}

function showTab(t) {
  $("tab-rec").hidden = (t !== "rec");
  $("tab-stat").hidden = (t !== "stat");
  $("tab-toggle").textContent = (t === "rec") ? "集計" : "記録に戻る";
  if (t === "stat") showStats();
}
$("tab-toggle").onclick = () => showTab($("tab-rec").hidden ? "rec" : "stat");

function setTitle() {
  $("title").textContent = "vs " + cur.opponent + "（" + cur.date + "）";
}

function openMatch(id) {
  cur = data.matches.find(m => m.id === id);
  if (!cur.set) cur.set = 1;
  selPlayer = null;
  selPt = null;
  statSet = 0;
  mapPlayer = "all";
  redoStack = [];
  setTitle();
  $("list-view").hidden = true;
  $("match-view").hidden = false;
  showTab("rec");
  refresh();
}

function refresh() {
  showScore();
  showRot();
  showCourtIn();
  showLog();
  renderPlayers();
  if (!$("tab-stat").hidden) showStats();
}

// 記録を変えたあとの共通処理（保存 → 再描画 → セット終了の判定）
function afterChange(check) {
  save();
  refresh();
  if (check !== false) checkSetEnd();
}

/* ===================== セットとスコア ===================== */
function fmt(m) { return Object.assign({}, DEFAULT_FMT, m.format || {}); }

function eventsOf(m, s) { return m.events.filter(e => (e.set || 1) === s); }
function eventsOfSet(s) { return eventsOf(cur, s); }

// 自チームの得点 = レシーブ以外の「決定」、相手の得点 = 「ミス」
function pointWinner(e) {
  if (e.result === "kill" && e.action !== "receive") return "us";
  if (e.result === "miss") return "them";
  return null;                   // 得点にならない記録（継続・レシーブ成功・ローテ調整）
}

function calcScore(events) {
  let us = 0, them = 0;
  events.forEach(e => {
    const w = pointWinner(e);
    if (w === "us") us++;
    else if (w === "them") them++;
  });
  return [us, them];
}

// そのセットの目標点（最終セットだけ別の点数）
function setTarget(m, s) {
  const f = fmt(m);
  return s >= f.sets ? f.finalPts : f.pts;
}

// セットの勝者。目標点に届いて2点差がついたら決まる
function setWinnerOf(m, s) {
  const [u, t] = calcScore(eventsOf(m, s));
  const g = setTarget(m, s);
  if (u >= g && u - t >= 2) return "us";
  if (t >= g && t - u >= 2) return "them";
  return null;
}

// 取ったセット数 [自チーム, 相手]
function setCount(m) {
  let us = 0, them = 0;
  [...new Set(m.events.map(e => e.set || 1))].forEach(s => {
    const w = setWinnerOf(m, s);
    if (w === "us") us++;
    else if (w === "them") them++;
  });
  return [us, them];
}

function matchWinner(m) {
  const need = Math.floor(fmt(m).sets / 2) + 1;      // 3セット制なら2、5セット制なら3
  const [u, t] = setCount(m);
  return u >= need ? "us" : t >= need ? "them" : null;
}

function showScore() {
  const [u, t] = calcScore(eventsOfSet(cur.set));
  const sc = setCount(cur);
  $("set-label").textContent = "第" + cur.set + "セット";
  $("set-count").textContent = "セット " + sc[0] + "-" + sc[1] + " ・ " + setTarget(cur, cur.set) + "点";
  $("score").textContent = u + " - " + t;
  $("score").className = "score " + (setWinnerOf(cur, cur.set) || "");
}

// セットを移動する。まだ記録のない次のセットは、前のセットの開始配置を引き継ぐ
function goSet(n) {
  if (n < 1) return;
  if (n > 1 && eventsOf(cur, n).length === 0) {
    if (!cur.setInit) cur.setInit = {};
    if (!cur.setInit[n]) {
      const p = getInit(n - 1);
      cur.setInit[n] = { rot: p.rot, serve: p.serve === "us" ? "them" : "us" };   // サーブは交代
      if (p.lineup) cur.setInit[n].lineup = p.lineup.slice();
    }
  }
  cur.set = n;
  redoStack = [];
  selPt = null;
  save();
  refresh();
  toast("第" + n + "セット");
}

$("set-minus").onclick = () => { if (cur.set > 1) goSet(cur.set - 1); };

$("set-plus").onclick = () => {
  const next = cur.set + 1;
  if (next > fmt(cur).sets) { toast("最終セットです（試合設定で変更できます）"); return; }
  const nextHas = eventsOf(cur, next).length > 0;
  if (!setWinnerOf(cur, cur.set) && !nextHas &&
      !confirm("第" + cur.set + "セットはまだ終了していません。次のセットに進みますか？")) return;
  goSet(next);
};

// セットが終わったら、ダイアログで知らせる（同じセットで何度も出さない）
function checkSetEnd() {
  const w = setWinnerOf(cur, cur.set);
  if (!w) { cur.asked = 0; return; }       // 取り消しなどで終了前に戻ったら、判定をリセット
  if (cur.asked === cur.set) return;
  cur.asked = cur.set;
  save();

  const [u, t] = calcScore(eventsOfSet(cur.set));
  const sc = setCount(cur);
  const mw = matchWinner(cur);
  $("end-title").textContent = mw
    ? "試合終了　" + (mw === "us" ? "勝ち" : "負け")
    : "第" + cur.set + "セット終了　" + (w === "us" ? "取った" : "取られた");
  $("end-score").textContent = u + " - " + t;
  $("end-score").className = "score big " + w;
  $("end-msg").textContent = "セットカウント " + sc[0] + "-" + sc[1];
  $("end-next").textContent = mw ? "試合を終了（一覧へ）" : "第" + (cur.set + 1) + "セットへ";
  $("end-next").onclick = () => {
    $("end-dlg").close();
    if (mw) showList(); else goSet(cur.set + 1);
  };
  $("end-dlg").showModal();
}
$("end-stay").onclick = () => $("end-dlg").close();

/* ----- 試合設定 ----- */
$("cfg-btn").onclick = () => {
  const f = fmt(cur);
  $("m-opp").value = cur.opponent;
  $("m-date").value = cur.date;
  $("m-sets").value = f.sets;
  $("m-pts").value = f.pts;
  $("m-final").value = f.finalPts;
  $("match-dlg").showModal();
};
function saveMatchCfg() {
  cur.opponent = $("m-opp").value.trim() || "相手チーム";
  cur.date = $("m-date").value;
  cur.format = { sets: Number($("m-sets").value), pts: Number($("m-pts").value),
                 finalPts: Number($("m-final").value) };
  save();
  setTitle();
  refresh();
}
["m-opp", "m-date", "m-sets", "m-pts", "m-final"].forEach(id => { $(id).onchange = saveMatchCfg; });
$("m-opp").oninput = saveMatchCfg;
$("m-close").onclick = () => $("match-dlg").close();

/* ===================== 一覧画面 ===================== */
// 試合のセットごとのスコアを「25-20 / 18-25　勝ち 2-0」の形で返す
function matchSummary(m) {
  const sets = [...new Set(m.events.map(e => e.set || 1))].sort((a, b) => a - b);
  let txt = sets.map(s => calcScore(eventsOf(m, s)).join("-")).join(" / ");
  const w = matchWinner(m);
  if (w) {
    const sc = setCount(m);
    txt += "　" + (w === "us" ? "勝ち" : "負け") + " " + sc[0] + "-" + sc[1];
  }
  return txt;
}

function renderList() {
  const box = $("match-list");
  box.innerHTML = "";
  if (data.matches.length === 0) {
    box.textContent = "まだ試合がありません";
    return;
  }
  data.matches.forEach(m => {
    const row = document.createElement("div");
    row.className = "card match-item";

    const info = document.createElement("div");
    info.className = "info";
    // 入力文字列はtextContentで入れる（HTMLとして解釈させない）
    const name = document.createElement("b");
    name.textContent = "vs " + m.opponent;
    const sub = document.createElement("small");
    sub.textContent = m.date + " ・ " + (matchSummary(m) || "記録なし");
    info.append(name, document.createElement("br"), sub);
    info.onclick = () => openMatch(m.id);

    const del = document.createElement("button");
    del.textContent = "削除";
    del.onclick = () => {
      if (!confirm(m.opponent + " 戦を削除しますか？")) return;
      data.matches = data.matches.filter(x => x.id !== m.id);
      save();
      renderList();
    };

    row.append(info, del);
    box.appendChild(row);
  });
}

$("date").value = new Date().toISOString().slice(0, 10);

$("start").onclick = () => {
  const m = {
    id: Date.now(),
    opponent: $("opponent").value.trim() || "相手チーム",
    date: $("date").value,
    set: 1,
    format: Object.assign({}, DEFAULT_FMT),
    events: []
  };
  data.matches.unshift(m);
  save();
  $("opponent").value = "";
  openMatch(m.id);
};

$("back").onclick = showList;

/* ===================== 記録：選手 → プレー×結果 ===================== */
// 選手ボタン。コートにいる6人に枠、サーバーに「S」を付ける
function renderPlayers() {
  const box = $("players");
  box.innerHTML = "";
  if (data.roster.length === 0) {
    box.innerHTML = '<div class="empty">名簿が空です。「名簿」から選手を追加してください。</div>';
    return;
  }
  const oc = cur ? onCourt(cur.set) : null;
  const st = cur ? replay(cur.set) : null;
  const nameFirst = data.pref === "name";

  data.roster.forEach(en => {
    const b = document.createElement("button");
    const main = nameFirst ? (en.name || en.num) : (en.num || en.name);
    const sub = nameFirst ? (en.name ? en.num : "") : (en.num ? en.name : "");

    const m = document.createElement("span");
    m.className = "pm";
    m.textContent = main || "?";
    b.appendChild(m);
    if (sub) {
      const s = document.createElement("span");
      s.className = "ps";
      s.textContent = nameFirst ? "#" + sub : sub;
      b.appendChild(s);
    }

    if (en.id === selPlayer) b.classList.add("sel");
    if (oc) {
      for (let pos = 1; pos <= 6; pos++) {
        if (oc[pos] === en.id) {
          b.classList.add("on");
          if (pos === 1 && st.serve === "us") b.classList.add("srv");
        }
      }
    }
    b.onclick = () => { selPlayer = en.id; renderPlayers(); };
    box.appendChild(b);
  });
  $("tab-rec").classList.toggle("noplayer", selPlayer === null);
}

// 「プレー × 結果」の表（3行 × 3列）を最初に1回だけ作る
(function buildMatrix() {
  const box = $("matrix");
  Object.keys(ACTIONS).forEach(a => {
    const l = document.createElement("div");
    l.className = "rowlabel";
    l.textContent = ACTIONS[a];
    box.appendChild(l);
    Object.keys(RESULTS).forEach(r => {
      const b = document.createElement("button");
      b.textContent = label(a, r);
      b.className = "res-" + r;
      b.onclick = () => record(a, r);
      box.appendChild(b);
    });
  });
})();

$("keep-btn").onclick = () => {
  keep = !keep;
  $("keep-btn").textContent = "連続 " + (keep ? "ON" : "OFF");
  $("keep-btn").classList.toggle("sel", keep);
};

function record(action, r) {
  if (selPlayer === null) { toast("先に選手を選んでください"); return; }
  const rotBefore = replay(cur.set).rot;
  cur.events.push({ player: selPlayer, action: action, result: r,
                    pt: action === "attack" ? selPt : null,
                    set: cur.set, time: Date.now() });
  redoStack = [];
  const rotAfter = replay(cur.set).rot;
  toast(pname(selPlayer) + " " + ACTIONS[action] + " " + label(action, r) +
        (rotAfter !== rotBefore ? "　🔄ローテ" + rotAfter : ""));
  if (!keep) selPlayer = null;
  if (action === "attack") selPt = null;     // アタックを記録したらコース位置をクリア
  afterChange();
}

function addTeam(result) {
  const rotBefore = replay(cur.set).rot;
  cur.events.push({ player: null, action: "team", result: result,
                    set: cur.set, time: Date.now() });
  redoStack = [];
  const rotAfter = replay(cur.set).rot;
  toast((result === "kill" ? "チーム 得点" : "チーム 失点") +
        (rotAfter !== rotBefore ? "　🔄ローテ" + rotAfter : ""));
  afterChange();
}
$("team-win").onclick = () => addTeam("kill");
$("team-lose").onclick = () => addTeam("miss");

/* ===================== 取り消し・やり直し・履歴 ===================== */
function lastIndexInSet() {
  for (let i = cur.events.length - 1; i >= 0; i--) {
    if ((cur.events[i].set || 1) === cur.set) return i;
  }
  return -1;
}

$("undo").onclick = () => {
  const i = lastIndexInSet();
  if (i < 0) { toast("取り消す記録がありません"); return; }
  const e = cur.events.splice(i, 1)[0];      // 今のセットの最後の記録だけを取り出す
  redoStack.push(e);
  toast("取り消し：" + logPlain(e));
  afterChange();
};

$("redo").onclick = () => {
  if (redoStack.length === 0) { toast("やり直す記録がありません"); return; }
  const e = redoStack.pop();
  cur.events.push(e);
  toast("やり直し：" + logPlain(e));
  afterChange();
};

$("hist-btn").onclick = () => { renderHist(); $("hist-dlg").showModal(); };
$("hist-close").onclick = () => $("hist-dlg").close();

function renderHist() {
  const evs = eventsOfSet(cur.set);
  $("hist-title").textContent = "第" + cur.set + "セットの記録（" + evs.length + "件）";
  const box = $("hist-list");
  box.innerHTML = "";
  if (evs.length === 0) { box.textContent = "記録がありません"; return; }
  evs.slice().reverse().forEach((e, i) => {
    const row = document.createElement("div");
    row.className = "hrow";
    const t = document.createElement("span");
    t.innerHTML = (evs.length - i) + ". " + logText(e);
    const del = document.createElement("button");
    del.textContent = "✕";
    del.onclick = () => {
      cur.events.splice(cur.events.indexOf(e), 1);   // 途中の1件だけを削除
      redoStack = [];
      afterChange(false);
      renderHist();
    };
    row.append(t, del);
    box.appendChild(row);
  });
}

/* ===================== 直近の記録 ===================== */
function logText(e) {            // HTML用（色つき）
  if (e.action === "rot") return "ローテ " + (e.delta > 0 ? "＋1" : "−1");
  if (e.action === "team") {
    return "チーム <span class='" + (e.result === "kill" ? "k" : "e") + "'>" +
           (e.result === "kill" ? "得点" : "失点") + "</span>";
  }
  const cls = e.result === "kill" ? "k" : e.result === "cont" ? "c" : "e";
  return esc(pname(e.player)) + " " + ACTIONS[e.action] +
         " <span class='" + cls + "'>" + label(e.action, e.result) + "</span>";
}

function logPlain(e) {           // メッセージ用（文字だけ）
  if (e.action === "rot") return "ローテ " + (e.delta > 0 ? "＋1" : "−1");
  if (e.action === "team") return "チーム " + (e.result === "kill" ? "得点" : "失点");
  return pname(e.player) + " " + ACTIONS[e.action] + " " + label(e.action, e.result);
}

function showLog() {
  const last = eventsOfSet(cur.set).slice(-2).reverse();
  $("log").innerHTML = last.length
    ? last.map(e => "<div>" + logText(e) + "</div>").join("")
    : "<div class='none'>まだ記録がありません</div>";
}

/* ===================== ローテーション ===================== */
function getInit(s) {
  return (cur.setInit && cur.setInit[s]) || { rot: 1, serve: "us" };
}
function ensureInit(s) {
  if (!cur.setInit) cur.setInit = {};
  if (!cur.setInit[s]) cur.setInit[s] = { rot: 1, serve: "us" };
  return cur.setInit[s];
}

// セットの初期状態から記録を順に再生して、今の状態と「各得点が入ったときの状態」を作る
function replay(setNo) {
  const init = getInit(setNo);
  let rot = init.rot, serve = init.serve;
  const pts = [];
  eventsOfSet(setNo).forEach(e => {
    if (e.action === "rot") {                    // 手動でローテを動かした記録
      rot = ((rot - 1 + e.delta + 6) % 6) + 1;   // 1〜6の範囲で巻き戻る
      return;
    }
    const w = pointWinner(e);
    if (w === null) return;
    pts.push({ rot: rot, serve: serve, winner: w });
    if (w === "us" && serve === "them") rot = (rot % 6) + 1;   // サーブ権を取ったら回る
    serve = w;
  });
  return { rot: rot, serve: serve, pts: pts };
}

// 今、各ポジションにいる選手のidを返す。配置が未設定なら null。
// 開始時の配置(lineup)を、ローテが進んだ分だけずらして求める。
function onCourt(setNo) {
  const init = getInit(setNo);
  if (!init.lineup) return null;
  const shift = (replay(setNo).rot - init.rot + 6) % 6;
  const res = {};
  for (let pos = 1; pos <= 6; pos++) {
    res[pos] = init.lineup[(pos - 1 + shift) % 6];   // 0 は未設定
  }
  return res;
}

function renderRotDialog() {
  const st = replay(cur.set);
  const init = getInit(cur.set);
  const oc = onCourt(cur.set);

  $("rot-steps").innerHTML = [1, 2, 3, 4, 5, 6]
    .map(r => `<span class="${r === st.rot ? "on" : ""}">${r}</span>`).join("");

  $("rot-court").innerHTML = '<div class="net">ネット</div>' +
    POS_ORDER.map(pos => {
      const p = oc ? oc[pos] : 0;
      const cls = (pos === 1 && st.serve === "us") ? "srv" : "";
      return `<div class="${cls}"><small>${pos}</small><b>${p ? esc(pname(p)) : "-"}</b></div>`;
    }).join("");

  $("rot-status").textContent = st.serve === "us" ? "自チームのサーブ" : "相手のサーブ";
  $("rot-status").className = "rstatus " + st.serve;

  $("rot-init").value = init.rot;
  $("serve-init").value = init.serve;

  // 開始時の配置の入力欄（6つ）
  const box = $("lineup");
  box.innerHTML = "";
  POS_ORDER.forEach(pos => {
    const lb = document.createElement("label");
    lb.textContent = "ポジション" + pos;
    const sel = document.createElement("select");
    sel.innerHTML = '<option value="0">-</option>' +
      data.roster.map(e => `<option value="${esc(String(e.id))}">${esc(pname(e.id))}</option>`).join("");
    sel.value = String((init.lineup && init.lineup[pos - 1]) || 0);
    sel.onchange = () => {
      const i = ensureInit(cur.set);
      if (!i.lineup) i.lineup = [0, 0, 0, 0, 0, 0];
      i.lineup[pos - 1] = parseId(sel.value);
      save();
      refresh();
    };
    lb.appendChild(sel);
    box.appendChild(lb);
  });
}

function showRot() {
  const st = replay(cur.set);
  const chip = $("rot-now");
  chip.textContent = "R" + st.rot + "　" + (st.serve === "us" ? "● 自サーブ" : "○ 相手サーブ");
  chip.className = "chip " + st.serve;       // us なら緑、them なら赤
  renderRotDialog();
}

$("rot-now").onclick = () => $("rot-dlg").showModal();
$("rot-close").onclick = () => $("rot-dlg").close();

$("rot-init").onchange = () => {
  ensureInit(cur.set).rot = Number($("rot-init").value);
  save(); refresh();
};
$("serve-init").onchange = () => {
  ensureInit(cur.set).serve = $("serve-init").value;
  save(); refresh();
};

// 記録漏れなどでずれたときの手動調整。記録として残すので、取り消しも効く
function adjustRot(delta) {
  cur.events.push({ player: null, action: "rot", delta: delta,
                    set: cur.set, time: Date.now() });
  redoStack = [];
  afterChange(false);
}
$("rot-back").onclick = () => adjustRot(-1);
$("rot-fwd").onclick = () => adjustRot(1);

function showRotStats() {
  const sets = statSet === 0
    ? [...new Set(cur.events.map(e => e.set || 1))]
    : [statSet];
  const t = Array.from({ length: 7 }, () => ({ sv: 0, svW: 0, rc: 0, rcW: 0 }));
  sets.forEach(s => {
    replay(s).pts.forEach(p => {
      const r = t[p.rot];
      if (p.serve === "us") { r.sv++; if (p.winner === "us") r.svW++; }
      else                  { r.rc++; if (p.winner === "us") r.rcW++; }
    });
  });
  let html = "<tr><th>ローテ</th><th>サーブ時</th><th>ブレーク率</th>" +
             "<th>レシーブ時</th><th>サイドアウト率</th><th>得失点差</th></tr>";
  for (let r = 1; r <= 6; r++) {
    const x = t[r];
    const diff = (x.svW + x.rcW) - ((x.sv - x.svW) + (x.rc - x.rcW));
    html += `<tr><td>${r}</td><td>${x.svW}/${x.sv}</td><td>${pct(x.svW, x.sv)}</td>` +
            `<td>${x.rcW}/${x.rc}</td><td>${pct(x.rcW, x.rc)}</td>` +
            `<td>${diff > 0 ? "+" : ""}${diff}</td></tr>`;
  }
  $("rot-stats").innerHTML = html;
}

/* ===================== アタックコース ===================== */
// コート図の下地（ネットと3mライン）。viewBoxは180x180（1m = 20）
function courtBase(hint) {
  return '<rect x="0" y="0" width="180" height="180" style="fill:var(--court)" ' +
           'stroke="currentColor" stroke-width="2"/>' +
         '<line x1="0" y1="60" x2="180" y2="60" stroke="currentColor" stroke-width="1.5"/>' +
         '<line x1="0" y1="0" x2="180" y2="0" stroke="currentColor" stroke-width="6"/>' +
         '<text x="90" y="20" font-size="10" text-anchor="middle" fill="currentColor">ネット</text>' +
         (hint ? '<text x="90" y="168" font-size="11" text-anchor="middle" fill="currentColor" ' +
                 'opacity="0.7">アタックの打点（任意）</text>' : "");
}

function dot(pt, color, r) {
  return `<circle cx="${pt.x * 180}" cy="${pt.y * 180}" r="${r}" fill="${color}" ` +
         `fill-opacity="0.85" stroke="#fff" stroke-width="1.5"/>`;
}

function showCourtIn() {
  $("court-in").innerHTML = courtBase(true) + (selPt ? dot(selPt, "#e8590c", 9) : "");
}

// タップ位置を、SVGの座標（0〜180）を経由して 0〜1 の割合にする。
// 図が正方形でなくても、位置がずれない。
$("court-in").onclick = ev => {
  const svg = ev.currentTarget;
  const p = svg.createSVGPoint();
  p.x = ev.clientX;
  p.y = ev.clientY;
  const q = p.matrixTransform(svg.getScreenCTM().inverse());
  if (q.x < 0 || q.x > 180 || q.y < 0 || q.y > 180) return;   // コートの外は無視
  selPt = { x: q.x / 180, y: q.y / 180 };
  showCourtIn();
};
$("court-clear").onclick = () => { selPt = null; showCourtIn(); };

// 集計用のコース図
function showCourtMap() {
  const evs = currentStatEvents().filter(e => e.action === "attack" && e.pt);
  const players = sortIds([...new Set(evs.map(e => e.player))]);

  const sel = $("map-player");
  sel.innerHTML = '<option value="all">全員</option>' +
    players.map(p => `<option value="${esc(String(p))}">${esc(pfull(p))}</option>`).join("");
  if (mapPlayer !== "all" && !players.some(p => String(p) === mapPlayer)) mapPlayer = "all";
  sel.value = mapPlayer;

  let svg = courtBase(false);
  evs.filter(e => mapPlayer === "all" || String(e.player) === mapPlayer)
     .forEach(e => { svg += dot(e.pt, COLOR[e.result], 6); });
  $("court-map").innerHTML = svg;
}
$("map-player").onchange = () => { mapPlayer = $("map-player").value; showCourtMap(); };

/* ===================== 集計 ===================== */
function calcStats(evs) {
  const stat = {};
  evs.filter(e => e.action === "attack").forEach(e => {
    if (!stat[e.player]) stat[e.player] = { n: 0, kill: 0, miss: 0 };
    stat[e.player].n++;
    if (e.result === "kill") stat[e.player].kill++;
    if (e.result === "miss") stat[e.player].miss++;
  });
  return stat;
}

function pct(a, b) {
  return b === 0 ? "-" : (a / b * 100).toFixed(1) + "%";
}

function currentStatEvents() {
  return statSet === 0 ? cur.events : eventsOfSet(statSet);
}

function renderSetTabs() {
  const box = $("set-tabs");
  box.innerHTML = "";
  // sortの既定は文字列順なので、数値用の比較関数を渡す
  const sets = [...new Set(cur.events.map(e => e.set || 1))].sort((a, b) => a - b);
  [0, ...sets].forEach(s => {
    const b = document.createElement("button");
    b.textContent = s === 0
      ? "全体"
      : "第" + s + "セット\n" + calcScore(eventsOfSet(s)).join("-");
    if (s === statSet) b.classList.add("sel");
    b.onclick = () => { statSet = s; showStats(); };
    box.appendChild(b);
  });
}

function showStats() {
  renderSetTabs();
  const stat = calcStats(currentStatEvents());
  const tot = { n: 0, kill: 0, miss: 0 };
  let html = "<tr><th>選手</th><th>打数</th><th>決定</th><th>ミス</th><th>決定率</th><th>効果率</th></tr>";
  sortIds(Object.keys(stat)).forEach(p => {
    const s = stat[p];
    tot.n += s.n; tot.kill += s.kill; tot.miss += s.miss;
    html += `<tr><td>${esc(pfull(p))}</td><td>${s.n}</td><td>${s.kill}</td><td>${s.miss}</td>` +
            `<td>${pct(s.kill, s.n)}</td><td>${pct(s.kill - s.miss, s.n)}</td></tr>`;
  });
  if (tot.n > 0) {               // チーム合計の行
    html += `<tr class="tot"><td>チーム</td><td>${tot.n}</td><td>${tot.kill}</td><td>${tot.miss}</td>` +
            `<td>${pct(tot.kill, tot.n)}</td><td>${pct(tot.kill - tot.miss, tot.n)}</td></tr>`;
  }
  $("stats").innerHTML = html;
  showCourtMap();
  showRotStats();
}

/* ===================== CSV出力 ===================== */
function download(filename, text, type) {
  const blob = new Blob(["\ufeff" + text], { type: type });   // 先頭のBOMでExcelの文字化けを防ぐ
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function cell(v) {               // カンマや改行を含む値は "" で囲む
  const s = String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(rows) {
  return rows.map(r => r.map(cell).join(",")).join("\n");
}

$("csv-summary").onclick = () => {
  const stat = calcStats(currentStatEvents());
  const rows = [["背番号", "名前", "打数", "決定", "ミス", "決定率", "効果率"]];
  sortIds(Object.keys(stat)).forEach(p => {
    const s = stat[p];
    const en = rosterEntry(p) || {};
    rows.push([en.num || "", en.name || "", s.n, s.kill, s.miss,
               pct(s.kill, s.n), pct(s.kill - s.miss, s.n)]);
  });
  download(`${cur.date}_${cur.opponent}_集計.csv`, toCsv(rows), "text/csv");
};

$("csv-events").onclick = () => {
  const rows = [["日付", "相手", "セット", "背番号", "名前", "プレー", "結果", "コースX", "コースY"]];
  cur.events.filter(e => e.action !== "rot").forEach(e => {
    const isTeam = e.action === "team";
    const en = (!isTeam && rosterEntry(e.player)) || {};
    rows.push([cur.date, cur.opponent, e.set || 1, en.num || "", en.name || "",
               isTeam ? "チーム" : ACTIONS[e.action],
               isTeam ? (e.result === "kill" ? "得点" : "失点") : label(e.action, e.result),
               e.pt ? e.pt.x.toFixed(3) : "", e.pt ? e.pt.y.toFixed(3) : ""]);
  });
  download(`${cur.date}_${cur.opponent}_全記録.csv`, toCsv(rows), "text/csv");
};

/* ===================== バックアップと復元 ===================== */
$("backup").onclick = () => {
  const day = new Date().toISOString().slice(0, 10);
  download(`volley-backup-${day}.json`, JSON.stringify(data), "application/json");
};

$("restore-file").onchange = e => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const incoming = JSON.parse(reader.result);
      if (!Array.isArray(incoming.matches)) throw new Error("形式が違います");
      const ids = new Set(data.matches.map(m => m.id));
      let added = 0;
      incoming.matches.forEach(m => {
        if (!ids.has(m.id)) { data.matches.push(m); added++; }   // 既にある試合は触らない
      });
      data.matches.sort((a, b) => b.id - a.id);

      // 名簿：ない選手は追加し、名前や背番号が空なら埋める
      if (Array.isArray(incoming.roster)) {
        incoming.roster.forEach(en => {
          const ex = rosterEntry(en.id);
          if (!ex) data.roster.push(en);
          else {
            if (!ex.name && en.name) ex.name = en.name;
            if (!ex.num && en.num) ex.num = en.num;
          }
        });
      }
      save();
      renderList();
      alert(added + " 試合を追加しました");
    } catch (err) {
      alert("読み込めませんでした：" + err.message);
    }
    e.target.value = "";         // 同じファイルをもう一度選べるようにする
  };
  reader.readAsText(file);
};

/* ===================== PWA ===================== */
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js");
}

showList();