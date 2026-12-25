"use strict";
// Shared poker core: cards, 7-card evaluator, preflop hand classes, range notation, equity.
// Cards are ints 0..51: rank = c >> 2 (0 = deuce .. 12 = ace), suit = c & 3.

const RANKS = "23456789TJQKA", SUITS = "shdc";
const parseCard = s => RANKS.indexOf(s[0]) * 4 + SUITS.indexOf(s[1]);
const cardStr = c => RANKS[c >> 2] + SUITS[c & 3];
const parseCards = s => s.trim().split(/\s+/).map(parseCard);
const HAND_NAMES = ["High Card", "One Pair", "Two Pair", "Three Of A Kind", "Straight", "Flush",
  "Full House", "Four Of A Kind", "Straight Flush"];
const B5 = 13 ** 5;
const handCategory = v => Math.floor(v / B5);

// ---------- evaluator ----------
// Highest straight in a rank bitmask (bit r = rank r), or -1. The ace also plays low.
function straightHigh(mask) {
  const m = (mask << 1) | ((mask >> 12) & 1);
  for (let i = 13; i >= 4; i--) if (((m >> (i - 4)) & 31) === 31) return i - 1;
  return -1;
}

function score(cat, ks) {
  let v = 0;
  for (let i = 0; i < 5; i++) v = v * 13 + Math.max(ks[i] ?? 0, 0);
  return cat * B5 + v;
}

const RC = new Int8Array(13), SC = new Int8Array(4), SM = new Int32Array(4);

// Best-hand value of the first n cards (any count; straights and flushes need 5). Higher is better.
function evalHand(cards, n = cards.length) {
  RC.fill(0); SC.fill(0); SM.fill(0);
  let rm = 0;
  for (let i = 0; i < n; i++) {
    const c = cards[i], r = c >> 2, s = c & 3;
    RC[r]++; SC[s]++; SM[s] |= 1 << r; rm |= 1 << r;
  }
  let flush = 0;
  for (let s = 0; s < 4; s++) {
    if (SC[s] < 5) continue;
    const sf = straightHigh(SM[s]);
    if (sf >= 0) return score(8, [sf]);
    flush = SM[s];
  }
  let q = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1, p3 = -1;
  const singles = [];
  for (let r = 12; r >= 0; r--) {
    const k = RC[r];
    if (k === 4) q = r;
    else if (k === 3) { if (t1 < 0) t1 = r; else if (t2 < 0) t2 = r; }
    else if (k === 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; else if (p3 < 0) p3 = r; }
    else if (k === 1) singles.push(r);
  }
  if (q >= 0) {
    let k = -1;
    for (let r = 12; r >= 0; r--) if (r !== q && RC[r]) { k = r; break; }
    return score(7, [q, k]);
  }
  if (t1 >= 0 && (t2 >= 0 || p1 >= 0)) return score(6, [t1, Math.max(t2, p1)]);
  if (flush) {
    const ks = [];
    for (let r = 12; r >= 0 && ks.length < 5; r--) if (flush & (1 << r)) ks.push(r);
    return score(5, ks);
  }
  const st = straightHigh(rm);
  if (st >= 0) return score(4, [st]);
  if (t1 >= 0) return score(3, [t1, singles[0], singles[1]]);
  if (p2 >= 0) return score(2, [p1, p2, Math.max(p3, singles[0] ?? -1)]);
  if (p1 >= 0) return score(1, [p1, singles[0], singles[1], singles[2]]);
  return score(0, singles);
}

// Made-hand improvement from the hole cards, plus draws (flop/turn only). topPair: a one-pair
// hand whose pair is at least as high as the highest board card (top pair or an overpair).
function holeStrength(hole, board) {
  const all = [...hole, ...board];
  const cat = handCategory(evalHand(all)), boardCat = board.length ? handCategory(evalHand(board)) : 0;
  let draw = false;
  if (board.length < 5) {
    const sc = [0, 0, 0, 0];
    for (const c of all) sc[c & 3]++;
    draw = hole.some(c => sc[c & 3] >= 4);
    let mask = 0;
    for (const c of all) mask |= 1 << (c >> 2);
    const m = (mask << 1) | ((mask >> 12) & 1);
    for (let i = 0; i <= 10 && !draw; i++) if (((m >> i) & 15) === 15) draw = true;
  }
  const made = cat > boardCat ? cat : 0;
  let topPair = made >= 2;
  if (made === 1) {
    const [h1, h2] = hole.map(c => c >> 2), br = board.map(c => c >> 2);
    const pr = h1 === h2 ? h1 : br.includes(h1) ? h1 : br.includes(h2) ? h2 : -1;
    topPair = pr >= Math.max(...br);
  }
  return { made, draw, topPair };
}

// ---------- preflop hand classes ----------
function handClass(c1, c2) {
  let r1 = c1 >> 2, r2 = c2 >> 2;
  if (r1 < r2) [r1, r2] = [r2, r1];
  if (r1 === r2) return RANKS[r1] + RANKS[r2];
  return RANKS[r1] + RANKS[r2] + ((c1 & 3) === (c2 & 3) ? "s" : "o");
}

// Chen formula: a simple, well-known preflop strength score.
function chen(cls) {
  const r1 = RANKS.indexOf(cls[0]), r2 = RANKS.indexOf(cls[1]);
  const base = r => [10, 8, 7, 6][12 - r] ?? (r + 2) / 2;
  if (r1 === r2) return Math.max(5, base(r1) * 2);
  let s = base(r1) + (cls[2] === "s" ? 2 : 0);
  const gap = r1 - r2 - 1;
  s -= [0, 1, 2, 4][gap] ?? 5;
  if (gap <= 1 && r1 < 10) s += 1;
  return Math.ceil(s);
}

const CLASSES = (() => {
  const out = [];
  for (let a = 12; a >= 0; a--) for (let b = a; b >= 0; b--) {
    if (a === b) out.push(RANKS[a] + RANKS[b]);
    else out.push(RANKS[a] + RANKS[b] + "s", RANKS[a] + RANKS[b] + "o");
  }
  const key = c => chen(c) * 1000 + RANKS.indexOf(c[0]) * 20 + RANKS.indexOf(c[1]) + (c[2] === "s" ? 0.5 : 0);
  return out.sort((x, y) => key(y) - key(x));
})();
const combos = cls => cls.length === 2 ? 6 : cls[2] === "s" ? 4 : 12;
// Fraction of all 1326 starting hands at least as strong as this class (smaller = stronger).
const PRE_PCT = (() => {
  const out = {};
  let cum = 0;
  for (const c of CLASSES) { cum += combos(c); out[c] = cum / 1326; }
  return out;
})();
const prePct = (c1, c2) => PRE_PCT[handClass(c1, c2)];

// Range notation: "77+, AJs+, KQs, A5s-A2s, 99-66, AQo+".
function parseRange(str) {
  const set = new Set();
  const R = ch => RANKS.indexOf(ch);
  for (const raw of str.split(",").map(s => s.trim()).filter(Boolean)) {
    if (raw.includes("-")) {
      const [x, y] = raw.split("-");
      if (x[0] === x[1]) for (let r = R(y[0]); r <= R(x[0]); r++) set.add(RANKS[r] + RANKS[r]);
      else for (let k = R(y[1]); k <= R(x[1]); k++) set.add(x[0] + RANKS[k] + (x[2] || ""));
      continue;
    }
    const plus = raw.endsWith("+"), t = plus ? raw.slice(0, -1) : raw;
    const a = R(t[0]), b = R(t[1]), suf = t[2] || "";
    if (a === b) { for (let r = a; r <= (plus ? 12 : a); r++) set.add(RANKS[r] + RANKS[r]); continue; }
    const sufs = suf ? [suf] : ["s", "o"];
    for (let k = b; k <= (plus ? a - 1 : b); k++) for (const s of sufs) set.add(t[0] + RANKS[k] + s);
  }
  return set;
}

// ---------- preflop strategy (shared by the coach and the Learn tab) ----------
// Raise-first-in ranges: raise these when everyone before you has folded. "ante": every player antes 1bb
// (the CoinPoker ₮0.10/₮0.10/₮0.10 tables), so a full table's pot starts at 9bb and a 3bb raise only has to
// win it a quarter of the time. "std": no ante, as in most live games. The small blind opens the cutoff range.
const OPEN_RANGE_TEXT = (() => {
  const std = {
    EP: "77+, AJs+, KQs, AQo+",
    HJ: "55+, ATs+, KJs+, QJs, AJo+, KQo",
    CO: "22+, A2s+, K9s+, QTs+, JTs, T9s, ATo+, KJo+",
    BTN: "22+, A2s+, K7s+, Q9s+, J9s+, T8s+, 98s, 87s, A8o+, KTo+, QJo",
  };
  const ante = {
    EP: "22+, A2s+, K9s+, Q9s+, J9s+, T9s, 98s, ATo+, KTo+, QJo",
    HJ: "22+, A2s+, K7s+, Q8s+, J8s+, T8s+, 97s+, 87s, 76s, A8o+, KTo+, QTo+, JTo",
    CO: "22+, A2s+, K5s+, Q7s+, J7s+, T7s+, 96s+, 86s+, 75s+, 65s, 54s, A5o+, K9o+, Q9o+, J9o+, T9o",
    BTN: "22+, A2s+, K2s+, Q5s+, J6s+, T6s+, 95s+, 85s+, 74s+, 64s+, 53s+, A2o+, K7o+, Q8o+, J8o+, T8o+, 98o",
  };
  std.SB = std.CO; ante.SB = ante.CO;
  return { std, ante };
})();
const OPEN_RANGES = Object.fromEntries(Object.entries(OPEN_RANGE_TEXT).map(([fmt, bySeat]) =>
  [fmt, Object.fromEntries(Object.entries(bySeat).map(([seat, text]) => [seat, parseRange(text)]))]));

// When players have limped in front of you and nobody has raised. Limpers tend to call raises too, so the pot
// usually goes multiway: raise only hands that stay strong against several players, limp behind with hands
// that can make a set, straight or flush, and fold weak offsuit hands that only make one pair.
const LIMPED_POT_TEXT = {
  raise: "99+, ATs+, KJs+, QJs, AJo+, KQo",
  limpBehind: "88-22, A9s-A2s, KTs, K9s, QTs, Q9s, J9s+, T8s+, 97s+, 86s+, 75s+, 65s, 54s",
};
const ISO_RAISE = parseRange(LIMPED_POT_TEXT.raise);
const LIMP_BEHIND = parseRange(LIMPED_POT_TEXT.limpBehind);

// ---------- random + equity ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Monte Carlo equity share for `hero` against opponents, each described by either
// { list: [[c1,c2], ...] } (explicit hands) or { accept: (c1, c2) => bool } (null = any hand).
function equity(hero, board, opps, iters, rng = Math.random) {
  const dead = new Set([...hero, ...board]);
  const deck = [];
  for (let c = 0; c < 52; c++) if (!dead.has(c)) deck.push(c);
  const n = deck.length, need = 5 - board.length;
  const h7 = [...hero, ...board], o7 = new Array(7);
  const oppCards = opps.map(() => [0, 0]);
  let share = 0, done = 0;
  const swapIn = (k, idx) => { const t = deck[k]; deck[k] = deck[idx]; deck[idx] = t; };
  for (let tries = 0; done < iters && tries < iters * 20; tries++) {
    let k = 0, ok = true;
    for (let o = 0; o < opps.length && ok; o++) {
      const spec = opps[o];
      ok = false;
      for (let a = 0; a < 60; a++) {
        let i, j;
        if (spec.list) {
          const [c1, c2] = spec.list[Math.floor(rng() * spec.list.length)];
          i = deck.indexOf(c1, k); j = deck.indexOf(c2, k);
          if (i < 0 || j < 0) continue;
        } else {
          i = k + Math.floor(rng() * (n - k));
          j = k + Math.floor(rng() * (n - k - 1));
          if (j >= i) j++;
          if (spec.accept && !spec.accept(deck[i], deck[j])) continue;
        }
        const c1 = deck[i], c2 = deck[j];
        swapIn(k, i); swapIn(k + 1, deck.indexOf(c2, k + 1));
        oppCards[o][0] = c1; oppCards[o][1] = c2; k += 2; ok = true;
        break;
      }
    }
    if (!ok) continue;
    for (let b = 0; b < need; b++) {
      swapIn(k, k + Math.floor(rng() * (n - k)));
      h7[hero.length + board.length + b] = deck[k]; k++;
    }
    const hv = evalHand(h7);
    let best = hv, ties = 1, heroBest = true;
    for (const [c1, c2] of oppCards) {
      o7[0] = c1; o7[1] = c2;
      for (let b = 2; b < 7; b++) o7[b] = h7[b];
      const v = evalHand(o7);
      if (v > best) { best = v; heroBest = false; ties = 1; }
      else if (v === best) ties++;
    }
    if (heroBest) share += 1 / ties;
    done++;
  }
  return done ? share / done : 0;
}
