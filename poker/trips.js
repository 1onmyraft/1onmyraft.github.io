"use strict";
// Trips tab: a go / no-go check before a casino trip and an honest log afterwards.
// Home tab: the roadmap, with every step measured from drills, practice hands and logged trips.

const Trips = (() => {
  const KEY = "hudTrainer.trips.v1", PLAN_KEY = "hudTrainer.plan.v1", HOUR = 3600e3;
  const RULES = { junk: "I folded every trash hand", rebuy: "I bought in once, no rebuy", leave: "I left when my rules said to", calm: "No hand was played out of anger, boredom or ego" };
  const CHECKS = ["This money isn't for rent, food, bills or debt", "I can lose all of it and be fine tomorrow", "I'm bringing only the buy-in. Cards stay at home",
    "I've slept and eaten, and I won't drink", "I'm not going to win back money I lost", "I know the time I'm leaving"];
  let trips = JSON.parse(localStorage.getItem(KEY) || "[]");
  const plan = Object.assign({ cash: 200, hours: 4 }, JSON.parse(localStorage.getItem(PLAN_KEY) || "null"));
  let ticks = new Set();
  const dollars = v => (v < 0 ? "-$" : "$") + Math.abs(Math.round(v)).toLocaleString("en-US");
  const signedD = v => (v > 0 ? "+" : "") + dollars(v);
  const net = t => t.cashout - t.buyin, kept = t => Object.keys(RULES).every(r => t.rules[r]);
  const store = () => { trips.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id); localStorage.setItem(KEY, JSON.stringify(trips)); };
  const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 10); };

  function stats() {
    const hours = trips.reduce((s, t) => s + t.hours, 0), sum = list => list.reduce((s, t) => s + net(t), 0);
    let streak = 0;
    for (let i = trips.length - 1; i >= 0 && kept(trips[i]); i--) streak++;
    const good = trips.filter(kept), bad = trips.filter(t => !kept(t)), last20 = trips.slice(-20);
    return { n: trips.length, hours, total: sum(trips), streak, good: { n: good.length, net: sum(good) }, bad: { n: bad.length, net: sum(bad) },
      keptPct: last20.length ? Math.round(100 * last20.filter(kept).length / last20.length) : 0 };
  }

  // Drill requirements before a trip: warmed up today, and retrained if the last trip broke a rule.
  function drills() {
    const last = trips.at(-1), warm = Recent.score("tilt", 25, Date.now() - 18 * HOUR);
    const first = Home.stages()[0].items, done = first.filter(i => i.ok).length;
    const out = [{ text: "Stage 1 of the roadmap finished", ok: done === first.length, now: `${done}/${first.length} drills` }, { text: "Tilt test today: 25 hands, 90% right", ok: warm.n >= 25 && warm.pct >= 90, now: `${warm.n}/25${warm.n ? `, ${warm.pct}%` : ""}` }];
    if (last && !kept(last)) {
      const re = Recent.score("tilt", 60, last.id);
      out.push({ text: "You broke a rule last trip: 60 tilt-test hands since then, 95% right", ok: re.n >= 60 && re.pct >= 95, now: `${re.n}/60${re.n ? `, ${re.pct}%` : ""}` });
    }
    return out;
  }

  const card = () => `MY RULES TONIGHT
1. One buy-in: ${dollars(plan.cash)}. When it's gone, I go home.
2. Up ${dollars(plan.cash * 0.75)} or more: if I fall back to half of my best point, I leave.
3. I leave after ${plan.hours} hour${plan.hours === 1 ? "" : "s"}, winning or losing.
4. Someone raised? AA KK QQ AK re-raise. 22-JJ, AQ, suited AJ AT KQ KJ QJ JT call. The rest fold.
5. One pair and they raise the turn or river: fold.
6. Lost a big pot, or someone annoyed me: stand up, walk, miss one round.
7. If I play one trash hand, that's my signal to leave.`;

  function renderPlan() {
    const ds = drills(), ready = ticks.size === CHECKS.length && ds.every(d => d.ok), left = CHECKS.length - ticks.size + ds.filter(d => !d.ok).length;
    $("planBox").innerHTML = `<h2>Before you go</h2>
      <div class="formrow"><label class="field">Buy-in $<input id="plCash" type="number" min="50" max="200" step="10" value="${plan.cash}"></label>
        <label class="field">Leave after <input id="plHours" type="number" min="1" max="8" step="1" value="${plan.hours}"> hours</label></div>
      <div class="checks">${CHECKS.map((c, i) => `<label><input type="checkbox" data-i="${i}"${ticks.has(i) ? " checked" : ""}> ${c}</label>`).join("")}
        ${ds.map(d => `<div class="auto ${d.ok ? "ok" : ""}">${d.ok ? "✓" : "○"} ${d.text} <span class="sub">${d.now}</span></div>`).join("")}</div>
      <div class="verdict-box ${ready ? "go" : "no"}">${ready ? "Good to go. Read your card once more before you sit down." : `Not yet: ${left} thing${left === 1 ? "" : "s"} left. If one of them can't be true tonight, stay home.`}</div>
      ${ready ? `<textarea id="plCard" readonly rows="9">${esc(card())}</textarea><div class="actions"><button class="primary" id="plCopy">Copy card for your phone</button></div>
        <p class="sub">Read it before you sit and on breaks. Red Hawk doesn't allow phones while you're in a hand.</p>`
        : ds.some(d => !d.ok) ? `<div class="actions"><button class="primary" id="plTilt">Go to the next drill</button></div>` : ""}`;
    const num = (id, key, lo, hi) => { $(id).onchange = e => { plan[key] = Math.min(hi, Math.max(lo, Math.round(+e.target.value) || lo)); localStorage.setItem(PLAN_KEY, JSON.stringify(plan)); renderPlan(); }; };
    num("plCash", "cash", 50, 200); num("plHours", "hours", 1, 8);
    $("planBox").querySelectorAll("input[data-i]").forEach(b => b.onchange = () => { b.checked ? ticks.add(+b.dataset.i) : ticks.delete(+b.dataset.i); renderPlan(); });
    if ($("plTilt")) $("plTilt").onclick = () => showView("train", (Home.stages()[0].items.find(i => !i.ok)?.go || ["", "tilt"])[1]);
    if ($("plCopy")) $("plCopy").onclick = async () => {
      const ta = $("plCard");
      try { await navigator.clipboard.writeText(ta.value); } catch { ta.select(); document.execCommand("copy"); }
      $("plCopy").textContent = "Copied";
    };
  }

  function renderLog() {
    const s = stats();
    const summary = !s.n ? `<p>No trips logged yet. Add your most recent ones now, honestly. They're your starting point.</p>`
      : `<div class="stats"><div><b class="${s.total < 0 ? "down" : "up"}">${signedD(s.total)}</b><span>total</span></div><div><b>${+s.hours.toFixed(1)}</b><span>hours</span></div>
          <div><b>${s.hours ? signedD(s.total / s.hours) : "–"}</b><span>per hour</span></div><div><b>${s.streak}</b><span>trips in a row with every rule kept</span></div></div>
        <table><tr><th></th><th class="n">Trips</th><th class="n">Result</th></tr>
          <tr><td>Kept every rule</td><td class="n">${s.good.n}</td><td class="n ${s.good.net < 0 ? "down" : "up"}">${signedD(s.good.net)}</td></tr>
          <tr><td>Broke at least one</td><td class="n">${s.bad.n}</td><td class="n ${s.bad.net < 0 ? "down" : "up"}">${signedD(s.bad.net)}</td></tr></table>
        ${s.hours < 100 ? `<p class="sub">Under 100 hours, luck decides most of your result. Judge yourself on the rules, not the money.</p>` : ""}`;
    $("logBox").innerHTML = `<h2>Trip log</h2>${summary}
      <details id="addTrip"${s.n ? "" : " open"}><summary>Log a trip</summary><form id="tripForm">
        <div class="formrow"><label class="field">Date <input name="date" type="date" value="${today()}" max="${today()}" required></label>
          <label class="field">Total bought in $<input name="buyin" type="number" min="1" step="1" required></label>
          <label class="field">Left with $<input name="cashout" type="number" min="0" step="1" required></label>
          <label class="field">Hours <input name="hours" type="number" min="0.25" max="24" step="0.25" required></label></div>
        <div class="checks">${Object.entries(RULES).map(([k, v]) => `<label><input type="checkbox" name="${k}"> ${v}</label>`).join("")}</div>
        <label class="field wide">What went wrong, or right? <input name="note" type="text" maxlength="200" placeholder="e.g. up $150, then played 8-2 because I was annoyed"></label>
        <div class="actions"><button class="primary">Save trip</button></div></form></details>
      ${s.n ? `<table class="trips"><tr><th>Date</th><th class="n">Result</th><th class="n">Hours</th><th>Rules</th><th></th></tr>${[...trips].reverse().map(t => `<tr><td>${esc(t.date)}</td>
        <td class="n ${net(t) < 0 ? "down" : "up"}">${signedD(net(t))}</td><td class="n">${t.hours}</td><td>${kept(t) ? "All kept" : "Broke: " + Object.keys(RULES).filter(r => !t.rules[r]).map(r => ({ junk: "trash hands", rebuy: "rebuy", leave: "stayed too long", calm: "emotion" }[r])).join(", ")}
        ${t.note ? `<div class="sub">${esc(t.note)}</div>` : ""}</td><td><button class="linkbtn" data-del="${t.id}">delete</button></td></tr>`).join("")}</table>` : ""}`;
    $("tripForm").onsubmit = e => {
      e.preventDefault();
      const f = new FormData(e.target);
      trips.push({ id: Date.now(), date: f.get("date"), buyin: +f.get("buyin"), cashout: +f.get("cashout"), hours: +f.get("hours"),
        rules: Object.fromEntries(Object.keys(RULES).map(r => [r, f.has(r)])), note: String(f.get("note")).trim() });
      store(); renderLog(); renderPlan();
    };
    $("logBox").querySelectorAll("button[data-del]").forEach(b => b.onclick = () => {
      if (!confirm("Delete this trip?")) return;
      trips = trips.filter(t => t.id !== +b.dataset.del); store(); renderLog(); renderPlan();
    });
  }

  return {
    stats,
    show() {
      $("tripsView").innerHTML = `<div class="two"><div class="card-box" id="planBox"></div><div class="card-box" id="logBox"></div></div>
        <p class="sub center">If you keep going back to win money back, or it stops being fun: 1-800-GAMBLER, free and confidential, any time.</p>`;
      renderPlan(); renderLog();
    },
  };
})();

const Home = (() => {
  // Share of a normal distribution below z.
  const phi = z => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; };
  // Live poker: about 27 hands an hour, with swings of about 120bb per 100 hands (standard deviation).
  const HANDS_PER_HOUR = 27, SD = 120;
  const winChance = (wr, hours) => { const h = hours * HANDS_PER_HOUR / 100; return phi(wr * h / (SD * Math.sqrt(h))); };

  function stages() {
    const drill = (name, text, tab) => { const [n, goal] = Train.GOAL[name], s = Recent.score(name, n); return { text: `${text}: ${goal}% over ${n} ${name === "spots" || name === "table" ? "spots" : "hands"}`, now: s.n ? `${s.pct}% over ${s.n}` : "not started", p: Math.min(1, s.n / n) * (s.pct >= goal ? 1 : 0.9), ok: s.n >= n && s.pct >= goal, go: ["train", tab || name] }; };
    const t = Trips.stats(), hands = Table.stats().hands, clean = Recent.score("live", 300);
    const count = (text, v, goal, go, unit = "") => ({ text, now: `${+v.toFixed(1)}${unit} of ${goal}${unit}`, p: Math.min(1, v / goal), ok: v >= goal, go });
    return [
      { name: "Stop the bleeding", why: "No casino trips in this stage. Make folding trash hands automatic first.", time: "2–3 weeks, 15 minutes a day",
        items: [drill("fold", "Fold or play"), drill("raised", "Someone raised"), drill("tilt", "Tilt test")] },
      { name: "Play solid 1/2", why: "Learn what a $1/$2 table really does, with practice chips.", time: "4–6 weeks",
        items: [drill("spots", "Live spots"), drill("table", "Full preflop"), count("Practice table hands", hands, 500, ["table"]),
          { text: "No trash hand in 98% of your last 300 practice hands", now: clean.n ? `${clean.pct}% over ${clean.n}` : "not started", p: Math.min(1, clean.n / 300) * (clean.pct >= 98 ? 1 : 0.9), ok: clean.n >= 300 && clean.pct >= 98, go: ["table"] }] },
      { name: "Short trips, strict rules", why: "One $200 buy-in and up to 4 hours. The goal is keeping the rules, not winning.", time: "5 trips, at most one a week",
        items: [count("Trips in a row with every rule kept", t.streak, 5, ["trips"])] },
      { name: "Find out if you're winning", why: "Results only start to mean something here. If you're down more than $2,000 at 100 hours, stop and get your hands reviewed.", time: "6–12 months",
        items: [count("Hours logged", t.hours, 100, ["trips"]), { text: "Every rule kept on 90% of your last 20 trips", now: t.n ? `${t.keptPct}% over ${Math.min(20, t.n)}` : "no trips yet", p: Math.min(1, t.n / 20) * (t.keptPct >= 90 ? 1 : 0.9), ok: t.n >= 20 && t.keptPct >= 90, go: ["trips"] }] },
      { name: "Move up", why: "Try $1/$3 only with a winning record over 300+ hours and at least $6,000 set aside just for poker.", time: "", items: [count("Hours logged", t.hours, 300, ["trips"])] },
    ];
  }

  function show() {
    const st = stages(), cur = st.findIndex(s => !s.items.every(i => i.ok)), now = st[cur] || st.at(-1), todo = now.items.find(i => !i.ok), t = Trips.stats();
    const rows = [["Plays too many hands", -30], ["Break-even", 0], ["Solid winner", 8], ["Very strong", 20]];
    $("homeView").innerHTML = `
      <div class="card-box hero-box"><div class="sub">Stage ${(cur < 0 ? st.length : cur + 1)} of ${st.length}</div><h1>${now.name}</h1><p>${now.why}</p>
        ${todo ? `<div class="actions"><button class="primary big" id="hGo">Continue: ${todo.text.split(":")[0]}</button></div>` : ""}</div>
      ${st.map((s, i) => { const done = s.items.every(x => x.ok); return `<details class="card-box stage${done ? " done" : ""}"${i === cur ? " open" : ""}><summary><span class="num">${done ? "✓" : i + 1}</span><b>${s.name}</b><span class="sub">${s.time}</span></summary>
        ${i === cur ? "" : `<p>${s.why}</p>`}${s.items.map(x => `<button class="step" data-go="${x.go.join(",")}"><span class="${x.ok ? "up" : ""}">${x.ok ? "✓" : "○"} ${x.text}</span><span class="sub">${x.now}</span><i style="width:${100 * x.p}%"></i></button>`).join("")}</details>`; }).join("")}
      <details class="card-box"><summary><b>What "winning regularly" really looks like</b></summary>
        <p>Even strong players lose a lot of nights. What they do regularly is win over hundreds of hours. At $1/$2, about ${HANDS_PER_HOUR} hands an hour:</p>
        <table><tr><th>Player</th><th class="n">Per hour</th><th class="n">Wins a 5-hour trip</th><th class="n">Ahead after 100 hours</th><th class="n">Ahead after 500 hours</th></tr>
          ${rows.map(([l, wr]) => `<tr><td>${l}</td><td class="n ${wr < 0 ? "down" : wr ? "up" : ""}">${wr < 0 ? "-" : ""}$${Math.abs(wr * 2 * HANDS_PER_HOUR / 100).toFixed(2)}</td>${[5, 100, 500].map(h => `<td class="n">${Math.round(100 * winChance(wr, h))}%</td>`).join("")}</tr>`).join("")}</table>
        <p class="sub">After rake, before tips and gas. The first row is a guess. Swings assumed: ${SD} big blinds per 100 hands.</p></details>`;
    if (todo) $("hGo").onclick = () => showView(...todo.go);
    $("homeView").querySelectorAll(".step").forEach(b => b.onclick = () => showView(...b.dataset.go.split(",")));
  }
  return { show, winChance, stages };
})();
