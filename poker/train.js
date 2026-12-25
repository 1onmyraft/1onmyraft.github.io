"use strict";
// Train tab: four short drills. fold (which hands to play), raised (facing a raise), tilt (the same decision under
// pressure), spots (written $1/$2 decisions), and table (preflop spots dealt from the practice table).

const Train = (() => {
  const { FORMATS, TYPE_LABEL, Game, botParams, botAction, fitMix, pickType, hud, adviseFor, amt, reraiseTo } = Engine;
  const TABS = { fold: "1. Fold or play", raised: "2. Someone raised", tilt: "3. Tilt test", spots: "4. Live spots", table: "5. Full preflop" };
  const WORD = { fold: "Fold", play: "Play", call: "Call", raise: "Re-raise" };
  let tab = "fold", inited = false, timer = 0;

  // ---------- charts ----------
  // Fold-or-play uses the tight no-ante opening charts: a hand outside the button's chart is folded from every seat.
  // Raised and tilt use one simple chart that ignores position.
  const OPEN_SEATS = ["EP", "HJ", "CO", "BTN"];
  const VS_RAISE = { raise: parseRange("QQ+, AKs, AKo"), call: parseRange("JJ-22, AQs-ATs, KQs, KJs, QJs, JTs, AQo") };
  const VS_RAISE_OK = { JJ: "raise", AQs: "raise" };      // re-raising these is fine too
  const BIG_OFFSUIT = parseRange("AJo, ATo, KQo, KJo, KTo, QJo, QTo, JTo");
  const PLAYABLE = OPEN_RANGES.std.BTN;
  const answerFor = (t, c) => t === "fold" ? (PLAYABLE.has(c) ? "play" : "fold") : VS_RAISE.raise.has(c) ? "raise" : VS_RAISE.call.has(c) ? "call" : "fold";
  // Hands that look playable: an ace or king, two cards ten or higher, or suited. Folding these is the hard part.
  const tempting = c => c.length === 2 || "AK".includes(c[0]) || "TJQKA".includes(c[1]) || c[2] === "s";

  function whyFold(c, raised) {
    const hi = c[0], suited = c[2] === "s", gap = RANKS.indexOf(c[0]) - RANKS.indexOf(c[1]);
    if (raised && BIG_OFFSUIT.has(c)) return `${c} looks strong, but it's a trap. Players who raise often hold AK, AQ, KQ or AJ, so when you hit top pair they have a better kicker. This is the hand that costs beginners the most money.`;
    if (!raised && BIG_OFFSUIT.has(c)) return `Two big cards, but offsuit and not quite good enough. When it makes a pair, a better hand often has the same pair with a bigger kicker.`;
    const name = { A: "ace", K: "king", Q: "queen", J: "jack" }[hi], an = hi === "A" ? "an" : "a";
    if (name && !(suited && gap <= 2)) return `${an === "an" ? "An" : "A"} ${name} with a weak kicker. When you pair your ${name}, ${raised ? "the raiser" : "anyone who calls"} often has ${an} ${name} with a better kicker${suited ? ". Being suited barely helps: you make a flush only about 1 time in 16" : ""}.`;
    if (suited && gap <= 2) return `Suited cards that look fun, but they need a straight or flush, which rarely comes${raised ? ". Calling raises with them loses money over time" : ""}.`;
    if (suited) return `Being suited doesn't save it: you make a flush only about 1 time in 16, and the cards are too weak otherwise.`;
    return `Weak cards with nothing to build on. Fold without thinking.`;
  }

  function whyChart(t, c) {
    const best = answerFor(t, c);
    if (best === "fold") return whyFold(c, t !== "fold");
    if (t === "fold") {
      const seats = OPEN_SEATS.filter(s => OPEN_RANGES.std[s].has(c));
      if (seats[0] === "EP") return `A strong hand: raise it from any seat when everyone has folded to you.`;
      if (seats.includes("CO")) seats.push("SB");
      const list = seats.length > 1 ? `${seats.slice(0, -1).join(", ")} or ${seats.at(-1)}` : seats[0];
      return `Playable, but only from the ${list} when everyone folds to you. From earlier seats it's still a fold, because more players are left to act behind you.`;
    }
    if (best === "raise") return `${c} is one of the best starting hands. Re-raise to about 3 times their raise, so more money goes in while you're ahead.`;
    if (c.length === 2) return c === "JJ" || c === "TT"
      ? `Strong, but not strong enough to re-raise every raiser. Call and see a flop, and be careful if an ace, king or queen comes.${c === "JJ" ? " Re-raising is fine too." : ""}`
      : `Call to try to make a set (three of a kind), which happens about 1 flop in 8. If you miss and they bet, you can usually fold.`;
    return `Good enough to call, not to re-raise.${c === "AQs" ? " Re-raising is fine too." : ""} If you hit top pair and they keep betting big, slow down.`;
  }

  // ---------- shared state ----------
  const KEY = "hudTrainer.basics.v1";
  const saved = Object.assign({ missed: {}, feelings: {} }, JSON.parse(localStorage.getItem(KEY) || "null"));
  saved.feelings ||= {};
  const save = () => localStorage.setItem(KEY, JSON.stringify(saved));
  const q = { hand: null, cards: null, story: null, feeling: null, spot: null, order: [], g: null, acts: null, adv: null, answer: null, streak: 0 };
  const GOAL = { fold: [100, 95], raised: [100, 90], tilt: [60, 95], spots: [40, 85], table: [100, 80] };

  function record(name, r) { Recent.add(name, r !== "bad"); q.streak = r === "bad" ? 0 : q.streak + 1; }

  function deal(cls) {
    const hi = RANKS.indexOf(cls[0]), lo = RANKS.indexOf(cls[1]), s1 = rnd(0, 3), s2 = cls[2] === "s" ? s1 : (s1 + rnd(1, 3)) % 4;
    return [hi * 4 + s1, lo * 4 + s2];
  }

  async function next() {
    clearTimeout(timer);
    Object.assign(q, { answer: null, story: null, feeling: null });
    if (tab === "spots") {
      if (!q.order.length) q.order = LIVE_SPOTS.map((_, i) => i).sort(() => Math.random() - 0.5);
      q.spot = LIVE_SPOTS[q.order.pop()];
    } else if (tab === "table") {
      const at = tab;
      await ensureCalib("live", $("tBody"));
      if (tab !== at) return;
      Object.assign(q, tableSpot());
      q.adv = adviseFor(q.g, 0);
    } else {
      const r = Math.random(), want = tab === "fold" ? (r < 0.6 ? "fold" : "play") : tab === "tilt" ? (r < 0.72 ? "fold" : r < 0.9 ? "call" : "raise") : r < 0.55 ? "fold" : r < 0.85 ? "call" : "raise";
      const pool = CLASSES.filter(c => answerFor(tab, c) === want), w = pool.map(c => want === "fold" && tempting(c) ? (tab === "tilt" ? 2 : 4) : 1);
      let x = Math.random() * w.reduce((a, b) => a + b, 0), hand = pool[0];
      for (let k = 0; k < pool.length; k++) if ((x -= w[k]) <= 0) { hand = pool[k]; break; }
      q.hand = hand; q.cards = deal(hand);
      if (tab === "tilt") { q.feeling = pick(Object.keys(TILT_STORIES)); q.story = pick(TILT_STORIES[q.feeling].lines); }
    }
    render();
  }

  function answer(choice) {
    if (q.answer) return;
    let r;
    if (tab === "spots") r = choice === q.spot.ans ? "good" : "bad";
    else if (tab === "table") r = choice === q.adv.best ? "good" : q.adv.ok.includes(choice) ? "ok" : "bad";
    else {
      const best = answerFor(tab, q.hand);
      r = choice === best ? "good" : tab !== "fold" && VS_RAISE_OK[q.hand] === choice ? "ok" : "bad";
      if (r === "bad") saved.missed[q.hand] = (saved.missed[q.hand] || 0) + 1;
      if (tab === "tilt") { const f = saved.feelings[q.feeling] ||= { n: 0, bad: 0 }; f.n++; if (r === "bad") f.bad++; }
      save();
    }
    q.answer = { choice, r };
    record(tab, r);
    render();
    if (r === "good" && (tab === "fold" || tab === "raised" || tab === "tilt")) { const t = tab; timer = setTimeout(() => { if (tab === t && view === "train") next(); }, 1100); }
  }

  // ---------- full preflop: a hand from the $1/$2 table where someone raised and you act next ----------
  function tableSpot() {
    const f = FORMATS.live, mix = fitMix("live").mix, rng = Math.random;
    for (;;) {
      const seats = [{ name: "Hero", type: "hero", hero: true }];
      for (let k = 1; k < f.n; k++) { const type = pickType(mix, rng); seats.push({ name: "P" + k, type, hero: false, params: botParams(type, true) }); }
      const g = new Game(f, seats, rng), acts = [];
      g.start();
      if (prePct(...g.ps[0].hole) > 0.45 && rng() > 0.2) continue;
      let i;
      while ((i = g.actor()) > 0) acts.push({ i, kind: g.act(i, botAction(g, i)), to: g.ps[i].contrib });
      if (i !== 0 || g.raises !== 1 || g.ps.some(p => p.allin) || !g.legal(0).canRaise) continue;
      return { g, acts };
    }
  }

  // ---------- rendering ----------
  const RESULT = { good: "Correct", ok: "OK", bad: "Wrong" };
  const btn = (v, label, key) => `<button data-a="${v}"${q.answer ? " disabled" : ""}${q.answer?.choice === v ? ' class="picked"' : ""}>${label}${key ? ` <span class="sub">${key}</span>` : ""}</button>`;
  const feedback = (best, why) => !q.answer ? "" : `<div class="hint ${q.answer.r}"><span class="badge ${q.answer.r}">${RESULT[q.answer.r]}</span>${q.answer.r === "good" ? "" : ` Best: <b>${best}</b><br>`} ${esc(why)}</div>
    <div class="actions"><button class="primary" id="qNext">Next ⏎</button></div>`;

  function progress() {
    const [n, goal] = GOAL[tab], s = Recent.score(tab, n), done = s.n >= n && s.pct >= goal;
    return `<div class="goal"><div class="goalbar"><i style="width:${Math.min(100, 100 * s.n / n)}%"${done ? ' class="done"' : ""}></i></div>
      <span>${done ? "Goal met" : `Goal: ${goal}% over ${n}`} · you: <b>${s.n ? s.pct + "%" : "–"}</b> over ${s.n} · streak ${q.streak}</span></div>`;
  }

  function render() {
    let html;
    if (tab === "spots") {
      const s = q.spot;
      html = `<div class="topic">${s.topic}</div>
        <div class="cards-row"><div><div class="lab">Your hand</div><div class="cards">${s.hero.split(" ").map(c => cardHTML(c, "lg")).join("")}</div></div>
          ${s.board ? `<div><div class="lab">Board</div><div class="cards">${s.board.split(" ").map(c => cardHTML(c, "lg")).join("")}</div></div>` : ""}</div>
        <p class="story">${esc(s.story)}</p>
        <div class="opts">${s.options.map((o, i) => `<button class="opt${q.answer ? (i === s.ans ? " right" : i === q.answer.choice ? " wrong" : "") : ""}" data-a="${i}"${q.answer ? " disabled" : ""}><kbd>${i + 1}</kbd>${esc(o)}</button>`).join("")}</div>
        ${feedback(s.options[s.ans], s.why)}`;
    } else if (tab === "table") {
      const g = q.g, L = g.legal(0), $$ = c => amt(g.fmt, c), p = g.ps[0];
      const verb = a => a.kind === "call" ? (a.to > g.fmt.bb ? `calls ${$$(a.to)}` : "limps") : `raises to ${$$(a.to)}`;
      const folds = q.acts.filter(a => a.kind === "fold").length, left = g.ps.filter((_, j) => j > 0 && !q.acts.some(a => a.i === j)).length;
      html = `<div class="cards-row"><div class="cards">${p.hole.map(c => cardHTML(cardStr(c), "lg")).join("")}</div>
          <div><div class="seatname">You're in the ${g.pos(0)}</div><div class="sub">Pot ${$$(g.pot())} · ${$$(L.toCall)} to call · everyone has $200</div></div></div>
        <table class="acts">${q.acts.filter(a => a.kind !== "fold").map(a => `<tr><td><b>${g.pos(a.i)}</b></td><td>${TYPE_LABEL[g.ps[a.i].type]}</td><td><b>${verb(a)}</b></td></tr>`).join("")}</table>
        <div class="sub">${folds} folded · ${left} still to act after you</div>
        <div class="actions big">${btn("fold", "Fold", "F")}${btn("call", `Call ${$$(L.toCall)}`, "C")}${btn("raise", `Re-raise to ${$$(Math.min(reraiseTo(g), L.maxTo))}`, "R")}</div>
        ${feedback(WORD[q.adv.best], q.adv.why)}`;
    } else {
      const title = tab === "fold" ? "Everyone folded to you. Fold or play?" : tab === "raised" ? "Someone raised before you." : "A player raises to $12 in front of you.";
      const f = Object.entries(saved.feelings).filter(([, v]) => v.n >= 5).sort((a, b) => b[1].bad / b[1].n - a[1].bad / a[1].n), missed = Object.entries(saved.missed).sort((a, b) => b[1] - a[1]).slice(0, 8);
      html = `${tab === "tilt" ? `<p class="story mood">${esc(q.story)}</p>` : ""}<div class="ask">${title}</div>
        <div class="cards-row center">${q.cards.map(c => cardHTML(cardStr(c), "xl")).join("")}</div>
        <div class="actions big center">${tab === "fold" ? btn("fold", "Fold", "F") + btn("play", "Play", "P") : btn("fold", "Fold", "F") + btn("call", "Call", "C") + btn("raise", "Re-raise", "R")}</div>
        ${feedback(WORD[answerFor(tab, q.hand)], whyChart(tab, q.hand))}
        <details class="more"><summary>The chart${missed.length ? " and your trouble hands" : ""}</summary>
          <p>${tab === "fold" ? `About ${Math.round(100 * (1 - handShare(PLAYABLE)))}% of hands are folds from every seat. Play these at most: ${OPEN_RANGE_TEXT.std.BTN}.`
            : `<b>Re-raise</b> AA, KK, QQ, AK. <b>Call</b> 22–JJ, AQs–ATs, KQs, KJs, QJs, JTs, AQo. <b>Fold everything else</b>, including AJo, KQo, KJo and small suited aces.`}</p>
          ${missed.length ? `<p>Missed most: ${missed.map(([c, n]) => `<b>${c}</b> ${n}×`).join(" · ")}</p>` : ""}</details>
        ${tab === "tilt" && f.length ? `<table class="acts"><tr><th>Situation</th><th class="n">Hands</th><th class="n">Wrong</th></tr>${f.map(([k, v]) => `<tr><td>${TILT_STORIES[k].label}</td><td class="n">${v.n}</td><td class="n ${v.bad ? "down" : ""}">${Math.round(100 * v.bad / v.n)}%</td></tr>`).join("")}</table>` : ""}`;
    }
    $("tBody").innerHTML = `<div class="card-box narrow">${progress()}${html}</div>`;
    $("tBody").querySelectorAll("button[data-a]").forEach(b => b.onclick = () => answer(tab === "spots" ? +b.dataset.a : b.dataset.a));
    if ($("qNext")) $("qNext").onclick = next;
  }

  function open(t) {
    if (TABS[t]) tab = t;
    q.streak = 0;
    $("tTabs").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.t === tab));
    next();
  }

  document.addEventListener("keydown", e => {
    if (view !== "train" || e.target.matches("input, select, textarea") || e.metaKey || e.ctrlKey || e.repeat) return;
    if (e.key === "Enter") { if (q.answer) { e.preventDefault(); next(); } return; }
    if (q.answer) return;
    const k = e.key.toLowerCase();
    if (tab === "spots") { const n = +k; if (n >= 1 && n <= q.spot.options.length) answer(n - 1); return; }
    if (tab === "table" && !q.adv) return;
    const c = tab === "fold" ? { f: "fold", p: "play" }[k] : { f: "fold", c: "call", r: "raise" }[k];
    if (c) answer(c);
  });

  return {
    GOAL,
    show(t) {
      if (!inited) {
        inited = true;
        $("trainView").innerHTML = `<div class="seg" id="tTabs">${Object.entries(TABS).map(([k, v]) => `<button data-t="${k}">${v}</button>`).join("")}</div><div id="tBody"></div>`;
        $("tTabs").querySelectorAll("button").forEach(b => b.onclick = () => open(b.dataset.t));
        open(t || tab);
      } else if (t && t !== tab) open(t);
      else if (q.answer) next();
    },
  };
})();
