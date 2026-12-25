"use strict";
// Shared helpers, player archetypes, hand-history parsing and stat profiles.

// ---------- helpers ----------
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const $ = id => document.getElementById(id);

// ---------- player archetypes (stat ranges, %) ----------
const ARCH = {
  station:   { vpip:[42,62], pfr:[4,10],  threeBet:[1,4],   f3b:[20,40], cbet:[35,55], fcb:[18,34], steal:[15,30], cr:[2,6],   wtsd:[34,46], wsd:[38,46] },
  nit:       { vpip:[9,15],  pfr:[7,12],  threeBet:[1,4],   f3b:[65,85], cbet:[45,60], fcb:[56,72], steal:[12,25], cr:[3,6],   wtsd:[17,23], wsd:[54,62] },
  maniac:    { vpip:[50,72], pfr:[35,55], threeBet:[14,26], f3b:[20,40], cbet:[76,92], fcb:[24,38], steal:[55,78], cr:[14,24], wtsd:[31,40], wsd:[41,48] },
  tag:       { vpip:[19,25], pfr:[16,21], threeBet:[6,9],   f3b:[44,56], cbet:[55,68], fcb:[40,52], steal:[34,44], cr:[7,11],  wtsd:[25,29], wsd:[50,55] },
  weakTight: { vpip:[16,22], pfr:[8,13],  threeBet:[2,4],   f3b:[62,80], cbet:[40,55], fcb:[60,76], steal:[18,28], cr:[2,5],   wtsd:[16,22], wsd:[52,58] },
  lag:       { vpip:[28,36], pfr:[23,30], threeBet:[10,14], f3b:[38,50], cbet:[70,84], fcb:[34,46], steal:[46,60], cr:[11,16], wtsd:[26,32], wsd:[46,53] },
  stealer:   { vpip:[24,30], pfr:[20,26], threeBet:[5,8],   f3b:[60,74], cbet:[65,78], fcb:[44,54], steal:[46,58], cr:[6,10],  wtsd:[22,27], wsd:[48,54] },
};

function genStats(arch) {
  const r = ARCH[arch], s = {};
  for (const k in r) s[k] = rnd(r[k][0], r[k][1]);
  s.pfr = Math.min(s.pfr, s.vpip);
  s.threeBet = Math.min(s.threeBet, s.pfr);
  return s;
}

const ADJ = ["indolent","forceful","lucky","silent","grumpy","rapid","cosmic","sneaky","brave","sleepy","golden","wild"];
const NOUN = ["fox","shark","donkey","whale","owl","tiger","rookie","raven","panda","viper","otter","falcon"];
const genName = () => pick(ADJ) + pick(NOUN) + rnd(1000, 9999999);

// ---------- cards ----------
const SUIT = { s: "♠", h: "♥", d: "♦", c: "♣" };
// size: "" (normal), "sm" or "lg". c: a card string such as "Ah".
const cardHTML = (c, size = "") => `<div class="pc ${size}${c[1] === "h" || c[1] === "d" ? " r" : ""}">${c[0] === "T" ? "10" : c[0]}<span>${SUIT[c[1]]}</span></div>`;

// ---------- recent results ----------
// The last 400 graded answers per exercise, as [time, 1 or 0]. The roadmap and trip check read these.
const Recent = (() => {
  const KEY = "hudTrainer.recent.v1", all = JSON.parse(localStorage.getItem(KEY) || "{}");
  return {
    add(name, ok) {
      const list = all[name] ||= [];
      list.push([Date.now(), ok ? 1 : 0]);
      if (list.length > 400) list.splice(0, list.length - 400);
      localStorage.setItem(KEY, JSON.stringify(all));
    },
    // Share correct over the last `n` answers (optionally only those after `since`). n in the result: how many there were.
    score(name, n, since = 0) {
      const list = (all[name] || []).filter(([t]) => t >= since).slice(-n);
      return { n: list.length, pct: list.length ? Math.round(100 * list.reduce((s, [, ok]) => s + ok, 0) / list.length) : 0 };
    },
  };
})();
function cardEl(c) {
  const el = document.createElement("div");
  const rank = c[0] === "T" ? "10" : c[0];
  el.className = "pc" + (c[1] === "h" || c[1] === "d" ? " r" : "");
  el.innerHTML = `${rank}<span>${SUIT[c[1]]}</span>`;
  return el;
}

// ---------- hand history (CoinPoker export) ----------
// All money is tracked in integer cents. Stats use the same definitions as the HUD:
// VPIP/PFR per hand dealt, 3-Bet when facing exactly one raise, Fold to 3-Bet when the
// opener faces a re-raise, Steal from CO/BTN/SB when folded to, C-Bet / Fold to C-Bet
// on the flop, Check/Raise when a player checked and then faced a bet on the same
// street, WTSD per flop seen, WSD per showdown reached.
const cents = x => Math.round(parseFloat(x) * 100);
// Bet size as a fraction of the pot before the bet.
const sizeBucket = f => f < 0.4 ? "small" : f <= 0.8 ? "medium" : "big";
const COUNT_KEYS = ["hand","vpip","pfr","tbOpp","tb","f3bOpp","f3b","stealOpp","steal",
  "cbOpp","cb","fcbOpp","fcb","crOpp","cr","sawFlop","wtsd","wsd"];
const RATIO = { vpip: ["vpip","hand"], pfr: ["pfr","hand"], threeBet: ["tb","tbOpp"], f3b: ["f3b","f3bOpp"],
  cbet: ["cb","cbOpp"], fcb: ["fcb","fcbOpp"], steal: ["steal","stealOpp"], cr: ["cr","crOpp"],
  wtsd: ["wtsd","sawFlop"], wsd: ["wsd","wtsd"] };
const STREETS = ["deal", "pre", "flop", "turn", "river", "sd"];
const ACTION = /^(\S+): (posts ante|posts small blind|posts big blind|posts auto big blind|STRADDLE|folds|checks|calls|bets|raises|ALLIN|RETURN)(?: ₮([\d.]+))?(?: to ₮([\d.]+))?/;

function splitHands(text) {
  return text.replace(/\r/g, "").split(/\n\s*\n(?=CoinPoker Hand #)/)
    .map(s => s.trim()).filter(s => s.startsWith("CoinPoker Hand #"));
}

// allowNoHero: also analyse hands without "Hero" (used for the practice bots' stats).
function analyzeHand(raw, allowNoHero = false) {
  const lines = raw.split("\n");
  const head = lines[0].match(/^CoinPoker Hand #(\d+): (.+?) \(([^)]*)\) (\S+ \S+)/);
  const tbl = lines[1] && lines[1].match(/^Table '([^']*)'.*Seat #(\d+) is the button/);
  if (!head || !tbl) return null;
  const blinds = [...head[3].matchAll(/₮([\d.]+)/g)].map(m => cents(m[1]));
  const h = { id: head[1], stake: `${head[2]} ${head[3]}`, date: head[4], table: tbl[1],
    bb: blinds[1], ante: blinds[2] || 0, bomb: /BombPot/.test(head[2]), raw };
  const button = +tbl[2];
  const seatOf = {}, P = {}, dealt = [], pos = {};
  const st = n => P[n] || (P[n] = { stack: 0, invested: 0, collected: 0, cashout: 0, contrib: 0,
    folded: false, acted: false, checked: false, crDone: false, f: {} });
  let street = "deal", cur = 0, raises = 0, openRaiser = null, pfAggressor = null, voluntary = false;
  let straddled = false, streetBets = 0, cbetMade = false, sbName = null, bbName = null, posDone = false;
  let heroPreAllin = false;
  // Pool-exploit tracking: pot size, the first bet on each street, and showdown reveals.
  let pot = 0, firstBet = null, raisedAfter = false;
  const shown = {};
  h.px = { hu: [], pre: [], opens: [], shovers: [], riverBet: null, riverCallers: [] };

  const assignPositions = () => {
    posDone = true;
    const order = dealt.slice().sort((a, b) => seatOf[a] - seatOf[b]);
    const i = order.findIndex(n => seatOf[n] > button);
    const rot = i < 0 ? order : order.slice(i).concat(order.slice(0, i));
    const rest = rot.filter(n => n !== sbName && n !== bbName);
    rest.forEach((n, j) => { pos[n] = ["BTN", "CO", "HJ"][rest.length - 1 - j] || "EP"; });
    if (sbName) pos[sbName] = "SB";
    if (bbName) pos[bbName] = "BB";
  };
  const newStreet = s => {
    street = s; cur = 0; streetBets = 0; firstBet = null; raisedAfter = false;
    for (const n in P) Object.assign(P[n], { contrib: 0, checked: false, crDone: false });
    if (s === "flop") for (const n of dealt) if (!P[n].folded) P[n].f.sawFlop = 1;
  };

  for (const line of lines.slice(2)) {
    let m;
    if (line.startsWith("*** SUMMARY")) break;
    if (street === "deal" && (m = line.match(/^Seat (\d+): (\S+) \(₮([\d.]+) in chips\)/))) {
      seatOf[m[2]] = +m[1]; st(m[2]).stack = cents(m[3]); continue;
    }
    if (line.startsWith("*** HOLE CARDS")) { street = "pre"; continue; }
    if ((m = line.match(/^\*\*\* (?:FIRST |SECOND )?(FLOP|TURN|RIVER) \*\*\*/))) {
      const s = m[1].toLowerCase();
      if (STREETS.indexOf(s) > STREETS.indexOf(street)) newStreet(s);
      continue;
    }
    if (/^\*\*\* (?:FIRST |SECOND )?SHOWDOWN/.test(line)) { street = "sd"; continue; }
    if ((m = line.match(/^Dealt to (\S+)(?: \[(.+)\])?/))) {
      dealt.push(m[1]); st(m[1]).f.hand = 1;
      if (m[1] === "Hero") h.heroCards = m[2];
      continue;
    }
    if ((m = line.match(/^(\S+) collected ₮([\d.]+) from pot/))) { st(m[1]).collected += cents(m[2]); continue; }
    // The cash-out line repeats once per side pot; the summary shows it's a single payout.
    if ((m = line.match(/^(\S+) cashed out the hand for ₮([\d.]+)/))) { st(m[1]).cashout = cents(m[2]); continue; }
    if ((m = line.match(/^(\S+): shows \[(.+?)\](?: \((.+?)\))?/))) {
      shown[m[1]] ??= { cards: m[2], desc: m[3] || "?" };
      continue;
    }
    if (!(m = line.match(ACTION))) continue;

    const [, name, verb, a, to] = m;
    const p = st(name), amt = a ? cents(a) : 0;
    if (verb === "posts ante") { p.invested += amt; pot += amt; continue; }
    if (verb === "RETURN") { p.invested -= amt; p.contrib -= amt; pot -= amt; continue; }
    if (verb.startsWith("posts") || verb === "STRADDLE") {
      p.invested += amt; p.contrib += amt; pot += amt; cur = Math.max(cur, p.contrib);
      if (verb === "posts small blind") sbName = name;
      else if (verb === "posts big blind") bbName = name;
      else if (verb === "STRADDLE") straddled = true;
      continue;
    }

    const before = p.contrib, potBefore = pot;
    let kind, add = 0;
    if (verb === "folds") kind = "fold";
    else if (verb === "checks") kind = "check";
    else {
      add = verb === "raises" ? cents(to) - p.contrib : amt;
      p.invested += add; p.contrib += add; pot += add;
      kind = verb === "calls" || (verb === "ALLIN" && p.contrib <= cur) ? "call" : "raise";
      if (verb === "ALLIN" && street === "pre" && name === "Hero") heroPreAllin = true;
    }

    if (!h.bomb && name !== "Hero") {
      if (street === "pre") {
        if (raises === 0 && !p.acted) h.px.pre.push({ call: "limp", raise: "open", fold: "fold", check: "check" }[kind]);
        if (raises === 0 && kind === "raise") h.px.opens.push(Math.round(10 * p.contrib / h.bb) / 10);
        if (kind === "raise" && verb === "ALLIN") h.px.shovers.push(name);
      } else if (street !== "sd" && firstBet && !raisedAfter && name !== firstBet.name && cur > before) {
        if (dealt.filter(n => !P[n].folded).length === 2) h.px.hu.push([street, firstBet.size, kind]);
        if (street === "river" && kind === "call") h.px.riverCallers.push(name);
      }
    }
    if (!h.bomb && kind === "raise" && street !== "pre" && street !== "sd") {
      if (!firstBet && cur === 0) {
        firstBet = { name, size: sizeBucket(add / Math.max(potBefore, 1)) };
        if (street === "river" && name !== "Hero") h.px.riverBet = { ...firstBet };
      } else raisedAfter = true;
    }

    const f = p.f;
    if (!h.bomb && street === "pre") {
      if (!posDone) assignPositions();
      if (!p.acted && ["CO", "BTN", "SB"].includes(pos[name]) && !voluntary && !straddled) {
        f.stealOpp = 1; if (kind === "raise") f.steal = 1;
      }
      if (raises === 1 && name !== openRaiser && !f.tbOpp) { f.tbOpp = 1; if (kind === "raise") f.tb = 1; }
      if (raises === 2 && name === openRaiser && !f.f3bOpp) { f.f3bOpp = 1; if (kind === "fold") f.f3b = 1; }
      if (kind === "call" || kind === "raise") { f.vpip = 1; voluntary = true; }
      if (kind === "raise") { f.pfr = 1; raises++; if (raises === 1) openRaiser = name; pfAggressor = name; }
      p.acted = true;
    } else if (!h.bomb && street !== "sd") {
      if (street === "flop") {
        if (name === pfAggressor && streetBets === 0 && !f.cbOpp) { f.cbOpp = 1; if (kind === "raise") f.cb = 1; }
        if (name !== pfAggressor && cbetMade && streetBets === 1 && !f.fcbOpp) { f.fcbOpp = 1; if (kind === "fold") f.fcb = 1; }
      }
      if (p.checked && cur > before && !p.crDone) { p.crDone = true; f.crOpp = 1; if (kind === "raise") f.cr = 1; }
      if (kind === "check") p.checked = true;
      if (kind === "raise") {
        if (street === "flop" && streetBets === 0 && name === pfAggressor) cbetMade = true;
        streetBets++;
      }
    }
    if (kind === "fold") p.folded = true;
    cur = Math.max(cur, p.contrib);
  }

  const hero = P.Hero;
  if (!allowNoHero && (!hero || !hero.f.hand)) return null;
  if (!posDone) assignPositions();
  const live = dealt.filter(n => !P[n].folded);
  if (live.length >= 2) {
    for (const n of live) if (P[n].f.sawFlop) { P[n].f.wtsd = 1; if (P[n].collected > 0) P[n].f.wsd = 1; }
  }
  h.heroPos = pos.Hero;
  h.heroStack = hero ? hero.stack : 0;
  h.heroNet = hero ? hero.collected + hero.cashout - hero.invested : 0;
  h.heroPreAllin = heroPreAllin;
  h.counts = h.bomb ? {} : Object.fromEntries(dealt.map(n => [n, P[n].f]));
  const px = h.px;
  px.shoves = px.shovers.filter(n => shown[n]).map(n => shown[n].cards);
  px.riverBetShown = px.riverBet && shown[px.riverBet.name] ? [px.riverBet.size, shown[px.riverBet.name].desc] : null;
  px.riverCallShown = px.riverCallers.filter(n => shown[n]).map(n => shown[n].desc);
  return h;
}

function emptyCounts() { return Object.fromEntries(COUNT_KEYS.map(k => [k, 0])); }

function analyzeHistory(text) {
  const hands = splitHands(text).map(h => analyzeHand(h)).filter(Boolean);
  if (!hands.length) throw new Error("No CoinPoker hands with Hero found in this file.");
  const hero = emptyCounts(), pool = emptyCounts(), stakes = {}, positions = {};
  const allin = { n: 0, netBb: 0, won: 0 };
  const px = { hu: {}, pre: {}, opens: [], shoves: [], riverBet: {}, riverCall: {} };
  for (const h of hands) {
    for (const [n, f] of Object.entries(h.counts)) {
      const c = n === "Hero" ? hero : pool;
      for (const k of COUNT_KEYS) c[k] += f[k] || 0;
    }
    const netBb = h.heroNet / h.bb;
    const s = stakes[h.stake] || (stakes[h.stake] = { hands: 0, net: 0, netBb: 0 });
    s.hands++; s.net += h.heroNet; s.netBb += netBb;
    if (!h.bomb) {
      const p = positions[h.heroPos] || (positions[h.heroPos] = { hands: 0, netBb: 0, vpip: 0 });
      p.hands++; p.netBb += netBb; p.vpip += h.counts.Hero.vpip || 0;
    }
    if (h.heroPreAllin) { allin.n++; allin.netBb += netBb; if (h.heroNet > 0) allin.won++; }
    const x = h.px;
    for (const [st, b, k] of x.hu) { const c = px.hu[`${st}|${b}`] ||= { fold: 0, call: 0, raise: 0 }; c[k]++; }
    for (const a of x.pre) px.pre[a] = (px.pre[a] || 0) + 1;
    px.opens.push(...x.opens);
    px.shoves.push(...x.shoves);
    if (x.riverBetShown) { const [b, d] = x.riverBetShown; const c = px.riverBet[b] ||= {}; c[d] = (c[d] || 0) + 1; }
    for (const d of x.riverCallShown) px.riverCall[d] = (px.riverCall[d] || 0) + 1;
  }
  const dates = hands.map(h => h.date).sort();
  const biggest = hands.filter(h => h.heroNet < 0).sort((a, b) => a.heroNet / a.bb - b.heroNet / b.bb).slice(0, 10)
    .map(h => ({ id: h.id, date: h.date, stake: h.stake, cards: h.heroCards, pos: h.heroPos,
      net: h.heroNet, netBb: h.heroNet / h.bb, raw: h.raw }));
  return { hands: hands.length, from: dates[0], to: dates.at(-1),
    anteShare: hands.filter(h => h.ante >= h.bb).length / hands.length,
    hero, pool, px, stakes, positions, allin, biggest, handList: hands };
}

function toStats(c) {
  const s = { hands: c.hand, opps: {} };
  for (const [k, [num, den]] of Object.entries(RATIO)) {
    s[k] = c[den] ? Math.round(100 * c[num] / c[den]) : null;
    s.opps[k] = c[den];
  }
  return s;
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = v => v == null ? "–" : v + "%";
const CELLS = [["vpip", "VPIP", 1], ["pfr", "PFR", 1], ["threeBet", "3-BET", 1], ["f3b", "Fold to 3-Bet", 0],
  ["cbet", "C-BET", 1], ["fcb", "Fold to C-Bet", 0], ["steal", "Steal", 0], ["cr", "Check/Raise", 0]];

function profileHTML(name, s) {
  const opp = k => {
    const help = k === "wtsd" ? `${STAT_HELP.wtsd[1]} ${STAT_HELP.wsd[1]}` : STAT_HELP[k][1];
    return ` title="${esc(help + (s.opps ? ` (${s.opps[k]} opportunities)` : ""))}"`;
  };
  return `
    <div class="player">
      <div class="avatar">${esc(name.slice(0, 2).toUpperCase())}</div>
      <div><div class="name">${esc(name)}</div>
        <div class="hands${s.hands < 30 ? " low" : ""}">Hands: <b>${s.hands.toLocaleString()}</b></div></div>
    </div>
    <div class="grid">${CELLS.map(([k, l, g]) =>
      `<div class="stat${g ? " glow" : ""}" data-k="${k}"${opp(k)}><div class="v">${pct(s[k])}</div><div class="l">${l}</div></div>`).join("")}</div>
    <div class="sd" data-k="wtsd"${opp("wtsd")}>
      <div class="sd-top"><span class="a">${pct(s.wtsd)}</span><span class="b">${pct(s.wsd)}</span></div>
      <div class="sd-row"><span class="lbl-a">WTSD</span>
        <div class="bar"><div class="wtsd" style="width:${s.wtsd || 0}%"></div><div class="wsd" style="width:${s.wsd || 0}%"></div></div>
        <span class="lbl-b">WSD</span></div>
    </div>`;
}
