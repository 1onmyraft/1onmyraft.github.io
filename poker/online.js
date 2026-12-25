"use strict";
// Online tab: the HUD-reads quiz and the analysis of a CoinPoker hand history.

// ---------- scenarios ----------
// decide(s) returns { ans, key, why } or null when the stats don't give a clear read
// (the generator re-rolls until the read is clear). smallSample, when present, gives the
// answer for a tiny-sample villain, where the right play is the population default.
const SCENARIOS = [
  {
    id: "thinValue", concept: "Thin value on the river", minHands: 300,
    spots: [
      { hero: ["Qh","6h"], board: ["Qc","9d","4s","2h","8c"], tag: "top pair, weak kicker" },
      { hero: ["Kd","4d"], board: ["Ks","Th","5c","2d","7s"], tag: "top pair, weak kicker" },
    ],
    story: sp => `You raised BTN, villain called from BB. You c-bet the flop and got called, turn went check-check. River: villain checks to you. You have ${sp.tag}.`,
    question: "Your move?",
    plain: sp => `You have a decent hand, but not a great one (${sp.tag}: you matched the highest card on the board, but your other card is small). All five cards are out and the other player checked, so they didn't bet. Betting only makes money if they call with a WORSE hand. Checking means you both just show cards. Look at WTSD: how often this player refuses to fold and goes all the way to the end.`,
    options: ["Bet ~60% pot for value", "Check behind"],
    decide: s => {
      if (s.wtsd >= 32) return { ans: 0, key: "wtsd", why: `WTSD ${s.wtsd}% means they go to showdown far too often. Second pair, weaker top pairs and ace-high all pay you off, so bet.` };
      if (s.wtsd <= 23) return { ans: 1, key: "wtsd", why: `WTSD ${s.wtsd}% means they rarely reach showdown without a strong hand. If you bet, worse hands fold and better ones call, so check back and take the showdown.` };
      return null;
    },
    smallSample: s => ({ ans: 0, key: "hands", why: `Only ${s.hands} hands, so these numbers are noise. Use the population default: low-stakes players call too much, so thin value bets win. Bet.` }),
    smallArch: "nit",
  },
  {
    id: "riverBluff", concept: "River bluff", minHands: 300,
    spots: [
      { hero: ["8h","7h"], board: ["Kh","9h","2c","4d","Js"], tag: "a missed flush draw, 8-high" },
      { hero: ["Jc","Tc"], board: ["8d","7c","2c","As","3h"], tag: "a missed flush + gutshot, J-high" },
    ],
    story: sp => `You raised CO, villain called from BB. You bet flop and turn, villain called both. River: villain checks. You have ${sp.tag}, so you have no showdown value.`,
    question: "Your move?",
    plain: () => `Your hand missed completely. If you check, you will almost certainly lose. Your only way to win is to bet big and hope they fold (a bluff). A bluff only works if this player folds often. Look at WTSD: high means they almost never fold, low means they fold a lot.`,
    options: ["Bluff ~75% pot", "Give up (check behind)"],
    decide: s => {
      if (s.wtsd <= 23 && s.fcb >= 55) return { ans: 0, key: "wtsd", why: `WTSD ${s.wtsd}% and Fold to C-Bet ${s.fcb}% mean they fold too often. Their range is full of medium hands that fold to a big river bet, so bluff.` };
      if (s.wtsd >= 31) return { ans: 1, key: "wtsd", why: `WTSD ${s.wtsd}% means they're a calling station. A bluff only works on players who fold, and this one doesn't. Give up.` };
      return null;
    },
    smallSample: s => ({ ans: 1, key: "hands", why: `Only ${s.hands} hands, so the tight-looking numbers mean nothing yet. Use the population default: low-stakes players call rivers too much. Don't bluff an unknown.` }),
    smallArch: "weakTight",
  },
  {
    id: "cbetAir", concept: "Flop c-bet with air", minHands: 200,
    spots: [
      { hero: ["Kc","Qc"], board: ["7s","6d","2h"], tag: "two overcards, no draw" },
      { hero: ["As","Ts"], board: ["9d","8d","5c"], tag: "ace-high on a wet board" },
    ],
    story: sp => `You raised BTN, villain called from BB. Flop: villain checks to you. You have ${sp.tag}.`,
    question: "Your move?",
    plain: () => `You raised before the flop and one player called. The flop missed your hand, and they checked to you. A "c-bet" (continuation bet) is betting anyway because you were the one who raised. A small bet wins straight away if they fold. Look at Fold to C-Bet: how often this player folds to exactly this bet.`,
    options: ["C-bet 1/3 pot", "Check back"],
    decide: s => {
      if (s.fcb >= 58) return { ans: 0, key: "fcb", why: `Fold to C-Bet ${s.fcb}% means a small bet only has to work about 25% of the time, and it works far more often than that. Bet every flop.` };
      if (s.fcb <= 38) return { ans: 1, key: "fcb", why: `Fold to C-Bet ${s.fcb}% means they don't fold to flop bets. Betting air into them burns chips, so check, take a free card, and save your bets for value.` };
      return null;
    },
  },
  {
    id: "bbVsSteal", concept: "Defending the big blind", minHands: 400,
    spots: [
      { hero: ["Kd","8c"], board: [], tag: "" },
      { hero: ["Qs","7d"], board: [], tag: "" },
    ],
    story: () => `Folded to villain on the BTN, who opens to 2.5bb. SB folds. You're in the BB.`,
    question: "Your move?",
    plain: () => `You're in the big blind, so you already put in 1 big blind before seeing your cards. The player on the button raised. Button raises are often "steals": raising weak hands just to win the blinds. Your hand is mediocre. You can re-raise (3-bet), call, or fold. Look at Steal (how often they raise when it's folded to them late) and Fold to 3-Bet (whether they give up when re-raised).`,
    options: ["3-bet to 10bb", "Call", "Fold"],
    decide: s => {
      if (s.steal >= 45 && s.f3b >= 55) return { ans: 0, key: "steal", why: `Steal ${s.steal}% means they raise junk, and Fold to 3-Bet ${s.f3b}% means they give it up when you push back. A light 3-bet makes money straight away.` };
      if (s.steal >= 45 && s.f3b <= 42) return { ans: 1, key: "steal", why: `Steal ${s.steal}% means their range is wide, so your hand is ahead of it. But Fold to 3-Bet is only ${s.f3b}%, so a 3-bet won't fold them out. Call and play the pot.` };
      if (s.steal <= 28) return { ans: 2, key: "steal", why: `Steal ${s.steal}% means they only raise the button with real hands. Your offsuit hand is dominated, so fold.` };
      return null;
    },
  },
  {
    id: "facing3bet", concept: "Facing a 3-bet", minHands: 500,
    spots: [
      { hero: ["Ad","Jc"], board: [], tag: "" },
      { hero: ["Kh","Qd"], board: [], tag: "" },
    ],
    story: () => `You open to 2.5bb from CO. Villain 3-bets to 9bb from the BB. Everyone else folded.`,
    question: "Your move?",
    plain: () => `You raised first. The big blind then re-raised you (a "3-bet"). Your hand is good but not a monster. The question is whether their re-raise means a very strong hand, or whether they do it with lots of hands. Look at 3-BET: how often they re-raise.`,
    options: ["Call", "Fold"],
    decide: s => {
      if (s.threeBet >= 10) return { ans: 0, key: "threeBet", why: `3-Bet ${s.threeBet}% means they re-raise far too wide, and your hand is ahead of that range. Continue.` };
      if (s.threeBet <= 4) return { ans: 1, key: "threeBet", why: `3-Bet ${s.threeBet}% means their range is roughly QQ+/AK, and your hand is crushed by it. Fold.` };
      return null;
    },
  },
  {
    id: "threeBetBluff", concept: "3-bet bluff", minHands: 500,
    spots: [
      { hero: ["As","5s"], board: [], tag: "" },
      { hero: ["7h","6h"], board: [], tag: "" },
    ],
    story: () => `Villain opens to 2.5bb from CO. You're on the BTN.`,
    question: "Your move?",
    plain: () => `Someone raised before you. You have a hand that's playable but not strong. A "3-bet bluff" means re-raising to make them fold, even though your hand isn't great. It only works against players who fold to re-raises. Look at Fold to 3-Bet.`,
    options: ["3-bet to 8bb", "Call"],
    decide: s => {
      if (s.f3b >= 62) return { ans: 0, key: "f3b", why: `Fold to 3-Bet ${s.f3b}% means they give up more than half the time and you pick up the pot straight away. Your suited hand also plays well when called.` };
      if (s.f3b <= 42) return { ans: 1, key: "f3b", why: `Fold to 3-Bet ${s.f3b}% means bluffing them doesn't work. Your suited hand plays well after the flop, though, so call in position and outplay them later.` };
      return null;
    },
  },
  {
    id: "floatCbet", concept: "Facing a flop c-bet", minHands: 200,
    spots: [
      { hero: ["Qd","Js"], board: ["9c","5h","2d"], tag: "two overcards + backdoor straight" },
      { hero: ["Ac","Th"], board: ["8s","4d","3c"], tag: "ace-high + backdoor flush" },
    ],
    story: sp => `Villain raised CO, you called on BTN. Flop: villain c-bets 1/3 pot. You have ${sp.tag}.`,
    question: "Your move?",
    plain: () => `They raised before the flop and you called. The flop missed you, and they bet (a c-bet). "Floating" means calling now with nothing, planning to win later when they give up. It works against players who bet every flop, because they're often betting with nothing. Look at C-BET: how often they bet the flop after raising.`,
    options: ["Call (float)", "Fold"],
    decide: s => {
      if (s.cbet >= 75) return { ans: 0, key: "cbet", why: `C-Bet ${s.cbet}% means they bet nearly every flop, so their range here is mostly air. Call and take the pot when they give up on the turn.` };
      if (s.cbet <= 48) return { ans: 1, key: "cbet", why: `C-Bet ${s.cbet}% means they only c-bet when they hit. Your overcards are drawing thin, so fold.` };
      return null;
    },
  },
  {
    id: "facingCR", concept: "Facing a check-raise", minHands: 600,
    spots: [
      { hero: ["Kh","Td"], board: ["Ks","8c","4d"], tag: "top pair, ten kicker" },
      { hero: ["Ac","9c"], board: ["As","7h","3d"], tag: "top pair, nine kicker" },
    ],
    story: sp => `You raised CO, villain called from BB. Flop: villain checks, you bet 1/3, villain check-raises to 3x. You have ${sp.tag}.`,
    question: "Your move?",
    plain: sp => `You bet with a good hand (${sp.tag}). They "check-raised": they checked first, then raised after you bet. That usually means strength. Some players also do it as a bluff. Look at Check/Raise: a high number means a tricky player who does it often, a low number means they only do it with a monster.`,
    options: ["Call", "Fold"],
    decide: s => {
      if (s.cr >= 13) return { ans: 0, key: "cr", why: `Check/Raise ${s.cr}% means they check-raise with draws and bluffs, and top pair is well ahead of that range. Call.` };
      if (s.cr <= 5) return { ans: 1, key: "cr", why: `Check/Raise ${s.cr}% means a check-raise from them is almost always a set or two pair. Top pair is beaten, so fold.` };
      return null;
    },
  },
];

// Rule-of-thumb leak checks. Each needs a minimum sample; pool-relative checks compare
// you against the opponents in your own games.
function findLeaks(hh) {
  const h = toStats(hh.hero), p = toStats(hh.pool), L = [];
  const ok = (k, min = 30) => h[k] != null && h.opps[k] >= min;
  const pok = k => p[k] != null && p.opps[k] >= 100;
  const add = (title, detail, drills) => L.push({ title, detail, drills });
  if (h.hands >= 100 && h.vpip >= 40 && (!pok("vpip") || h.vpip >= p.vpip + 10)) add("Playing far too many hands",
    `You put money in with ${h.vpip}% of your hands${pok("vpip") ? `; your opponents average ${p.vpip}%` : ""}. This is the leak behind most of the others: weak hands make weak pairs that are hard to fold. Practise in Train → Fold or play.`, []);
  if (ok("f3b") && h.f3b >= 70) add("Over-folding to 3-bets",
    `You fold ${h.f3b}% when re-raised (${h.opps.f3b} spots). Anyone who notices can 3-bet you with any two cards.`, ["facing3bet"]);
  if (ok("f3b") && h.f3b <= 25) add("Rarely folding to 3-bets",
    `You fold only ${h.f3b}% when re-raised (${h.opps.f3b} spots). Against tight 3-bettors you're paying off with dominated hands.`, ["facing3bet"]);
  if (ok("fcb") && h.fcb >= 60) add("Over-folding to c-bets",
    `You fold ${h.fcb}% to flop c-bets (${h.opps.fcb} spots)` + (pok("cbet") ? `, while your pool c-bets ${p.cbet}% of the time` : "") +
    `. Float more against players who c-bet wide.`, ["floatCbet"]);
  if (ok("fcb") && h.fcb <= 25) add("Calling too many c-bets",
    `You fold only ${h.fcb}% to flop c-bets (${h.opps.fcb} spots). Against players who only c-bet when they hit, let weak hands go.`, ["floatCbet"]);
  if (ok("cbet") && pok("fcb") && p.fcb <= 40 && h.cbet >= 65) add("C-betting into a pool that doesn't fold",
    `You c-bet ${h.cbet}% but your pool folds only ${p.fcb}% to c-bets. Bet hands with equity and check back pure air.`, ["cbetAir"]);
  if (ok("cbet") && pok("fcb") && p.fcb >= 55 && h.cbet <= 50) add("Missing c-bets against a pool that folds",
    `You c-bet only ${h.cbet}% while your pool folds ${p.fcb}% to c-bets. Small c-bets print money here.`, ["cbetAir"]);
  if (ok("wtsd") && h.wtsd >= 33 && h.wsd != null && h.wsd <= 47) add("Calling down too light",
    `You reach showdown in ${h.wtsd}% of the hands where you see a flop and win only ${h.wsd}% of those showdowns. Fold more weak pairs on the turn and river, especially against raises.`, ["facingCR", "floatCbet"]);
  if (ok("wtsd") && h.wtsd <= 22) add("Giving up before showdown too often",
    `You reach showdown in only ${h.wtsd}% of the hands where you see a flop. You're folding hands that win often enough to keep.`, ["thinValue"]);
  if (h.hands >= 100 && h.vpip - h.pfr >= 15) add("Too passive preflop",
    `VPIP ${h.vpip}% vs PFR ${h.pfr}%: you call or limp into ${h.vpip - h.pfr}% of hands instead of raising. Raise or fold more of them.`, ["bbVsSteal", "threeBetBluff"]);
  if (ok("threeBet", 50) && pok("f3b") && p.f3b >= 55 && h.threeBet <= 5) add("Not 3-betting a pool that folds",
    `You 3-bet ${h.threeBet}% while your pool folds ${p.f3b}% to 3-bets. Add suited aces and suited connectors as 3-bet bluffs.`, ["threeBetBluff"]);
  if (ok("steal") && h.steal <= 25) add("Not stealing enough",
    `When it's folded to you in CO/BTN/SB you raise only ${h.steal}% (${h.opps.steal} spots). With antes in the pot, open much wider from late position.`, []);
  return L;
}

// ---------- persistence ----------
const STORE = "hudTrainer.v1", HH_STORE = "hudTrainer.hh.v1";
const state = Object.assign({ correct: 0, total: 0, streak: 0, best: 0, byConcept: {} },
  JSON.parse(localStorage.getItem(STORE) || "{}"));
const save = () => localStorage.setItem(STORE, JSON.stringify(state));
let HH = JSON.parse(localStorage.getItem(HH_STORE) || "null");
let focus = null;

function poolVillain() {
  if (!HH) return null;
  const s = toStats(HH.pool);
  return Object.keys(RATIO).every(k => s[k] != null) ? s : null;
}

// Scenarios that train one of your flagged leaks come up three times as often.
function pickScenario() {
  if (focus) return SCENARIOS.find(s => s.id === focus);
  const drills = new Set(HH ? findLeaks(HH).flatMap(l => l.drills) : []);
  return pick(SCENARIOS.flatMap(s => drills.has(s.id) ? [s, s, s] : [s]));
}

// ---------- generator ----------
function generate() {
  const pool = poolVillain();
  for (let i = 0; i < 500; i++) {
    const sc = pickScenario();
    const sp = pick(sc.spots);
    if (pool && Math.random() < 0.25) {
      const res = sc.decide(pool);
      if (res) return { sc, sp, s: pool, name: "Your pool (average)",
        res: { ...res, why: `This is the average opponent from your own hand history. ${res.why}` } };
    }
    if (sc.smallSample && Math.random() < 0.15) {
      const s = genStats(sc.smallArch);
      s.hands = rnd(6, 25);
      const pr = pool && sc.decide(pool);
      const res = pr
        ? { ans: pr.ans, key: "hands", why: `Only ${s.hands} hands, so ignore these numbers and use your pool's averages instead. Your pool: ${pr.why}` }
        : sc.smallSample(s);
      return { sc, sp, s, res };
    }
    const s = genStats(pick(Object.keys(ARCH)));
    s.hands = rnd(sc.minHands, 2500);
    const res = sc.decide(s);
    if (res) return { sc, sp, s, res };
  }
  throw new Error("no clear spot generated");
}

// ---------- render ----------
let cur = null;

function renderBreakdown() {
  const rows = SCENARIOS.map(sc => {
    const c = state.byConcept[sc.id] || { r: 0, t: 0 };
    const p = c.t ? Math.round(100 * c.r / c.t) + "%" : "–";
    return `<tr><td>${sc.concept}</td><td>${c.r}/${c.t} · ${p}</td></tr>`;
  }).join("");
  $("breakdown").innerHTML = `<table>${rows}</table><button class="reset" id="reset">Reset stats</button>`;
  $("reset").onclick = () => {
    Object.assign(state, { correct: 0, total: 0, streak: 0, best: 0, byConcept: {} });
    save(); renderScore(); renderBreakdown();
  };
}

function renderScore() {
  $("score").textContent = `${state.correct} / ${state.total}`;
  $("streak").textContent = state.streak;
  $("best").textContent = state.best;
}

function renderFocus() {
  const el = $("focus");
  el.classList.toggle("show", !!focus);
  if (!focus) return;
  el.innerHTML = `<span>Drilling: <b>${SCENARIOS.find(s => s.id === focus).concept}</b></span><button class="linkbtn" id="unfocus">Stop</button>`;
  $("unfocus").onclick = () => { focus = null; renderFocus(); next(); };
}

function next() {
  cur = generate();
  const { sc, sp, s } = cur;
  $("profile").innerHTML = profileHTML(cur.name || genName(), s);
  $("concept").textContent = sc.concept;
  $("story").textContent = sc.story(sp);
  $("plainText").textContent = sc.plain(sp);
  $("question").textContent = sc.question;
  $("hero").replaceChildren(...sp.hero.map(cardEl));
  $("boardWrap").style.display = sp.board.length ? "" : "none";
  $("board").replaceChildren(...sp.board.map(cardEl));
  $("opts").replaceChildren(...sc.options.map((o, i) => {
    const b = document.createElement("button");
    b.className = "opt";
    b.innerHTML = `<kbd>${i + 1}</kbd>${o}`;
    b.onclick = () => answer(i);
    return b;
  }));
  $("feedback").classList.remove("show");
  $("next").classList.remove("show");
}

function answer(i) {
  if (!cur || cur.answered) return;
  cur.answered = true;
  const { sc, res } = cur;
  const ok = i === res.ans;
  $("opts").querySelectorAll("button").forEach((b, j) => {
    b.disabled = true;
    if (j === res.ans) b.classList.add("right");
    else if (j === i) b.classList.add("wrong");
  });
  const prof = $("profile");
  (res.key === "hands" ? prof.querySelector(".hands") : prof.querySelector(`[data-k="${res.key}"]`)).classList.add("key");

  state.total++;
  const c = state.byConcept[sc.id] || (state.byConcept[sc.id] = { r: 0, t: 0 });
  c.t++;
  if (ok) { state.correct++; state.streak++; c.r++; state.best = Math.max(state.best, state.streak); }
  else state.streak = 0;
  save();

  $("verdict").className = "verdict " + (ok ? "ok" : "bad");
  $("verdict").textContent = ok ? "Correct" : `Not quite: ${sc.options[res.ans]}`;
  $("why").textContent = res.why;
  $("feedback").classList.add("show");
  $("next").classList.add("show");
  renderScore(); renderBreakdown();
}

// ---------- My game view ----------
const money = c => (c < 0 ? "-" : "+") + "₮" + (Math.abs(c) / 100).toFixed(2);
const signed = (v, d = 1) => `<span class="${v < 0 ? "down" : "up"}">${v < 0 ? "" : "+"}${v.toFixed(d)}</span>`;

// ---------- Pool exploits (My game) ----------
const SIZE_INFO = [["small", "Small", "under 40% pot", 0.25], ["medium", "Medium", "40–80% pot", 0.375], ["big", "Big", "over 80% pot", 0.5]];
const SHOVE_TEST = [["AK", "Ah Ks"], ["AQ", "Ah Qs"], ["AJ", "Ah Js"], ["AT", "Ah Ts"], ["A9", "Ah 9s"], ["A7", "Ah 7s"],
  ["KQ", "Kh Qs"], ["KJ", "Kh Js"], ["QJ", "Qh Js"], ["TT", "Th Tc"], ["99", "9h 9c"], ["88", "8h 8c"], ["77", "7h 7c"], ["55", "5h 5c"]];
const sumVals = o => Object.values(o || {}).reduce((a, b) => a + b, 0);
const pctOf = (a, b) => b ? Math.round(100 * a / b) : 0;
let shoveEqCache = null;

function shoveCategory(s) {
  const [a, b] = s.split(" "), r1 = RANKS.indexOf(a[0]), r2 = RANKS.indexOf(b[0]);
  if (r1 === r2) return r1 >= 7 ? "Pair 99+" : "Pair 22–88";
  if (r1 === 12 || r2 === 12) return "Any other ace";
  if (Math.min(r1, r2) >= 8) return "Two cards 10 or higher";
  return "Junk / other";
}

function shoveEquities(shoves) {
  const key = shoves.join("|");
  if (shoveEqCache?.key !== key) {
    const list = shoves.map(parseCards), rng = mulberry32(7);
    shoveEqCache = { key, rows: SHOVE_TEST.map(([label, c]) => [label, equity(parseCards(c), [], [{ list }], 6000, rng)]) };
  }
  return shoveEqCache.rows;
}

function poolExploitsHTML(px) {
  const head = `<h3>Pool exploits</h3>`;
  if (!px) return `<div class="card-box">${head}<div class="caption">Load your hand history again to calculate pool exploits.</div></div>`;
  const cellFor = (st, b, be) => {
    const c = px.hu[`${st}|${b}`], n = c ? c.fold + c.call + c.raise : 0;
    if (!n) return `<td class="n">–</td>`;
    const f = c.fold / n, cls = n < 20 ? "" : f >= be + 0.05 ? "up" : f < be ? "down" : "";
    return `<td class="n"><b class="${cls}">${pctOf(c.fold, n)}% fold</b><div class="sub">call ${pctOf(c.call, n)}% · raise ${pctOf(c.raise, n)}% · n=${n}</div></td>`;
  };
  const sizeRows = ["flop", "turn", "river"].map(st => `<tr><td>${st[0].toUpperCase() + st.slice(1)}</td>${SIZE_INFO.map(([b, , , be]) => cellFor(st, b, be)).join("")}</tr>`).join("");

  const tips = [];
  for (const st of ["flop", "river"]) for (const [b, name, , be] of SIZE_INFO) {
    const c = px.hu[`${st}|${b}`], n = c ? c.fold + c.call + c.raise : 0;
    if (n < 20) continue;
    const f = c.fold / n;
    if (f >= be + 0.05) tips.push(`<b>${name} bluffs on the ${st} work:</b> they fold ${Math.round(100 * f)}% and a bluff that size needs about ${Math.round(100 * be)}%.` +
      (c.raise / n >= 0.15 ? ` But they raise ${Math.round(100 * c.raise / n)}% of the time, so expect to be pushed off your hand often.` : ""));
    else if (f < be) tips.push(`<b>Don't bluff ${name.toLowerCase()} on the ${st}:</b> they fold only ${Math.round(100 * f)}% and you'd need about ${Math.round(100 * be)}%.`);
  }
  const rb = px.riverBet.big || {}, rbN = sumVals(rb), rbBluff = rb["High Card"] || 0;
  if (rbN >= 10) tips.push(rbBluff / rbN <= 0.15
    ? `<b>Believe their big river bets:</b> only ${rbBluff} of ${rbN} shown were bluffs (high card). Fold one pair.`
    : `<b>Their big river bets include bluffs:</b> ${rbBluff} of ${rbN} shown were high card. Good pairs can call.`);
  const rcN = sumVals(px.riverCall), weak = (px.riverCall["One Pair"] || 0) + (px.riverCall["High Card"] || 0);
  if (rcN >= 10) tips.push(`<b>River calls:</b> ${pctOf(weak, rcN)}% of their shown river calls were one pair or worse` +
    (weak / rcN >= 0.3 ? ", so thin value bets get paid." : ". They mostly call with strong hands, so only bet strong hands for value."));
  const preN = sumVals(px.pre), opens = [...px.opens].sort((a, b) => a - b), med = opens.length ? opens[Math.floor(opens.length / 2)] : null;
  if (preN >= 50) tips.push(`<b>Preflop:</b> when nobody has raised yet, they fold ${pctOf(px.pre.fold || 0, preN)}%, raise ${pctOf(px.pre.open || 0, preN)}% and limp only ${pctOf(px.pre.limp || 0, preN)}%` +
    (med ? `. Their typical opening raise is ${med}bb.` : "."));

  let shoveHTML = `<div class="caption">Not enough of their preflop all-ins were shown yet (${px.shoves.length}; need 20).</div>`;
  if (px.shoves.length >= 20) {
    const comp = {};
    for (const s of px.shoves) { const c = shoveCategory(s); comp[c] = (comp[c] || 0) + 1; }
    const compRows = Object.entries(comp).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${k}</td><td class="n">${pctOf(v, px.shoves.length)}%</td></tr>`).join("");
    const eqRows = shoveEquities(px.shoves).map(([label, e]) => {
      const verdict = e >= 0.53 ? `<span class="up">Call</span>` : e >= 0.47 ? `<span style="color:var(--orange)">Break-even</span>` : `<span class="down">Fold</span>`;
      return `<tr><td>${label}</td><td class="n">${Math.round(100 * e)}%</td><td class="n">${verdict}</td></tr>`;
    }).join("");
    shoveHTML = `<div class="caption">When one of them went all-in before the flop and got called, their cards were shown. The caller can't see those cards, so the ${px.shoves.length} shown hands are a fair sample of what they shove with.</div>
      <div class="mg-profiles" style="gap:18px;align-items:start">
        <table><tr><th>What they shoved</th><th class="n">Share</th></tr>${compRows}</table>
        <table><tr><th>Your hand</th><th class="n">Equity</th><th class="n">vs a 100bb shove</th></tr>${eqRows}</table>
      </div>
      <div class="caption" style="margin:8px 0 0">Calling a 100bb all-in at your ante tables needs about 50% equity once rake is included.</div>`;
  }

  return `<div class="card-box">${head}
    <div class="caption">How your pool responds to the first bet on a street in one-on-one pots. Green: a bluff of that size makes money on average. Red: it loses. Cells with fewer than 20 spots aren't coloured.</div>
    <table><tr><th>Street</th>${SIZE_INFO.map(([, name, desc, be]) => `<th class="n">${name} bet<div class="sub">${desc} · bluff needs ~${Math.round(100 * be)}%</div></th>`).join("")}</tr>${sizeRows}</table>
    ${tips.length ? `<ul style="margin:12px 0 4px;padding-left:18px">${tips.map(t => `<li style="margin-bottom:4px">${t}</li>`).join("")}</ul>` : ""}
    <h3 style="margin-top:14px">Their preflop all-ins</h3>${shoveHTML}
    <div class="caption" style="margin:10px 0 0">Small samples move a lot: about 45 spots gives roughly ±14 points. The bet-size numbers include your bets and theirs. Reload your history every 1,000–2,000 hands.</div></div>`;
}

function renderMyGame() {
  const v = $("mygameView");
  if (!HH) {
    v.innerHTML = `<div class="card-box">Load a CoinPoker cash-game hand history export (.txt) with <b>Load CoinPoker file</b>.
      It's analysed inside this page; nothing is uploaded.</div>`;
    return;
  }
  const hs = toStats(HH.hero), ps = toStats(HH.pool), leaks = findLeaks(HH);
  const stakeRows = Object.entries(HH.stakes).sort((a, b) => b[1].hands - a[1].hands).map(([k, s]) =>
    `<tr><td>${esc(k)}</td><td class="n">${s.hands}</td><td class="n">${money(s.net)}</td><td class="n">${signed(s.netBb)}</td><td class="n">${signed(100 * s.netBb / s.hands)}</td></tr>`).join("");
  const totNet = Object.values(HH.stakes).reduce((t, s) => t + s.net, 0);
  const POS_ORDER = ["EP", "HJ", "CO", "BTN", "SB", "BB"];
  const posRows = POS_ORDER.filter(p => HH.positions[p]).map(p => {
    const s = HH.positions[p];
    return `<tr><td>${p}</td><td class="n">${s.hands}</td><td class="n">${Math.round(100 * s.vpip / s.hands)}%</td><td class="n">${signed(s.netBb)}</td><td class="n">${signed(100 * s.netBb / s.hands)}</td></tr>`;
  }).join("");
  const a = HH.allin;
  const leakHTML = leaks.length ? leaks.map(l => `<div class="leak"><b>${l.title}</b>${esc(l.detail)}
      ${l.drills.map(d => `<br><button class="drill" data-drill="${d}">Drill: ${SCENARIOS.find(s => s.id === d).concept}</button>`).join("")}</div>`).join("")
    : `<div class="caption">No leaks crossed the rule-of-thumb thresholds at this sample size.</div>`;
  const bigHTML = HH.biggest.map(b => `<details><summary>${b.date.slice(0, 10)} · ${esc(b.pos || "")} · ${esc(b.cards || "")} ·
      <span class="down">${b.netBb.toFixed(1)} bb (${money(b.net)})</span></summary><pre>${esc(b.raw)}</pre></details>`).join("");

  v.innerHTML = `
    ${HH.anteShare > 0.5 ? `<div class="card-box caption" style="margin:0">Most of these hands are from tables where every player antes the size of the big blind, so pots start around 9bb at a full table.
      Wide preflop ranges are correct there; compare your preflop numbers with your pool's rather than standard charts.</div>` : ""}
    <div class="mg-profiles">
      <div><h3>You</h3><div class="profile">${profileHTML("Hero", hs)}</div></div>
      <div><h3>Your pool (average opponent)</h3><div class="profile">${profileHTML("Your pool (average)", ps)}</div></div>
    </div>
    <div class="card-box"><h3>Leaks</h3><div class="caption">Rule-of-thumb thresholds; each check needs a minimum number of spots before it fires. Flagged spot types come up 3× as often in the quiz.</div>${leakHTML}</div>
    ${poolExploitsHTML(HH.px)}
    <div class="card-box"><h3>Results by stake</h3>
      <table><tr><th>Game</th><th class="n">Hands</th><th class="n">Net</th><th class="n">bb</th><th class="n">bb/100</th></tr>${stakeRows}
      <tr><td><b>Total</b></td><td class="n"><b>${HH.hands}</b></td><td class="n"><b>${money(totNet)}</b></td><td></td><td></td></tr></table></div>
    <div class="card-box"><h3>Results by position</h3>
      <table><tr><th>Position</th><th class="n">Hands</th><th class="n">VPIP</th><th class="n">bb</th><th class="n">bb/100</th></tr>${posRows}</table>
      <div class="caption" style="margin:10px 0 0">Preflop all-ins: <b>${a.n}</b> hands, won ${a.n ? Math.round(100 * a.won / a.n) : 0}%, net ${signed(a.netBb)} bb.
      A few hundred hands is a small sample, so these results swing a lot on luck.</div></div>
    <div class="card-box"><h3>Biggest losing hands</h3><div class="caption">Click to see the full hand. Review these away from the table.</div>${bigHTML}</div>`;
  v.querySelectorAll(".drill").forEach(b => b.onclick = () => { focus = b.dataset.drill; showView("online", "quiz"); renderFocus(); next(); });
}

function renderStatus() {
  const el = $("hhStatus");
  if (!HH) { el.textContent = "No hand history loaded"; return; }
  el.innerHTML = `${HH.hands} hands · ${HH.from.slice(0, 10)} → ${HH.to.slice(0, 10)} · <button class="linkbtn" id="hhClear">clear</button>`;
  $("hhClear").onclick = () => { HH = null; localStorage.removeItem(HH_STORE); renderStatus(); renderMyGame(); };
}


// ---------- start-up ----------
$("hhFile").onchange = async e => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const { handList, ...summary } = analyzeHistory(await file.text());
    HH = summary;
    localStorage.setItem(HH_STORE, JSON.stringify(HH));
    renderStatus(); showView("online", "mygame");
  } catch (err) {
    $("hhStatus").textContent = err.message;
  }
};
$("next").onclick = next;
document.addEventListener("keydown", e => {
  if (!cur || view !== "online" || onlineTab !== "quiz" || e.target.matches("input, select, textarea")) return;
  if (!cur.answered) {
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= cur.sc.options.length) answer(n - 1);
  } else if (e.key === "Enter" || e.key === " ") {
    e.preventDefault(); next();
  }
});

renderStatus(); renderScore(); renderBreakdown(); next();
