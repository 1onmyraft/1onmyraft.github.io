"use strict";
// Table tab: a practice table with a saved bankroll, a coach, and guards against the ways money is lost to tilt.
// One buy-in per session, a brake before trash hands, and a record of how you play when ahead, stuck or annoyed.

// Shows progress in `el` while the bots for a format are being set up (a few seconds, once per browser).
async function ensureCalib(fmtKey, el) {
  if (!Engine.ready(fmtKey)) el.innerHTML = `<div class="card-box">Setting up the players… <b class="calibPct">0%</b><div class="sub">Only needed once.</div></div>`;
  await Engine.calibrate(fmtKey, f => document.querySelectorAll(".calibPct").forEach(b => { b.textContent = Math.round(100 * f) + "%"; }));
}

const Table = (() => {
  const { FORMATS, TYPE_LABEL, Game, botParams, botAction, fitMix, pickType, addCounts, hud, adviseFor, clamp, sleep, usd, amt, openTo, reraiseTo } = Engine;
  const ACTION_WORD = { fold: "Fold", check: "Check", call: "Call", bet: "Bet", raise: "Raise" };
  const RATING = { good: "Good", ok: "OK", bad: "Mistake" };
  const TYPE_TIP = {
    station: "Calls almost anything and rarely raises. Never bluff them. Bet your good hands big. If they suddenly raise, they have it.",
    nit: "Only plays strong hands. Fold when they bet big; take the small pots they give up.",
    weakTight: "Plays few hands and gives up easily. One bet on the flop often wins it. Believe their raises.",
    tag: "Plays properly. Stay out of their way without a strong hand and look for softer players.",
    lag: "Raises often with weaker hands. Call or re-raise with strong hands and let them bet for you.",
    maniac: "Raises and bets wildly. Don't fight back with junk. Wait for a real hand, then let them pay you.",
    stealer: "Raises a lot from late seats. Re-raise strong hands; don't call with weak ones.",
  };
  const MOODS = { level: "About even", ahead: "Up $100+", stuck: "Down $100+", burned: "Just lost a big pot" };
  const MOOD_LINE = {
    level: "",
    ahead: "You're ahead. This is where good nights go wrong: a win makes a bad hand feel playable. The cards don't know you're winning.",
    stuck: "You're down. A bad hand won't win it back, it just makes the hole deeper.",
    burned: "You just lost a big pot. The urge to play right now is the tilt.",
  };
  const MOOD_BB = 50, BIG_LOSS_BB = 40, BURN_HANDS = 6, WIN_PROMPT_BB = 100, LOCK_BB = 75, ONLINE_STOP_BUYINS = 3, BRAKE_MS = 4000;

  // ---------- state ----------
  const S = { fmtKey: "live", mix: null, game: null, runId: 0, waiting: false, advice: null, hintShown: false, showTypes: true, autoHint: false,
    brake: true, pending: null, decisions: [], news: "", handStart: 0, lastNet: 0, mood: "level", handHint: false, inited: false };
  const fmt = () => FORMATS[S.fmtKey];
  const $$ = c => amt(fmt(), c);
  const cash = c => fmt().live ? usd(c) : "₮" + (c / 100).toFixed(2);
  const signedCash = c => (c < 0 ? "-" : c > 0 ? "+" : "") + cash(Math.abs(c));
  const cls = c => c < 0 ? "down" : c > 0 ? "up" : "";

  // Live and online practice bankrolls are kept apart, each saved in this browser.
  const bankKey = () => fmt().live ? "hudTrainer.bank.live.v1" : "hudTrainer.bank.v1";
  let bank = null;
  const saveBank = () => localStorage.setItem(bankKey(), JSON.stringify(bank));
  const emptyMood = () => ({ hands: 0, junk: 0, dec: 0, bad: 0 });
  function loadBank() {
    bank = JSON.parse(localStorage.getItem(bankKey()) || "null");
    if (!bank) return;
    bank.moods ??= {};
    for (const m in MOODS) bank.moods[m] ??= emptyMood();
    bank.brakes ??= { shown: 0, heeded: 0 };
    if (bank.tableStack > 0) bank.session ??= newSession(bank.balance + bank.tableStack);
  }
  const newSession = start => ({ fmtKey: S.fmtKey, start, peak: 0, asked: false, hands: 0, good: 0, ok: 0, bad: 0, lastBig: -99, mistakes: [], over: null });
  const stackNow = () => S.game?.ps ? S.game.ps[0].stack : S.game ? S.game.seats[0].stack : bank.tableStack;
  const sessionNet = () => bank.balance + stackNow() - bank.session.start;

  // ---------- session flow ----------
  function sitDown(amount) {
    bank.session = newSession(bank.balance);
    bank.balance -= amount; bank.tableStack = amount; bank.target = amount;
    saveBank();
    newTable();
  }

  // Why the session has to end now, or null. Checked between hands.
  function endReason() {
    const net = sessionNet(), bb = fmt().bb, ss = bank.session;
    if (stackNow() <= 0 && (fmt().live || bank.balance < fmt().minBuy)) return "bust";
    if (!fmt().live && net <= -ONLINE_STOP_BUYINS * fmt().maxBuy) return "stop";
    if (ss.peak >= LOCK_BB * bb && net <= ss.peak / 2) return "giveback";
    return null;
  }

  function endSession(reason) {
    if (S.game?.ps && !S.game.over) return;
    bank.balance += stackNow(); bank.tableStack = 0;
    bank.session.over = reason;
    bank.session.net = bank.balance - bank.session.start;
    saveBank();
    S.runId++; S.game = null;
    renderReview();
  }

  function rebuy() {                                      // online only: live practice is one buy-in per session
    const hero = S.game.seats[0], add = Math.min(bank.target - hero.stack, bank.balance);
    if (add <= 0) return;
    bank.balance -= add; hero.stack += add; S.game.ps[0].stack = hero.stack; bank.tableStack = hero.stack;
    saveBank();
  }

  // ---------- lobby ----------
  function sparkline(hist, start, w = 320, h = 60) {
    const pts = hist.slice(-300);
    if (pts.length < 2) return "";
    const lo = Math.min(start, ...pts), hi = Math.max(start, ...pts), span = hi - lo || 1;
    const y = v => (h - 3 - (v - lo) / span * (h - 6)).toFixed(1), x = i => (i / (pts.length - 1) * w).toFixed(1);
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="max-width:100%"><title>Bankroll over your last ${pts.length - 1} hands (dashed: what you started with)</title>
      <line x1="0" x2="${w}" y1="${y(start)}" y2="${y(start)}" stroke="var(--muted)" stroke-dasharray="3 3"/>
      <polyline points="${pts.map((v, i) => `${x(i)},${y(v)}`).join(" ")}" fill="none" stroke="${pts.at(-1) >= start ? "var(--green)" : "var(--red)"}" stroke-width="1.6"/></svg>`;
  }

  const gameSelect = () => `<label class="field">Game <select id="tFmt">${Object.values(FORMATS).map(f => `<option value="${f.key}"${f.key === S.fmtKey ? " selected" : ""}>${f.label}</option>`).join("")}</select></label>`;
  const bindGameSelect = () => { $("tFmt").onchange = e => { S.fmtKey = e.target.value; open(); }; };

  function renderLobby() {
    const f = fmt(), el = $("tableView");
    if (!bank) {
      el.innerHTML = `<div class="card-box narrow"><h2>Practice table</h2>${gameSelect()}
        <p>Practice chips, not real money. Your balance carries over between sessions like a real bankroll. How many ${cash(f.maxBuy)} buy-ins do you want to start with?</p>
        <div class="actions">${[10, 20, 30].map(n => `<button data-amt="${n * f.maxBuy}"${n === 20 ? ' class="primary"' : ""}>${n} buy-ins · ${cash(n * f.maxBuy)}</button>`).join("")}</div></div>`;
      bindGameSelect();
      el.querySelectorAll("button[data-amt]").forEach(b => b.onclick = () => {
        const a = +b.dataset.amt;
        bank = { start: a, balance: a, tableStack: 0, hands: 0, history: [a], heroCounts: {}, created: Date.now() };
        saveBank(); loadBank(); renderLobby();
      });
      return;
    }
    const all = bank.balance - bank.start, max = Math.min(f.maxBuy, bank.balance), broke = bank.balance < f.minBuy;
    const rules = f.live
      ? [`One buy-in. When it's gone, the session is over. No rebuys.`, `Once you're up ${cash(LOCK_BB * f.bb)} or more, giving back half of your best result ends the session.`,
        `Every bad-hand urge gets a ${BRAKE_MS / 1000}-second pause.`]
      : [`Lose ${ONLINE_STOP_BUYINS} buy-ins and the session is over.`, `Once you're up ${LOCK_BB}bb or more, giving back half of your best result ends the session.`];
    el.innerHTML = `<div class="card-box narrow"><h2>Practice table</h2>${gameSelect()}
      <div class="bigstat">${cash(bank.balance)} <span class="${cls(all)}">${signedCash(all)}</span></div>
      <div class="sub">${(bank.balance / f.maxBuy).toFixed(1)} buy-ins · ${bank.hands} hands played · started with ${cash(bank.start)}</div>
      ${sparkline(bank.history, bank.start)}
      ${broke ? `<p>Your practice bankroll is gone. With real money this is where it ends.</p>`
        : `<h3>Table rules</h3><ul class="plainlist">${rules.map(r => `<li>${r}</li>`).join("")}</ul>
        <div class="actions"><label class="field">Buy-in ${f.live ? "$" : "₮"}<input id="tBuy" type="number" min="${f.minBuy / 100}" max="${max / 100}" step="${f.live ? 10 : 1}" value="${max / 100}"></label>
          <button class="primary" id="tSit">Sit down</button></div>`}
      ${moodHTML()}
      <button class="linkbtn" id="tReset">Start a new practice bankroll</button></div>`;
    bindGameSelect();
    if (!broke) $("tSit").onclick = () => sitDown(clamp(Math.round((+$("tBuy").value || max / 100) * 100 / f.unit) * f.unit, f.minBuy, max));
    $("tReset").onclick = () => {
      if (!broke && !confirm("Start a new practice bankroll? Your balance, graph and tilt record will be cleared.")) return;
      localStorage.removeItem(bankKey()); bank = null; renderLobby();
    };
  }

  // How often you play hands you should fold, split by how the session is going.
  function moodHTML() {
    const rows = Object.entries(MOODS).map(([k, label]) => [k, label, bank.moods[k]]).filter(([, , m]) => m.hands);
    if (!rows.length) return "";
    const rate = m => 100 * m.junk / m.hands, base = bank.moods.level;
    const worst = rows.filter(([k, , m]) => k !== "level" && m.hands >= 20 && base.hands >= 20 && rate(m) > rate(base) + 3).sort((a, b) => rate(b[2]) - rate(a[2]))[0];
    return `<h3>Your tilt record</h3><table><tr><th>When you're…</th><th class="n">Hands</th><th class="n">Trash hands played</th><th class="n">Mistakes</th></tr>
      ${rows.map(([, label, m]) => `<tr><td>${label}</td><td class="n">${m.hands}</td><td class="n ${m.junk ? "down" : ""}">${rate(m).toFixed(1)}%</td><td class="n">${m.dec ? Math.round(100 * m.bad / m.dec) : 0}%</td></tr>`).join("")}</table>
      <div class="sub">${worst ? `<b class="down">You play worse when ${{ ahead: "you're ahead", stuck: "you're down", burned: "you've just lost a big pot" }[worst[0]]}.</b> ` : ""}Brake: stopped you ${bank.brakes.heeded} of ${bank.brakes.shown} times.</div>`;
  }

  // ---------- after a session ----------
  function renderReview() {
    const ss = bank.session, n = ss.good + ss.ok + ss.bad, junk = ss.mistakes.filter(m => m.junk).length;
    const cost = [...new Map(ss.mistakes.map(m => [m.hand, m.handNet ?? 0])).values()].reduce((a, b) => a + Math.min(0, b), 0);
    const head = { bust: "Buy-in gone. Session over.", stop: "Stop-loss reached. Session over.", giveback: "You gave back half your win. Session over.", left: "Session finished." }[ss.over];
    const verdict = !ss.mistakes.length ? "No mistakes. Whatever the result, that's how to play."
      : cost < 0 ? `The hands where you made a mistake cost you <b class="down">${cash(-cost)}</b>. ${ss.net < 0 && -cost >= -ss.net ? "Without them you'd have finished even or better." : "The rest is normal luck."}`
      : "Your mistakes didn't cost you this time. That's luck, and it runs out.";
    $("tableView").innerHTML = `<div class="card-box narrow"><h2>${head}</h2>
      <div class="bigstat"><span class="${cls(ss.net)}">${signedCash(ss.net)}</span></div>
      <div class="sub">${ss.hands} hand${ss.hands === 1 ? "" : "s"}${fmt().live ? ` (about ${(ss.hands / 27).toFixed(1)} hours live)` : ""} · best point ${signedCash(ss.peak)} · ${n ? Math.round(100 * (ss.good + ss.ok / 2) / n) : 100}% decision score</div>
      <p style="margin-top:12px">${verdict}</p>
      ${ss.mistakes.length ? `<h3>Mistakes (${ss.mistakes.length}${junk ? `, ${junk} trash hand${junk > 1 ? "s" : ""}` : ""})</h3>` +
        [...ss.mistakes].sort((a, b) => b.put - a.put).slice(0, 8).map(m => `<details class="dec"><summary>${m.cards.map(c => cardHTML(c, "xs")).join("")} ${m.street}: ${m.did}${m.put ? ` ${cash(m.put)}` : ""}, better: <b>${m.best}</b>${m.mood !== "level" ? ` <span class="tagm">${MOODS[m.mood]}</span>` : ""}</summary><div class="sub">${esc(m.why)}</div></details>`).join("") : ""}
      <div class="actions"><button class="primary" id="rDone">Done</button>${junk ? `<button id="rTilt">Practise folding: tilt test</button>` : ""}</div></div>`;
    const close = () => { bank.session = null; saveBank(); };
    $("rDone").onclick = () => { close(); renderLobby(); };
    if (junk) $("rTilt").onclick = () => { close(); renderLobby(); showView("train", "tilt"); };
  }

  // ---------- table ----------
  async function newTable() {
    S.runId++;
    const id = S.runId, f = fmt();
    await ensureCalib(f.key, $("tableView"));
    if (id !== S.runId) return;
    S.mix = fitMix(f.key).mix;
    const rng = mulberry32(Date.now() % 2 ** 31), seats = [{ name: "Hero", type: "hero", hero: true, stack: bank.tableStack }];
    for (let k = 1; k < f.n; k++) seats.push(newBot(rng));
    S.game = new Game(f, seats, rng, rng, { persistStacks: true });
    renderShell();
    startHand();
  }

  // Live players sit with anything from a short stack to a few hundred dollars; online players top up to 100bb.
  function newBot(rng) {
    const f = fmt(), type = pickType(S.mix, rng);
    return { name: f.live ? pick(LIVE_NAMES) + " " + rnd(1, 99) : genName(), type, hero: false, params: botParams(type, f.live),
      stack: f.live ? Math.round((40 + rng() * 110) * f.bb / f.unit) * f.unit : f.maxBuy };
  }
  const LIVE_NAMES = ["Mike", "Dave", "Linda", "Ray", "Tony", "Sam", "Carlos", "Jen", "Bill", "Kevin", "Hank", "Trish", "Vic", "Omar", "Pete", "Lou"];

  function startHand() {
    const g = S.game, f = g.fmt, ss = bank.session;
    if (g.seats[0].stack <= 0) return;
    S.runId++;
    Object.assign(S, { decisions: [], news: "", pending: null, handHint: false });
    for (let k = 1; k < g.n; k++) {
      const s = g.seats[k];
      if (s.stack >= 2.5 * f.maxBuy && g.rng() < 0.2) {      // big winners sometimes leave; a new player sits down
        S.news = `${s.name} left with ${cash(s.stack)}. A new player sat down.`;
        delete g.seen[s.name];
        g.seats[k] = newBot(g.rng);
      } else if (s.stack < (f.live ? 25 * f.bb : f.maxBuy)) s.stack = f.maxBuy;
    }
    const net = sessionNet() / f.bb;
    S.mood = ss.hands - ss.lastBig < BURN_HANDS ? "burned" : net >= MOOD_BB ? "ahead" : net <= -MOOD_BB ? "stuck" : "level";
    S.handStart = g.seats[0].stack;
    g.start();
    run(S.runId);
  }

  async function run(id) {
    const g = S.game;
    while (id === S.runId) {
      if (g.over) return handOver();
      const i = g.actor(), out = g.ps[0].folded;            // once you've folded, the rest of the hand plays fast
      if (i < 0) {
        g.endStreet();
        if (g.over) return handOver();
        render(); await sleep(out ? 120 : 600); continue;
      }
      if (g.ps[i].hero) {
        S.waiting = true; S.hintShown = S.autoHint; S.handHint ||= S.autoHint;
        render(); await sleep(30);
        if (id !== S.runId) return;
        S.advice = adviseFor(g, i);
        render();
        return;
      }
      g.turn = i; render();
      await sleep(out ? 30 : 380);
      if (id !== S.runId) return;
      g.act(i, botAction(g, i));
      g.turn = -1; render();
    }
  }

  // Judge an action before it happens. junk: money in with a hand the coach folds before the flop.
  function judge(a) {
    const g = S.game, L = g.legal(0), adv = S.advice, p = g.ps[0];
    const cat = a.type === "raise" ? (g.cur === 0 ? "bet" : "raise") : a.type === "call" && L.toCall === 0 ? "check" : a.type;
    const put = cat === "call" ? L.toCall : cat === "bet" || cat === "raise" ? Math.min(a.to, L.maxTo) - p.contrib : 0;
    let r = cat === adv.best ? "good" : adv.ok.includes(cat) ? "ok" : "bad", note = "";
    if (r === "good" && adv.bluff && cat === "bet" && put / g.pot() < 0.4) { r = "ok"; note = " Small bluffs get called a lot: bet bigger."; }
    // The right action with far too much money: shoving 100bb where a normal raise is right.
    if (r !== "bad" && g.street === "pre" && cat === "raise" && put >= 40 * g.fmt.bb && a.to > 2.5 * (g.raises ? reraiseTo(g) : openTo(g))) {
      r = "bad"; note = ` But ${$$(a.to)} is far too much: worse hands fold and only better ones call. Raise to about ${$$(g.raises ? reraiseTo(g) : openTo(g))}.`;
    }
    const junk = r === "bad" && g.street === "pre" && adv.best !== "raise" && adv.best !== "call" && put > 0;
    return { cat, r, note, put, junk, punt: r === "bad" && put >= 0.35 * p.stack };
  }

  function heroAct(a, sure = false) {
    const g = S.game;
    if (!S.waiting || !S.advice) return;
    const v = judge(a), adv = S.advice;
    if (S.brake && !sure && (v.junk || v.punt)) {
      S.pending = { a, v, at: Date.now() };
      bank.brakes.shown++; saveBank();
      renderActions(); renderCoach();
      setTimeout(() => { if (S.pending?.a === a) renderActions(); }, BRAKE_MS + 50);
      return;
    }
    S.pending = null; S.waiting = false;
    const ss = bank.session, m = bank.moods[S.mood], street = g.street === "pre" ? "Preflop" : g.street[0].toUpperCase() + g.street.slice(1);
    ss[v.r]++; m.dec++;
    const d = { street, did: ACTION_WORD[v.cat], best: ACTION_WORD[adv.best], r: v.r, why: adv.why + v.note, hinted: S.hintShown, junk: v.junk };
    if (v.r === "bad") {
      m.bad++;
      ss.mistakes.push({ ...d, cards: g.ps[0].hole.map(cardStr), put: v.put, mood: S.mood, hand: ss.hands });
    }
    S.decisions.push(d);
    S.advice = null;
    g.act(0, a);
    render();
    run(S.runId);
  }

  function handOver() {
    const g = S.game, hero = g.ps[0], ss = bank.session, net = hero.stack - S.handStart, bb = g.fmt.bb;
    for (const [n, f] of Object.entries(analyzeHand(g.log.join("\n"), true).counts)) addCounts(n === "Hero" ? bank.heroCounts : g.seen, n, f);
    const m = bank.moods[S.mood], junk = S.decisions.some(d => d.junk);
    m.hands++; if (junk) m.junk++;
    for (const x of ss.mistakes) if (x.hand === ss.hands) x.handNet = net;
    if (net <= -BIG_LOSS_BB * bb) ss.lastBig = ss.hands + 1;
    ss.hands++;
    S.lastNet = net;
    bank.hands++; bank.tableStack = hero.stack;
    bank.history.push(bank.balance + hero.stack);
    if (bank.history.length > 2000) bank.history.splice(0, bank.history.length - 2000);
    ss.peak = Math.max(ss.peak, sessionNet());
    if (g.fmt.live && !S.handHint) Recent.add("live", !junk);
    saveBank();
    render();
  }

  // ---------- rendering ----------
  function renderShell() {
    const f = fmt();
    $("tableView").innerHTML = `
      <div class="bank" id="pBank"></div>
      <div class="play-main">
        <div><div class="felt${f.n > 7 ? " nine" : ""}" id="felt"></div><div class="actions" id="pActions"></div></div>
        <div class="side"><div class="card-box coach" id="pCoach"></div>
          <details class="card-box opts-box"><summary>Table options</summary>
            <label><input type="checkbox" id="pHint"${S.autoHint ? " checked" : ""}> Show the coach's answer before I act</label>
            <label><input type="checkbox" id="pTypes"${S.showTypes ? " checked" : ""}> Show player types</label>
            <label><input type="checkbox" id="pBrake"${S.brake ? " checked" : ""}> Brake before bad hands</label>
            <button id="pMe">My practice stats</button> <button id="pNew">Change table</button>
            <p class="sub">${f.live ? "Rake as posted at Red Hawk: 10% up to $6, plus an assumed $2 jackpot drop on pots of $20+. No flop, no drop. Tips aren't included." : "Rake: 5% when there's a flop."}</p>
            <details class="hlog"><summary class="sub">Hand history</summary><pre id="pLog"></pre></details></details></div>
      </div><div id="pModal"></div>`;
    $("pTypes").onchange = e => { S.showTypes = e.target.checked; render(); };
    $("pBrake").onchange = e => { S.brake = e.target.checked; };
    $("pHint").onchange = e => { S.autoHint = e.target.checked; if (S.autoHint) S.hintShown = S.handHint = true; render(); };
    $("pMe").onclick = () => modal(profileHTML("You (practice)", toStats(bank.heroCounts.Hero || emptyCounts())));
    $("pNew").onclick = () => newTable();
  }

  function modal(html) {
    $("pModal").innerHTML = `<div class="modal" id="pModalBg"><div class="profile">${html}</div></div>`;
    $("pModalBg").onclick = () => { $("pModal").innerHTML = ""; };
  }
  function showPlayer(i) {
    const g = S.game, p = g.ps[i];
    if (!g.fmt.live) return modal(profileHTML(p.name, hud(g, i)));
    modal(`<div class="player"><div class="avatar">${esc(p.name.slice(0, 2).toUpperCase())}</div><div><div class="name">${esc(p.name)}</div><div class="sub">${S.showTypes ? TYPE_LABEL[p.type] : "Watch how they play"} · ${cash(p.stack)}</div></div></div>
      ${S.showTypes ? `<p style="padding:0 18px 16px;margin:0">${TYPE_TIP[p.type]}</p>` : ""}`);
  }

  function renderBank() {
    const g = S.game, f = g.fmt, net = sessionNet(), ss = bank.session, between = g.over, floor = ss.peak >= LOCK_BB * f.bb ? ss.peak / 2 : null;
    $("pBank").innerHTML = `
      <div><div class="sub">This session</div><b class="${cls(net)}">${signedCash(net)}</b></div>
      <div><div class="sub">Your stack</div><b>${cash(stackNow())}</b></div>
      <div><div class="sub">Hands</div><b>${ss.hands}</b>${f.live ? ` <span class="sub">about ${(ss.hands / 27).toFixed(1)}h live</span>` : ""}</div>
      ${floor != null ? `<div><div class="sub">Leave if you drop to</div><b>${signedCash(Math.floor(floor))}</b></div>` : ""}
      ${S.mood !== "level" ? `<span class="tagm">${MOODS[S.mood]}: extra care</span>` : ""}
      ${S.news ? `<span class="sub">${esc(S.news)}</span>` : ""}
      <div class="bank-btns">${!f.live && between && stackNow() < bank.target && bank.balance > 0 ? `<button id="pTop">Top up</button>` : ""}
        <button id="pLeave"${between ? "" : " disabled"} title="${between ? "" : "Finish this hand first"}">Leave table</button></div>`;
    $("pLeave").onclick = () => endSession("left");
    if ($("pTop")) $("pTop").onclick = () => { rebuy(); render(); };
  }

  function seatXY(k, rx, ry) {
    const a = (90 + k * 360 / S.game.n) * Math.PI / 180;
    return [50 + rx * Math.cos(a), 50 + ry * Math.sin(a)];
  }

  function render() {
    const g = S.game;
    if (!g || !$("felt")) return;
    const live = g.fmt.live;
    let html = `<div class="oval"></div><div class="center"><div class="cards" style="justify-content:center">${g.board.map(c => cardHTML(cardStr(c))).join("")}</div>
      <div class="potline">Pot ${$$(g.pot())}</div></div>`;
    g.ps.forEach((p, i) => {
      const [x, y] = seatXY(i, 43, 41), s = p.hero || live ? null : hud(g, i), show = p.hero || (p.shown && g.over);
      const hole = p.folded && !p.hero ? "" : show ? p.hole.map(c => cardHTML(cardStr(c), "sm")).join("") : `<div class="pc sm back"></div><div class="pc sm back"></div>`;
      const c = ["seat", p.hero ? "hero" : "", p.folded ? "folded" : "", g.turn === i || (p.hero && S.waiting) ? "turn" : ""].join(" ");
      html += `<div class="${c}" style="left:${x}%;top:${y}%" data-seat="${i}">
        <span class="tag">${g.pos(i)}</span>${g.btn === i ? `<span class="dealer">D</span>` : ""}
        <div class="nm">${p.hero ? "You" : esc(p.name)}</div>
        ${!p.hero && S.showTypes ? `<div class="ty">${TYPE_LABEL[p.type]}</div>` : ""}
        ${hole ? `<div class="hole">${hole}</div>` : ""}
        <div>${$$(p.stack)}${s ? `<span class="hud" title="VPIP / PFR. Click for the full profile."> · ${s.vpip ?? "–"}/${s.pfr ?? "–"}</span>` : ""}</div>
        <div class="last">${g.over && p.won ? `<span class="up">+${$$(p.won)}</span>` : g.over && p.shown ? `<span class="sub">${p.handName}</span>` : p.last}</div></div>`;
      if (p.contrib > 0) { const [cx, cy] = seatXY(i, 26, 23); html += `<div class="chip" style="left:${cx}%;top:${cy}%">${$$(p.contrib)}</div>`; }
    });
    $("felt").innerHTML = html;
    $("felt").querySelectorAll(".seat[data-seat]").forEach(el => { const i = +el.dataset.seat; if (!g.ps[i].hero) el.onclick = () => showPlayer(i); });
    renderActions(); renderCoach(); renderBank();
    $("pNew").disabled = !g.over;
    $("pLog").textContent = g.log.join("\n");
    bank.tableStack = g.ps[0].stack;       // chips already in the pot are lost if you close the page mid-hand, like folding
    saveBank();
  }

  function renderActions() {
    const g = S.game, el = $("pActions"), f = g.fmt;
    if (g.over) {
      const why = endReason(), ss = bank.session, net = sessionNet();
      const result = `<b class="${cls(S.lastNet)}">${S.lastNet < 0 ? "You lost" : S.lastNet ? "You won" : "Even"}${S.lastNet ? " " + $$(Math.abs(S.lastNet)) : ""}</b>`;
      if (why) {
        el.innerHTML = result + `<button class="primary" id="pEnd">${{ bust: "Buy-in gone: end session", stop: "Stop-loss hit: end session", giveback: "Half your win is gone: end session" }[why]}</button>`;
        $("pEnd").onclick = () => endSession(why);
      } else if (stackNow() <= 0) {
        el.innerHTML = result + `<button id="pRebuy">Rebuy ${cash(Math.min(bank.target, bank.balance))}</button><button class="primary" id="pEnd">Leave table</button>`;
        $("pRebuy").onclick = () => { rebuy(); startHand(); };
        $("pEnd").onclick = () => endSession("left");
      } else if (!ss.asked && net >= WIN_PROMPT_BB * f.bb) {
        el.innerHTML = `<div class="brake win"><b>You're up ${cash(net)}.</b> ${f.live ? "This is the moment good nights turn around." : ""} Leave with it, or keep playing with one promise: if you drop to ${signedCash(Math.floor(ss.peak / 2))}, you leave.
          <div class="actions"><button class="primary" id="pEnd">Leave with the win</button><button id="pStay">Keep playing</button></div></div>`;
        $("pEnd").onclick = () => endSession("left");
        $("pStay").onclick = () => { ss.asked = true; saveBank(); renderActions(); };
      } else {
        el.innerHTML = result + `<button class="primary" id="pNext">Next hand ⏎</button>`;
        $("pNext").onclick = startHand;
      }
      return;
    }
    if (!S.waiting || !S.advice) { el.innerHTML = `<span class="sub">${S.waiting ? "Your turn…" : g.ps[0].folded ? "You folded. Playing out the hand…" : "Waiting for the other players…"}</span>`; return; }
    const L = g.legal(0), pot = g.pot(), free = L.toCall === 0;
    if (S.pending) {
      const { a, v, at } = S.pending, hole = g.ps[0].hole.map(cardStr), wait = Date.now() - at < BRAKE_MS, best = S.advice.best;
      const size = clamp(g.street === "pre" ? (g.raises ? reraiseTo(g) : openTo(g)) : g.cur ? g.cur * 3 : Math.round(pot * 2 / 3 / f.unit) * f.unit, L.minTo, L.maxTo);
      const [safeLabel, safe] = best === "raise" || best === "bet" ? [`${ACTION_WORD[best]} ${$$(size)} instead`, { type: "raise", to: size }]
        : best === "call" ? ["Just call", { type: "call" }] : free ? ["Check", { type: "check" }] : ["Fold", { type: "fold" }];
      el.innerHTML = `<div class="brake"><div class="cards">${hole.map(c => cardHTML(c)).join("")}</div><div><b>Stop. Is this a plan or a feeling?</b>
        <div>${v.junk ? `${handClass(...g.ps[0].hole)} is a ${free ? "check" : "fold"} here.` : `This puts ${$$(v.put)} in, and the coach disagrees.`} ${MOOD_LINE[S.mood]}</div>
        <div class="actions"><button class="primary" id="bkSafe">${safeLabel}</button>
          <button id="bkGo"${wait ? " disabled" : ""}>${wait ? "Wait…" : `${ACTION_WORD[v.cat]} anyway`}</button></div></div></div>`;
      $("bkSafe").onclick = () => { bank.brakes.heeded++; heroAct(safe, true); };
      $("bkGo").onclick = () => heroAct(a, true);
      return;
    }
    const btns = [];
    if (!free) btns.push(["Fold", { type: "fold" }, "F"]);
    btns.push([free ? "Check" : `Call ${$$(L.toCall)}`, { type: free ? "check" : "call" }, "C"]);
    if (L.canRaise) {
      const bb = f.bb, opts = g.street === "pre"
        ? (g.raises === 0 ? [["Raise to", openTo(g)], ["Raise to", openTo(g) + 2 * bb]] : [["Re-raise to", reraiseTo(g)]])
        : g.cur === 0 ? [["Bet ⅓:", pot / 3], ["Bet ⅔:", pot * 2 / 3], ["Bet pot:", pot]] : [["Raise to", g.cur * 3]];
      for (const [label, to] of opts) {
        const t = clamp(Math.round(to / f.unit) * f.unit, L.minTo, L.maxTo);
        if (t < L.maxTo) btns.push([`${label} ${$$(t)}`, { type: "raise", to: t }]);
      }
      btns.push([`All-in ${$$(L.maxTo)}`, { type: "raise", to: L.maxTo }]);
    }
    const u = f.live ? 100 : f.bb, show = c => +(c / u).toFixed(1);
    el.innerHTML = btns.map(([label, , key], k) => `<button data-k="${k}">${label}${key ? ` <span class="sub">${key}</span>` : ""}</button>`).join("") +
      (L.canRaise ? `<span class="custom"><input id="pAmt" type="number" step="${f.live ? 1 : 0.5}" min="${show(L.minTo)}" max="${show(L.maxTo)}" placeholder="${show(L.minTo)}" aria-label="Amount in ${f.live ? "dollars" : "big blinds"}"><button id="pCustom">${g.cur === 0 ? "Bet" : "Raise to"} ${f.live ? "$" : "bb"}</button></span>` : "");
    el.querySelectorAll("button[data-k]").forEach(b => b.onclick = () => heroAct(btns[+b.dataset.k][1]));
    if (L.canRaise) $("pCustom").onclick = () => {
      const v = parseFloat($("pAmt").value);
      if (v > 0) heroAct({ type: "raise", to: clamp(Math.round(v * u / f.unit) * f.unit, L.minTo, L.maxTo) });
    };
  }

  function renderCoach() {
    const el = $("pCoach"), last = S.decisions.at(-1), adv = S.advice;
    let html = `<h3>Coach</h3>`;
    if (S.waiting && adv) html += S.hintShown || S.pending
      ? `<div class="hint"><b>${ACTION_WORD[adv.best]}</b>${adv.ok.length ? ` <span class="sub">(also OK: ${adv.ok.map(a => ACTION_WORD[a]).join(", ")})</span>` : ""}<br>${esc(adv.why)}</div>`
      : `<div class="sub">Decide first, then see if you were right.</div><button class="linkbtn" id="pShowHint">Show the answer</button>`;
    if (last && !S.waiting) html += `<div class="hint ${last.r}"><span class="badge ${last.r}">${RATING[last.r]}</span> <b>${last.did}</b>${last.r !== "good" ? ` · better: <b>${last.best}</b>` : ""}<br>${esc(last.why)}</div>`;
    if (S.decisions.length > 1 || (S.waiting && S.decisions.length)) html += S.decisions.map(d => `<div class="dec"><span class="badge ${d.r}">${RATING[d.r]}</span>${d.street}: ${d.did}${d.r !== "good" ? ` (better: ${d.best})` : ""}</div>`).join("");
    if (!last && !S.waiting) html += `<div class="sub">Your decisions are graded here.</div>`;
    el.innerHTML = html;
    const hb = $("pShowHint");
    if (hb) hb.onclick = () => { S.hintShown = S.handHint = true; renderCoach(); };
  }

  // Open the right screen for the chosen game: an unfinished session, its review, or the lobby.
  function open() {
    S.runId++; S.game = null; loadBank();
    if (!bank?.session) renderLobby();
    else if (bank.tableStack > 0 && !bank.session.over) { S.fmtKey = bank.session.fmtKey; newTable(); }
    else { if (!bank.session.over) { bank.session.over = "bust"; bank.session.net = bank.balance - bank.session.start; } renderReview(); }
  }

  document.addEventListener("keydown", e => {
    if (view !== "table" || !S.game || e.target.matches("input, select, textarea") || e.metaKey || e.ctrlKey || e.repeat) return;
    const k = e.key.toLowerCase();
    if (e.key === "Enter" && $("pNext")) { e.preventDefault(); startHand(); }
    else if (k === "f" && S.pending && S.advice?.best === "fold") $("bkSafe").click();
    else if (!S.pending && S.waiting && S.advice && (k === "f" || k === "c")) {
      const free = S.game.legal(0).toCall === 0;
      heroAct({ type: free ? "check" : k === "f" ? "fold" : "call" });
    }
  });

  return {
    show() { if (!S.inited) { S.inited = true; open(); } },
    stats() {                                                // for the roadmap
      const b = JSON.parse(localStorage.getItem("hudTrainer.bank.live.v1") || "null");
      return { hands: b?.hands || 0 };
    },
    _test: { S, get bank() { return bank; }, judge, heroAct, startHand, open, render, endReason },
  };
})();
