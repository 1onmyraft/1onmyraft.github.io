"use strict";
// Game engine without any page code: table formats, no-limit hold'em rules, bots modelled on player types,
// and the coach that rates decisions. Uses poker.js and stats.js (plus HH, the loaded hand history, if any).

const Engine = (() => {
  // Money is in integer cents. unit: smallest chip in play. rake(pot) is only charged when there's a flop.
  // live: Red Hawk's $1/$2 game. Its posted rules (Oct 2026): 10% rake up to $6 from pots over $9, no flop no drop;
  // buy-in $50-$200. The $2 jackpot drop comes from a June 2026 review; taking it from pots of $20+ is an assumption.
  const FORMATS = {
    live: { key: "live", live: true, label: "Live $1/$2 (Red Hawk rules)", n: 9, sb: 100, bb: 200, ante: 0, unit: 100, openBb: 5,
      minBuy: 5000, maxBuy: 20000, stakes: "₮1/₮2", calibHands: 1000,
      rake: pot => (pot > 900 ? Math.min(600, Math.floor(pot / 1000) * 100) : 0) + (pot >= 2000 ? 200 : 0) },
    ante: { key: "ante", label: "Online ₮0.10 with antes (CoinPoker)", n: 7, sb: 10, bb: 10, ante: 10, unit: 1, openBb: 3,
      minBuy: 400, maxBuy: 1000, stakes: "₮0.10/₮0.10/₮0.10", calibHands: 1500, rake: pot => Math.floor(pot * 0.05) },
    std: { key: "std", label: "Online ₮0.05/₮0.10, no ante", n: 7, sb: 5, bb: 10, ante: 0, unit: 1, openBb: 3,
      minBuy: 400, maxBuy: 1000, stakes: "₮0.05/₮0.10", calibHands: 1500, rake: pot => Math.floor(pot * 0.05) },
  };
  const STACK_BB = 100;
  const POS_BY_SIZE = { 7: ["BTN", "SB", "BB", "EP", "EP", "HJ", "CO"], 9: ["BTN", "SB", "BB", "EP", "EP", "EP", "EP", "HJ", "CO"] };
  const TYPE_LABEL = { station: "Calling station", nit: "Nit", maniac: "Maniac", tag: "Solid regular", weakTight: "Weak-tight",
    lag: "Loose-aggressive", stealer: "Wide stealer" };
  const TYPES = Object.keys(TYPE_LABEL);
  // Used when no hand history is loaded: a typical low-stakes mix.
  const DEFAULT_MIX = { station: 0.3, weakTight: 0.15, nit: 0.15, tag: 0.15, lag: 0.08, maniac: 0.05, stealer: 0.12 };
  // Live $1/$2 is mostly players who limp and call. An estimate from low-stakes strategy sources, not measured data.
  const LIVE_MIX = { station: 0.45, weakTight: 0.18, nit: 0.12, tag: 0.07, lag: 0.08, maniac: 0.07, stealer: 0.03 };

  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const tm = c => "₮" + (c / 100).toFixed(2);
  const P100 = x => Math.round(100 * x) + "%";
  // Amounts as players say them: dollars at a live table, big blinds online.
  const usd = c => "$" + (c % 100 ? (c / 100).toFixed(2) : (c / 100).toLocaleString("en-US"));
  const amt = (f, c) => f.live ? usd(c) : `${+(c / f.bb).toFixed(1)}bb`;
  // Standard sizes: open 3bb online or $10 live, plus 1bb per limper; re-raise to 3x, plus one more raise per caller.
  const openTo = g => (g.fmt.openBb + g.limpers) * g.fmt.bb;
  const reraiseTo = g => g.cur * (3 + (g.street === "pre" ? g.ps.filter((p, j) => j !== g.pfAggressor && !p.folded && p.pre === "call" && p.contrib === g.cur).length : 0));

  // ---------- bot model ----------
  // Policy knobs come from the middle of each archetype's stat ranges (ARCH on the trainer page).
  function botParams(type, live = false) {
    const r = ARCH[type], mid = k => (r[k][0] + r[k][1]) / 200;
    const p = { vpip: mid("vpip"), pfr: mid("pfr"), threeBet: mid("threeBet"), f3b: mid("f3b"), cbet: mid("cbet"),
      fcb: mid("fcb"), steal: mid("steal"), cr: mid("cr"), wtsd: mid("wtsd") };
    const ratio = p.pfr / p.vpip;
    p.stick = (p.wtsd - 0.3) * 1.0;                   // equity they pretend to have when deciding to call
    p.bluff = clamp(ratio * 0.35 * Math.min(1, p.vpip / 0.3), 0.04, 0.45);
    p.agg = clamp(0.45 + ratio * 0.5, 0.45, 0.95);
    p.shove = clamp(p.vpip - 0.3, 0.03, 0.35);         // chance a 3-bet is an all-in instead
    p.vSize = clamp(0.45 + p.pfr, 0.5, 0.9);
    p.bSize = clamp(0.5 + p.bluff, 0.6, 1.0);
    p.open = Math.round((2.5 + p.pfr * 3) * 2) / 2;
    if (live) {                                       // live players see more flops, re-raise less and bluff less
      p.live = true;
      p.vpip = Math.min(0.62, p.vpip * 1.25);
      p.threeBet *= 0.5; p.bluff *= 0.5; p.cr *= 0.6;
      p.shove = type === "maniac" ? 0.08 : 0.01;
      p.open = 5 + Math.round(p.pfr * 5);
    }
    return p;
  }

  function openSize(g, P) {
    if (P.live) return P.open + Math.floor(g.rng() * 3);      // $10-$20
    const pool = HH?.px?.opens?.filter(x => x >= 2 && x <= 12);
    return pool?.length && g.rng() < 0.5 ? pool[Math.floor(g.rng() * pool.length)] : P.open;
  }

  // ---------- table engine ----------
  // With persistStacks, stacks carry over between hands (the live table); otherwise everyone restarts each hand
  // with 100bb (calibration and simulations). Uneven stacks are handled with side pots.
  class Game {
    // deckRng shuffles the cards; rng drives the bots' choices. Keeping them apart lets tests replay identical deals.
    constructor(fmt, seats, rng, deckRng = rng, { persistStacks = false } = {}) {
      this.fmt = fmt; this.seats = seats; this.rng = rng; this.deckRng = deckRng; this.persistStacks = persistStacks;
      this.n = fmt.n; this.btn = Math.floor(rng() * this.n); this.handNo = 0; this.idBase = Date.now() % 1e9 * 100;
      this.seen = {};                                       // stats of what each bot has done at this table
    }
    offset(i) { return (i - this.btn + this.n) % this.n; }
    pos(i) { return POS_BY_SIZE[this.n][this.offset(i)]; }
    actOrder(i) { return (this.offset(i) + this.n - 1) % this.n; }   // after the flop: SB first, BTN last
    preOrder(i) { return (this.offset(i) + this.n - 3) % this.n; }   // before the flop: EP first, BB last
    pot() { return this.ps.reduce((s, p) => s + p.total, 0); }
    live() { return this.ps.filter(p => !p.folded); }
    canAct(i) { const p = this.ps[i]; return !p.folded && !p.allin; }
    say(s) { this.log.push(s); }
    put(p, amt, live) {
      amt = Math.min(amt, p.stack);
      p.stack -= amt; p.total += amt;
      if (live) p.contrib += amt;
      if (p.stack === 0) p.allin = true;
      return amt;
    }

    start() {
      const f = this.fmt, N = this.n, z = n => String(n).padStart(2, "0"), d = new Date(), rng = this.deckRng;
      this.handNo++;
      this.btn = (this.btn + 1) % N;
      const deck = [...Array(52).keys()];
      for (let i = 51; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
      Object.assign(this, { deck, board: [], street: "pre", log: [], over: false, raises: 0, openRaiser: -1, pfAggressor: -1,
        limpers: 0, firstBetter: -1, lastAgg: -1 });
      this.ps = this.seats.map(s => ({ ...s, stack: this.persistStacks ? s.stack : STACK_BB * f.bb, hole: [deck.pop(), deck.pop()], folded: false, allin: false,
        contrib: 0, total: 0, checked: false, agg: 0, rz: 0, big: false, mayRaise: true, pre: null, preRaiseN: 0, last: "", won: 0, shown: false }));
      this.say(`CoinPoker Hand #${this.idBase + this.handNo}: NLH (${f.stakes}) ${d.getFullYear()}/${z(d.getMonth() + 1)}/${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())} PDT`);
      this.say(`Table 'Practice' ${N}-max Seat #${this.btn + 1} is the button`);
      this.ps.forEach((p, i) => this.say(`Seat ${i + 1}: ${p.name} (${tm(p.stack)} in chips)`));
      if (f.ante) for (const p of this.ps) { this.put(p, f.ante, false); this.say(`${p.name}: posts ante ${tm(f.ante)}`); }
      const sb = this.ps[(this.btn + 1) % N], bb = this.ps[(this.btn + 2) % N];
      this.put(sb, f.sb, true); this.say(`${sb.name}: posts small blind ${tm(f.sb)}`);
      this.put(bb, f.bb, true); this.say(`${bb.name}: posts big blind ${tm(f.bb)}`);
      this.say("*** HOLE CARDS ***");
      for (const p of this.ps) this.say(`Dealt to ${p.name}${p.hero ? ` [${p.hole.map(cardStr).join(" ")}]` : ""}`);
      this.cur = f.bb; this.minRaise = f.bb;
      this.need = new Set(this.ps.map((_, i) => i));
      this.next = (this.btn + 3) % N;
    }

    // Next player to act, or -1 when the betting round (or hand) is finished.
    actor() {
      if (this.over || this.live().length <= 1) return -1;
      for (let k = 0; k < this.n; k++) {
        const i = (this.next + k) % this.n;
        if (this.need.has(i) && this.canAct(i)) return i;
      }
      return -1;
    }

    legal(i) {
      const p = this.ps[i], maxTo = p.contrib + p.stack;
      const toCall = Math.min(this.cur - p.contrib, p.stack);
      const others = this.ps.some((q, j) => j !== i && this.canAct(j));
      const minTo = Math.min(maxTo, this.cur === 0 ? this.fmt.bb : this.cur + this.minRaise);
      return { toCall, minTo, maxTo, canRaise: maxTo > this.cur && others && p.mayRaise };
    }

    // a: { type: "fold" | "check" | "call" | "raise", to } (to = total put in on this street)
    act(i, a) {
      const p = this.ps[i], before = this.cur, potBefore = this.pot();
      let kind = a.type;
      if (kind === "check" && this.cur > p.contrib) kind = "call";
      if (kind === "call" && this.cur === p.contrib) kind = "check";
      if (kind === "fold") { p.folded = true; p.last = "Fold"; this.say(`${p.name}: folds`); }
      else if (kind === "check") { p.checked = true; p.last = "Check"; this.say(`${p.name}: checks`); }
      else if (kind === "call") {
        const amt = this.put(p, this.cur - p.contrib, true);
        p.last = p.allin ? "All-in" : "Call";
        this.say(p.allin ? `${p.name}: ALLIN ${tm(amt)}` : `${p.name}: calls ${tm(amt)}`);
      } else {
        const lo = Math.min(p.contrib + p.stack, this.cur === 0 ? this.fmt.bb : this.cur + this.minRaise);
        const to = clamp(Math.round(a.to / this.fmt.unit) * this.fmt.unit, lo, p.contrib + p.stack), add = to - p.contrib;
        this.put(p, add, true);
        if (p.allin) this.say(`${p.name}: ALLIN ${tm(add)}`);
        else if (this.cur === 0) this.say(`${p.name}: bets ${tm(add)}`);
        else this.say(`${p.name}: raises ${tm(to - this.cur)} to ${tm(to)}`);
        if (to > this.cur) {
          // A short all-in (less than a full raise) doesn't reopen the betting for players who already acted.
          if (to - this.cur >= this.minRaise) { this.minRaise = to - this.cur; for (const q of this.ps) q.mayRaise = true; }
          this.cur = to;
          this.need = new Set(this.ps.map((_, j) => j).filter(j => j !== i && this.canAct(j)));
          this.lastAgg = i;
          if (this.street === "pre") {
            this.raises++;
            if (this.raises === 1) this.openRaiser = i;
            this.pfAggressor = i; p.pre = "raise"; p.preRaiseN = this.raises;
          } else {
            p.agg++;
            if (before > 0) p.rz++;
            p.big = this.street !== "flop" && add >= 0.75 * potBefore;
            if (this.firstBetter < 0) this.firstBetter = i;
          }
          kind = before === 0 ? "bet" : "raise";
          p.last = p.allin ? "All-in" : before === 0 ? "Bet" : "Raise";
        } else { kind = "call"; p.last = "All-in"; }
      }
      if (this.street === "pre") {
        if (kind === "call") { if (p.pre !== "raise") p.pre = "call"; if (this.raises === 0) this.limpers++; }
        if (kind === "check") p.pre ??= "check";
      }
      p.mayRaise = false;
      this.need.delete(i);
      this.next = (i + 1) % this.n;
      return kind;
    }

    endStreet() {
      const order = this.ps.map((_, i) => i).sort((a, b) => this.ps[b].contrib - this.ps[a].contrib);
      const top = this.ps[order[0]], diff = top.contrib - this.ps[order[1]].contrib;
      if (diff > 0) {
        top.stack += diff; top.contrib -= diff; top.total -= diff;
        if (top.stack > 0) top.allin = false;
        this.say(`${top.name}: RETURN ${tm(diff)}`);
      }
      for (const p of this.ps) { p.contrib = 0; p.checked = false; p.mayRaise = true; }
      if (this.live().length <= 1 || this.street === "river") return this.finish();
      const next = { pre: "flop", flop: "turn", turn: "river" }[this.street], old = this.board.map(cardStr).join(" ");
      this.street = next; this.firstBetter = -1; this.lastAgg = -1;
      if (next === "flop") {
        this.board.push(this.deck.pop(), this.deck.pop(), this.deck.pop());
        this.say(`*** FLOP *** [${this.board.map(cardStr).join(" ")}]`);
      } else {
        this.board.push(this.deck.pop());
        this.say(`*** ${next.toUpperCase()} *** [${old}] [${cardStr(this.board.at(-1))}]`);
      }
      this.cur = 0; this.minRaise = this.fmt.bb;
      const actors = this.ps.map((_, i) => i).filter(i => this.canAct(i));
      this.need = new Set(actors.length >= 2 ? actors : []);
      this.next = (this.btn + 1) % this.n;
      for (const p of this.ps) if (!p.folded && !p.allin) p.last = "";
    }

    finish() {
      const live = this.live(), pot = this.pot();
      const rake = this.board.length >= 3 ? this.fmt.rake(pot) : 0, unit = this.fmt.unit;   // no flop, no rake
      this.say("*** SHOWDOWN ***");
      const val = new Map();
      if (live.length > 1) for (const p of live) {
        const v = evalHand([...p.hole, ...this.board]);
        val.set(p, v); p.shown = true; p.handName = HAND_NAMES[handCategory(v)];
        this.say(`${p.name}: shows [${p.hole.map(cardStr).join(" ")}] (${p.handName})`);
      }
      // Main pot and side pots: each layer of contributions goes to the best hand among the players who paid into it.
      const levels = [...new Set(this.ps.map(p => p.total))].filter(x => x > 0).sort((a, b) => a - b);
      const pots = [];
      let prev = 0;
      for (const lv of levels) {
        const amount = this.ps.reduce((s, p) => s + Math.max(0, Math.min(p.total, lv) - prev), 0);
        const elig = live.filter(p => p.total >= lv);
        // Layers with the same eligible players (eligibility only shrinks) are one pot; a layer nobody live paid into is dead money.
        if (!pots.length) pots.push({ amount, elig: elig.length ? elig : live });
        else if (!elig.length || elig.length === pots.at(-1).elig.length) pots.at(-1).amount += amount;
        else pots.push({ amount, elig });
        prev = lv;
      }
      let rakeLeft = rake;
      pots.forEach((pt, k) => { const r = k === pots.length - 1 ? Math.min(rakeLeft, pt.amount) : Math.floor(rake * pt.amount / pot / unit) * unit; pt.amount -= r; rakeLeft -= r; });
      this.rake = rake - rakeLeft;
      for (const pt of pots) {
        let winners = pt.elig;
        if (winners.length > 1) { const best = Math.max(...winners.map(p => val.get(p))); winners = winners.filter(p => val.get(p) === best); }
        const share = Math.floor(pt.amount / winners.length / unit) * unit;
        let extra = pt.amount - share * winners.length;
        for (const w of winners) {
          const amt = share + extra; extra = 0;
          w.won += amt; w.stack += amt;
          this.say(`${w.name} collected ${tm(amt)} from pot`);
        }
      }
      this.say("*** SUMMARY ***");
      this.say(`Total pot ${tm(pot)} | Rake ${tm(this.rake)}`);
      if (this.board.length) this.say(`Board [ ${this.board.map(cardStr).join(" ")} ]`);
      this.over = true;
      this.winners = live.filter(p => p.won > 0);
      if (this.persistStacks) this.ps.forEach((p, i) => { this.seats[i].stack = p.stack; });
    }
  }

  // ---------- bot decisions ----------
  function botAction(g, i) {
    const p = g.ps[i], P = p.params, L = g.legal(i), rng = g.rng, pos = g.pos(i), bb = g.fmt.bb, pot = g.pot();
    const call = { type: L.toCall > 0 ? "call" : "check" };
    const fold = L.toCall > 0 ? { type: "fold" } : { type: "check" };
    const allIn = L.canRaise ? { type: "raise", to: L.maxTo } : call;
    const raiseTo = to => !L.canRaise ? call : { type: "raise", to: to >= L.maxTo * 0.8 ? L.maxTo : Math.max(L.minTo, Math.round(to)) };

    if (g.street === "pre") {
      const pc = prePct(p.hole[0], p.hole[1]);
      const posAdj = { EP: 0.95, HJ: 1.1, CO: 1.3, BTN: 1.55, SB: 1.15, BB: 1.1 }[pos];
      const facingAllin = g.ps.some((q, j) => j !== i && !q.folded && q.allin);
      if (L.toCall > 0 && (facingAllin || L.toCall >= p.stack * 0.5)) {
        const callT = clamp(0.05 + Math.max(0, P.stick) * 0.4 + (P.vpip > 0.45 ? 0.04 : 0), 0.04, 0.2);
        return pc <= callT ? call : fold;
      }
      if (g.raises === 0) {
        const steal = ["CO", "BTN", "SB"].includes(pos) && g.limpers === 0;
        const raiseT = steal ? P.steal * (pos === "BTN" ? 1.15 : 0.9) : P.pfr * posAdj;
        if (pc <= raiseT) return raiseTo((openSize(g, P) + g.limpers) * bb);
        if (pc <= P.vpip * posAdj) return call;            // limp (or check in the big blind)
        return fold;
      }
      if (g.raises === 1) {
        if (pc <= P.threeBet * (pos === "SB" || pos === "BB" ? 1.1 : 1)) return rng() < P.shove ? allIn : raiseTo(g.cur * 3.2);
        const callT = P.vpip * (pos === "BB" ? 0.8 : 0.55) * (1 + Math.max(-0.5, P.stick));
        return pc <= callT ? call : fold;
      }
      if (g.openRaiser === i) {                           // facing a 3-bet after opening
        if (pc > P.pfr * (1 - P.f3b)) return fold;
        return pc <= 0.025 ? allIn : call;
      }
      return pc <= 0.03 ? (pc <= 0.012 ? allIn : call) : fold;
    }

    const opps = g.ps.map((_, j) => j).filter(j => j !== i && !g.ps[j].folded), nOpp = opps.length;
    const facing = L.toCall > 0 ? g.lastAgg : -1;
    // A bettor usually has a pair or a draw; everyone else could hold anything.
    const valueBiased = keep => (a, b) => { const hs = holeStrength([a, b], g.board); return hs.made >= 1 || hs.draw || rng() < keep; };
    const keep = (g.ps[facing]?.rz ? 0.6 : 1) * { flop: 0.25, turn: 0.18, river: 0.12 }[g.street];
    const specs = opps.map(j => j === facing ? { accept: valueBiased(keep) } : {});
    const eq = equity(p.hole, g.board, specs, 160, rng);
    const strongT = clamp(1.8 / (nOpp + 1), 0.45, 0.7), medT = clamp(1.2 / (nOpp + 1), 0.3, 0.55);
    const isPfa = g.pfAggressor === i, last = [...g.need].every(j => j === i);
    const betPot = frac => raiseTo(Math.round(frac * pot));
    // Live players bet big and raise late streets with strong hands, rarely as a bluff.
    const lateT = P.live && g.street !== "flop" ? Math.max(strongT, 0.8) : strongT;
    const valueSize = P.live && eq >= 0.8 ? 1 : P.vSize, bluffSize = P.live ? 0.5 : P.bSize;
    if (L.toCall === 0) {
      if (eq >= strongT) {
        if (!last && rng() < P.cr * 2) return call;                       // check, planning to check-raise
        return rng() < P.agg + 0.1 ? betPot(valueSize) : call;
      }
      if (g.street === "flop" && isPfa) {                              // c-bet frequency lands near the C-BET stat
        const q = clamp((P.cbet - 0.6) / 0.4, 0, 1) + (eq >= medT ? 0.2 : 0);
        return rng() < q ? betPot(eq >= medT ? 0.5 : 0.33) : call;
      }
      if (eq >= medT) return rng() < P.agg * 0.7 ? betPot(0.5) : call;
      // When everyone has checked to them, most players take a stab at the pot.
      if (nOpp <= 2 && rng() < (last ? (P.live ? 0.1 : 0.2) + P.bluff * 1.5 : P.bluff * 0.7)) return betPot(bluffSize);
      return call;
    }
    const need = L.toCall / (pot + L.toCall);
    if (eq >= lateT && rng() < (p.checked ? 0.5 + P.cr * 2 : P.agg * 0.45)) return raiseTo(g.cur * 3);
    if (p.checked && nOpp === 1 && rng() < P.cr * 0.3) return raiseTo(g.cur * 3);                  // check-raise bluff
    const cbetFaced = g.street === "flop" && facing === g.pfAggressor && g.firstBetter === facing;
    if (cbetFaced && eq < strongT && rng() < Math.min(1, P.fcb / 0.85)) return fold;
    const bigCall = L.toCall >= p.stack * 0.6;
    return eq + P.stick * (bigCall ? 0.5 : 1) >= need * (nOpp > 1 ? 1.15 : 1) + (bigCall ? 0.05 : 0.06) ? call : fold;
  }

  // ---------- calibration: what the HUD shows for each bot type ----------
  function addCounts(target, key, f) {
    const c = target[key] ||= emptyCounts();
    for (const k of COUNT_KEYS) c[k] += f[k] || 0;
  }

  // Bots play each other once per format so the stats the coach uses show how they really play.
  const calibs = {}, pending = {};
  async function runCalibration(fmtKey, onProgress) {
    const key = `hudTrainer.calib.v3.${fmtKey}`, fmt = FORMATS[fmtKey];
    const cached = JSON.parse(localStorage.getItem(key) || "null");
    if (cached) return cached;
    // A 9-seat table has more seats than types, so the two most common live types sit twice.
    const lineup = [...TYPES, "station", "weakTight"].slice(0, fmt.n);
    const seats = lineup.map((t, k) => ({ name: `${t}~${k}`, type: t, hero: false, params: botParams(t, fmt.live) }));
    const g = new Game(fmt, seats, mulberry32(20261108));
    const counts = {};
    for (let h = 0; h < fmt.calibHands; h++) {
      g.start();
      while (!g.over) { const i = g.actor(); if (i < 0) g.endStreet(); else g.act(i, botAction(g, i)); }
      for (const [n, f] of Object.entries(analyzeHand(g.log.join("\n"), true).counts)) addCounts(counts, n.split("~")[0], f);
      if (h % 20 === 19) { onProgress((h + 1) / fmt.calibHands); await sleep(0); }
    }
    localStorage.removeItem(`hudTrainer.calib.v2.${fmtKey}`);
    localStorage.setItem(key, JSON.stringify(counts));
    return counts;
  }
  async function calibrate(fmtKey, onProgress = () => {}) {
    pending[fmtKey] ||= runCalibration(fmtKey, onProgress);
    return calibs[fmtKey] = await pending[fmtKey];
  }

  // Stats for seat j: the bot type's calibrated stats plus what it has done at this table.
  function hud(g, j) {
    const p = g.ps[j], c = emptyCounts();
    for (const src of [calibs[g.fmt.key][p.type], g.seen[p.name]]) if (src) for (const k of COUNT_KEYS) c[k] += src[k];
    return toStats(c);
  }

  function pickType(mix, rng) {
    let r = rng() * Object.values(mix).reduce((a, b) => a + b, 0);
    for (const [t, w] of Object.entries(mix)) { r -= w; if (r <= 0) return t; }
    return TYPES[0];
  }

  // Mix of bot types whose average stats best match your pool (least squares on the simplex).
  function fitMix(fmtKey) {
    if (FORMATS[fmtKey].live) return { mix: LIVE_MIX, fromPool: false };
    if (!HH) return { mix: DEFAULT_MIX, fromPool: false };
    const calib = calibs[fmtKey];
    const target = toStats(HH.pool), keys = ["vpip", "pfr", "threeBet", "cbet", "fcb", "wtsd", "steal"];
    if (keys.some(k => target[k] == null)) return { mix: DEFAULT_MIX, fromPool: false };
    const X = TYPES.map(t => { const s = toStats(calib[t]); return keys.map(k => s[k] ?? 0); });
    const y = keys.map(k => target[k]);
    let w = TYPES.map(() => 1 / TYPES.length);
    const project = v => {   // Euclidean projection onto the probability simplex
      const u = [...v].sort((a, b) => b - a);
      let css = 0, theta = 0;
      for (let k = 0; k < u.length; k++) { css += u[k]; const t = (css - 1) / (k + 1); if (u[k] - t > 0) theta = t; }
      return v.map(x => Math.max(0, x - theta));
    };
    for (let it = 0; it < 3000; it++) {
      const pred = keys.map((_, j) => w.reduce((s, wi, i) => s + wi * X[i][j], 0));
      const grad = w.map((_, i) => keys.reduce((s, _k, j) => s + 2 * (pred[j] - y[j]) * X[i][j], 0));
      w = project(w.map((wi, i) => wi - 3e-6 * grad[i]));
    }
    return { mix: Object.fromEntries(TYPES.map((t, i) => [t, w[i]])), fromPool: true };
  }

  // ---------- coach ----------
  const WIDER = { EP: "HJ", HJ: "CO", CO: "BTN", SB: "BTN" };
  const PREMIUM = parseRange("QQ+, AKs, AKo");
  const BLUFF3 = parseRange("A5s-A2s, KQs");
  // How much of its raw equity a hand realises after calling a raise, and the margin a call needs. Chosen by
  // simulation: on 30,000 identical deals against pool-matched bots, following the coach with these values won
  // +17 ± 14 bb/100 (the solid-regular bot in the same seat: -18 ± 11); looser values (0.9/0.8/0.7) did worse.
  const TUNE = { realIP: 0.6, realBB: 0.5, realOOP: 0.4, margin: 0.05 };
  // Equity alone can make junk like 86o look callable against a very loose raiser. Only hands that play well after
  // the flop may call a raise; the big blind gets a discount, so it may call with a few more.
  const CALL_RAISE = parseRange("22+, A2s+, K9s+, Q9s+, J9s+, T8s+, 97s+, 86s+, 75s+, 65s, 54s, ATo+, KJo+, QJo");
  const CALL_RAISE_BB = new Set([...CALL_RAISE, ...parseRange("K5s+, Q8s, J8s, T7s, 96s, 85s, 74s, 64s, 53s, A7o+, K9o+, QTo+, J9o+, T9o, 98o")]);

  function bluffiness(s) {
    const vpip = s.vpip ?? 25, ratio = (s.pfr ?? 15) / Math.max(vpip, 1);
    return clamp(0.05 + ratio * 0.25 * Math.min(1, vpip / 30) + ((s.cr ?? 8) - 5) / 100 + ((s.cbet ?? 55) - 55) / 200, 0.05, 0.55);
  }

  // Which hands a villain could hold, given their stats and what they've done this hand.
  function rangeAccept(g, j) {
    const q = g.ps[j], s = hud(g, j);
    const top = q.pre === "raise"
      ? (q.preRaiseN >= 2 ? Math.max(0.03, (s.threeBet ?? 8) / 100) : Math.max(0.05, (s.pfr ?? 15) / 100 * 1.15))
      : q.pre === "call" ? Math.max(0.1, (s.vpip ?? 30) / 100) : 1;
    const bl = bluffiness(s), board = g.board.slice();
    return (c1, c2) => {
      if (prePct(c1, c2) > top) return false;
      if (!q.agg) return true;
      const hs = holeStrength([c1, c2], board);
      // Each extra bet narrows the range: 1 bet = pair or draw, 2 = top pair+ or a draw, 3+ = top pair+, raise = two pair+.
      // Live, a pot-sized turn or river bet means about the same as a raise.
      const strong = q.rz || (g.fmt.live && q.big);
      const ok = strong ? hs.made >= 2 : q.agg >= 3 ? hs.topPair : q.agg === 2 ? hs.topPair || (hs.draw && board.length < 5) : hs.made >= 1 || hs.draw;
      if (ok) return true;
      return Math.random() < bl ** q.agg * (g.fmt.live && strong ? 0.4 : 1);
    };
  }

  function rangeText(g, j) {
    const q = g.ps[j], s = hud(g, j);
    const pre = q.pre === "raise"
      ? (q.preRaiseN >= 2 ? `3-bet before the flop (about their top ${Math.max(3, s.threeBet ?? 8)}% of hands)`
        : `raised before the flop (about their top ${Math.round(Math.max(5, (s.pfr ?? 15) * 1.15))}%)`)
      : q.pre === "call" ? `called before the flop (about their top ${Math.max(10, s.vpip ?? 30)}%)`
        : g.pos(j) === "BB" ? "checked their big blind (any two cards)" : "saw the flop for free (any two cards)";
    const bigLive = g.fmt.live && q.big;
    const means = q.rz || bigLive ? "two pair or better" : q.agg >= 3 ? "top pair or better" : q.agg === 2 ? "top pair or better, or a draw" : "a pair or a draw";
    const post = q.agg ? ` and has bet or raised ${q.agg === 1 ? "once" : q.agg + " times"} since${bigLive ? " with a big size" : ""}, which usually means ${means}` +
      (bluffiness(s) >= 0.3 ? ", though this player bluffs a lot" : "") : "";
    return `${g.pos(j)} ${pre}${post}.`;
  }

  // Folding is never better than a free check, and calling nothing is a check.
  function adviseFor(g, i) {
    const adv = advise(g, i);
    if (g.legal(i).toCall === 0) {
      if (adv.best === "fold") { adv.best = "check"; adv.why = adv.why.replace(/ Fold\.$/, " Checking is free, so check."); }
      if (adv.best === "call") adv.best = "check";
      adv.ok = adv.ok.map(a => a === "fold" || a === "call" ? "check" : a).filter((a, k, all) => a !== adv.best && all.indexOf(a) === k);
    }
    return adv;
  }

  // Live $1/$2, someone has raised. Chart-based: strong hands re-raise, hands that can win a big pot call when it's
  // cheap relative to the stacks, everything else folds. The simple chart in the "Someone raised" drill is the core of it.
  const LIVE_CALL = parseRange("JJ, TT, AQs-ATs, KQs, KJs, QJs, JTs, AQo");
  const LIVE_CALL_CHEAP = parseRange("99-22, A9s-A2s, KTs, QTs, T9s, 98s, 87s, 76s, 65s");
  const LIVE_CALL_BB = parseRange("A9s-A6s, K9s, Q9s, J9s, AJo, KQo");
  const LIVE_CALL_LOOSE = parseRange("AJo, ATo, KQo, A9s, A8s, KTs, QTs");
  function adviseLiveRaise(g, i, A) {
    const p = g.ps[i], L = g.legal(i), pos = g.pos(i), cls = handClass(p.hole[0], p.hole[1]), j = g.pfAggressor, $$ = c => amt(g.fmt, c);
    const s = hud(g, j), loose = (s.pfr ?? 10) >= 20, tight = (s.pfr ?? 10) <= 8, rp = `The raiser (${g.pos(j)})`;
    const callers = g.ps.filter((q, k) => k !== i && k !== j && !q.folded && q.pre === "call" && q.contrib === g.cur).length;
    const behind = Math.min(p.stack, g.ps[j].stack + L.toCall), depth = behind / L.toCall;
    const ip = pos !== "SB" && pos !== "BB" && g.actOrder(i) > g.actOrder(j), to = $$(Math.min(reraiseTo(g), L.maxTo)), price = $$(L.toCall);
    const who = loose ? `${rp} raises a lot, so they can be weak.` : tight ? `${rp} hardly ever raises, so believe them: it's a big pair or AK most of the time.` : `${rp} usually has a real hand.`;
    if (g.raises >= 2) {
      if (cls === "AA" || cls === "KK") return A("raise", ["call"], `Someone re-raised, and live that means a premium hand. ${cls} is still ahead of almost all of them. Raise again to about ${to}.`);
      if (cls === "QQ" || cls === "AKs" || cls === "AKo") return A("call", ["raise", "fold"], `A live re-raise is nearly always TT+ or AQ+. ${cls} is good enough to see a flop, but it's no longer a clear favourite.`);
      if ((cls === "JJ" || cls === "TT") && depth >= 15) return A("call", ["fold"], `Against a live re-raise you're mostly hoping to flop a set. Stacks are deep enough (${Math.round(depth)}x the price) to try once.`);
      return A("fold", [], `Live players very rarely re-raise as a bluff: expect TT+ or AQ+. ${cls} is behind that whole range. Fold.`);
    }
    if (PREMIUM.has(cls)) return L.canRaise ? A("raise", ["call"], `${who} ${cls} is one of the best hands. Re-raise to about ${to}: live players call re-raises with worse hands, so this is where the money is.`) : A("call", [], `${cls} is one of the best hands. Call.`);
    if (loose && L.canRaise && (cls === "JJ" || cls === "TT" || cls === "AQs")) return A("raise", ["call"], `${who} ${cls} is well ahead of that range. Re-raise to about ${to} for value.`);
    if (LIVE_CALL.has(cls)) {
      if (tight && cls === "AQo") return A("fold", ["call"], `${who} AQo is behind AK and every big pair, and those are most of what they have. Fold.`);
      if (cls.length === 3 && cls !== "AQs" && cls !== "AQo" && depth < 8) return A("fold", ["call"], `${cls} needs room to win a big pot, and there's only ${Math.round(depth)}x the call left to play for. Fold.`);
      return A("call", cls === "JJ" || cls === "AQs" ? ["raise"] : [], `${who} ${cls} is good enough to call ${price}, not to re-raise. If you flop one pair and they keep betting big, slow down.`);
    }
    if (loose && ip && LIVE_CALL_LOOSE.has(cls)) return A("call", ["fold"], `${who} Against this player only, and with position, ${cls} is good enough to call ${price}. Fold it against anyone else.`);
    if (LIVE_CALL_CHEAP.has(cls)) {
      const pair = cls.length === 2;
      if (pair && depth >= 15) return A("call", ["fold"], `Set-mining: you flop three of a kind about 1 time in 8. With ${Math.round(depth)}x the price left behind, hitting pays for the misses. Call ${price}, and give up if you miss.`);
      if (!pair && ip && callers >= 1 && depth >= 15) return A("call", ["fold"], `Cheap, in position and several players in: ${cls} can make a straight or flush and win a big pot. Call ${price}, and give up if you miss.`);
      return A("fold", [], pair ? `A small pair needs about 15x the price behind to profit from flopping a set. Here it's ${Math.round(depth)}x. Fold.`
        : `${cls} only makes money when it's cheap, you act last and several players are in. That's not this spot. Fold.`);
    }
    if (pos === "BB" && LIVE_CALL_BB.has(cls) && !tight && L.toCall <= 6 * g.fmt.bb) return A("call", ["fold"], `You already have ${$$(g.fmt.bb)} in, so ${price} more is a fair price with ${cls} against this raiser. Folding is fine too.`);
    return A("fold", [], `${who} ${cls} is ${"AKQ".includes(cls[0]) ? loose ? "easy to beat: when you hit your pair, someone often has the same pair with a better kicker" : "a trap here: when you hit your pair, they often have the same pair with a better kicker, or a bigger pair" : "too weak to pay a raise with"}. Fold.`);
  }

  function advise(g, i) {
    const p = g.ps[i], L = g.legal(i), pot = g.pot(), pos = g.pos(i), live = g.fmt.live, $$ = c => amt(g.fmt, c);
    const cls = handClass(p.hole[0], p.hole[1]);
    const A = (best, ok, why, extra = {}) => ({ best, ok, why, ...extra });
    const opps = g.ps.map((_, j) => j).filter(j => j !== i && !g.ps[j].folded);

    if (g.street === "pre") {
      const facingAllin = g.raises > 0 && L.toCall > 0 && (L.toCall >= p.stack || opps.some(j => g.ps[j].allin));
      if (facingAllin) {
        const j = g.pfAggressor, s = hud(g, j), stat = g.raises >= 2 ? s.threeBet : s.pfr;
        const top = clamp((stat ?? 10) / 100 * 1.2, 0.03, 0.35);
        const eq = equity(p.hole, [], [{ accept: (a, b) => prePct(a, b) <= top }], 1500);
        const need = L.toCall / (pot + L.toCall) + 0.02;
        const why = `${g.pos(j)}'s all-in range is about their top ${Math.round(100 * top)}% of hands (${g.raises >= 2 ? "3-Bet" : "PFR"} ${stat ?? "?"}%). ` +
          `${cls} has about ${P100(eq)} against it. Calling ${$$(L.toCall)} to win ${$$(pot)} needs about ${P100(need)} (rake included).`;
        if (eq >= need + 0.03) return A("call", [], why + " Call.");
        if (eq >= need - 0.03) return A("call", ["fold"], why + " It's close: either is fine.");
        return A("fold", [], why + " Fold.");
      }
      const behind = g.n - 1 - g.preOrder(i), RFI = OPEN_RANGES[g.fmt.ante ? "ante" : "std"];
      if (g.raises === 0) {
        const n = g.limpers, size = $$(openTo(g)), limpTxt = n ? `${n} player${n === 1 ? "" : "s"} limped in front of you.` : "Nobody raised.";
        if (pos === "BB") {
          if (ISO_RAISE.has(cls)) return A("raise", ["check"], `${limpTxt} ${cls} is strong enough to raise to about ${$$(openTo(g) + g.fmt.bb)} and play a bigger pot with the best hand.`);
          return A("check", [], `${limpTxt} ${cls} isn't strong enough to raise from the big blind, where you act first after the flop. Check and see the flop for free.`);
        }
        if (!n) {
          const anteNote = g.fmt.ante ? " With everyone's ante in, the pot is already worth stealing, so ranges here are wider than at no-ante tables." : "";
          if (RFI[pos].has(cls)) return A("raise", [], `${cls} is in the ${pos} opening range. Raise to about ${size}. Raising, not limping, wins the pot more often and builds it when you have a good hand.${anteNote}`);
          const wider = WIDER[pos] && RFI[WIDER[pos]].has(cls);
          return A("fold", wider ? ["raise"] : [], `${cls} is not in the ${pos} opening range${wider ? ` (it is from the ${WIDER[pos]}, so raising is borderline)` : ""}. ${behind} player${behind === 1 ? "" : "s"} still act after you. Fold.`);
        }
        // Limpers in front: raise strong hands, limp behind with hands that win big multiway pots, fold the rest.
        const late = pos === "CO" || pos === "BTN", opens = RFI[pos].has(cls);
        if (ISO_RAISE.has(cls)) return A("raise", [], `${limpTxt} ${cls} is strong enough to raise over them. Raise to about ${size} (${$$(g.fmt.openBb * g.fmt.bb)} plus ${$$(g.fmt.bb)} per limper). Limpers usually hold weak hands, so you either win the pot now or play it with the best hand.`);
        if (n === 1 && late && opens) return A("raise", [LIMP_BEHIND.has(cls) ? "call" : "fold"], `${limpTxt} From the ${pos}, raising ${cls} to about ${size} isolates them: you'll usually play the pot one-on-one, in position, against a weak hand.`);
        if (LIMP_BEHIND.has(cls)) return A("call", late && opens ? ["raise", "fold"] : ["fold"], `${limpTxt} ${cls} isn't strong enough to raise into a pot that will probably go multiway, but it does well in a cheap multiway pot: make a set, straight or flush and you can win a big pot. ${L.toCall ? `Call ${$$(L.toCall)} (limp behind)` : "Check"} and give up if you miss the flop.`);
        return A("fold", [], `${limpTxt} Limped pots usually end up multiway, and ${cls} plays badly against several opponents: when it pairs, someone often has a better kicker.${opens ? " You'd open it if they had folded, but not into limpers." : ""} Fold.`);
      }

      // Facing a raise or re-raise: equity against the aggressor's range (plus anyone who already
      // called), discounted for position, compared with the price of calling.
      if (live) return adviseLiveRaise(g, i, A);
      const j = g.pfAggressor, s = hud(g, j), rp = g.pos(j), reraise = g.raises >= 2;
      const ip = pos !== "SB" && pos !== "BB" && g.actOrder(i) > g.actOrder(j);
      const top = reraise ? clamp((s.threeBet ?? 8) / 100 * 1.1, 0.03, 0.3) : clamp((s.pfr ?? 15) / 100 * 1.15, 0.05, 0.5);
      const callers = opps.filter(k => k !== j && g.ps[k].pre);
      const specs = [{ accept: (a, b) => prePct(a, b) <= top },
        ...callers.map(k => { const v = Math.max(0.1, (hud(g, k).vpip ?? 30) / 100); return { accept: (a, b) => prePct(a, b) <= v }; })];
      const eq = equity(p.hole, [], specs, 800), real = ip ? TUNE.realIP : pos === "BB" ? TUNE.realBB : TUNE.realOOP;
      const need = L.toCall / (pot + L.toCall);
      const statTxt = reraise ? `${rp} re-raised; their 3-Bet is ${s.threeBet ?? "?"}% (about their top ${P100(top)} of hands).`
        : `The raiser (${rp}) has PFR ${s.pfr ?? "?"}% (about their top ${P100(top)} of hands) and Fold to 3-Bet ${s.f3b ?? "?"}%.`;
      const where = ip ? "In position" : pos === "BB" ? "From the big blind" : "Out of position";
      const eqTxt = `${cls} has about ${P100(eq)} equity against ${callers.length ? "them and the callers" : "that range"}. ${where} you often won't get to showdown, so count it as roughly ${P100(eq * real)}. Calling ${$$(L.toCall)} to win ${$$(pot)} needs ${P100(need)}.`;
      if (L.canRaise && (PREMIUM.has(cls) || (!callers.length && eq >= 0.6)))
        return A("raise", ["call"], `${statTxt} ${eqTxt} You're well ahead: re-raise to about ${$$(reraiseTo(g))} for value.`);
      if (L.canRaise && !reraise && !callers.length && BLUFF3.has(cls) && (s.f3b ?? 0) >= 55)
        return A("raise", eq * real >= need ? ["call", "fold"] : ["fold"], `${statTxt} They fold ${s.f3b}% to 3-bets, so a re-raise with ${cls} wins the pot straight away more often than not, and the hand plays well when called.`);
      if (!(pos === "BB" ? CALL_RAISE_BB : CALL_RAISE).has(cls))
        return A("fold", [], `${statTxt} ${cls} is too weak to call a raise with, even against a loose player: it rarely makes a hand you can bet, and when it pairs you're often behind. Fold.`);
      if (eq * real >= need + TUNE.margin) return A("call", [], `${statTxt} ${eqTxt} Call.`);
      if (eq * real >= need - 0.02) return A("call", ["fold"], `${statTxt} ${eqTxt} It's close: either is fine.`);
      return A("fold", [], `${statTxt} ${eqTxt} Fold.`);
    }

    // After the flop: equity against each opponent's likely range.
    const eq = equity(p.hole, g.board, opps.map(j => ({ accept: rangeAccept(g, j) })), 1500);
    const nOpp = opps.length;
    const main = L.toCall > 0 && g.lastAgg >= 0 ? g.lastAgg : opps[0];
    const s = hud(g, main), rangeTxt = rangeText(g, main) + (nOpp > 1 ? ` (${nOpp} opponents in the pot.)` : "");
    if (L.toCall > 0) {
      const need = L.toCall / (pot + L.toCall);
      const base = `${rangeTxt} You have about ${P100(eq)} against that. Calling ${$$(L.toCall)} to win ${$$(pot)} needs ${P100(need)}.`;
      if (eq >= Math.max(need + 0.25, 0.65) && L.canRaise) return A("raise", ["call"], base + " You're well ahead: raise for value.", { eq, need });
      if (eq >= need + 0.03) return A("call", [], base + " Call.", { eq, need });
      if (eq >= need - 0.04) return A("call", ["fold"], base + " It's close: either is fine.", { eq, need });
      return A("fold", [], base + " Fold.", { eq, need });
    }
    // Thresholds scale with the number of opponents: in a 4-way pot a fair share is only 25%.
    const fair = 1 / (nOpp + 1), isPfa = g.pfAggressor === i;
    const valueT = nOpp === 1 ? 0.6 : Math.max(0.45, fair * 1.8), showdownT = nOpp === 1 ? 0.35 : Math.max(0.22, fair * 1.05);
    if (eq >= valueT)
      return A("bet", eq >= 0.85 ? ["check"] : [], `${rangeTxt} You have about ${P100(eq)}, so worse hands will call you. Bet ${live ? "⅔ of the pot or more: live players call big bets with weak pairs" : "½–¾ of the pot for value"}.`, { eq });
    if (eq >= showdownT) {
      const cbetOk = g.street === "flop" && isPfa && nOpp === 1 && (s.fcb ?? 0) >= 50;
      return A("check", cbetOk ? ["bet"] : [], `${rangeTxt} You have about ${P100(eq)}: enough to win at showdown sometimes, not enough to bet for value. Check.` +
        (cbetOk ? ` A small c-bet is also fine: they fold ${s.fcb}% to c-bets.` : ""), { eq });
    }
    const cbetSpot = g.street === "flop" && isPfa;
    const foldy = nOpp === 1 && ((cbetSpot && (s.fcb ?? 0) >= 55) || (s.wtsd ?? 30) <= 24);
    if (foldy) return A("bet", ["check"], `${rangeTxt} You have only ${P100(eq)}, so checking rarely wins. But this player folds a lot (${cbetSpot ? `Fold to C-Bet ${s.fcb}%` : `WTSD ${s.wtsd}%`}): bluff${cbetSpot ? " with a c-bet" : ", and bet big (¾ pot or more)"}.`, { eq, bluff: true });
    return A("check", [], `${rangeTxt} You have only ${P100(eq)}${nOpp > 1 ? " in a multiway pot, where bluffs rarely work" : `, and this player doesn't fold much (WTSD ${s.wtsd ?? "?"}%, Fold to C-Bet ${s.fcb ?? "?"}%)`}. Check and give up unless you improve.`, { eq });
  }

  return { FORMATS, TYPES, TYPE_LABEL, Game, botParams, botAction, calibrate, fitMix, pickType, addCounts, hud, adviseFor,
    clamp, sleep, usd, amt, openTo, reraiseTo, ready: k => !!calibs[k] };
})();

