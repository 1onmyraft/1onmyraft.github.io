"use strict";
// Learn tab.

// ---------- Learn view ----------
// [label, plain meaning, if HIGH, if LOW]
const STAT_HELP = {
  vpip: ["VPIP", "How often they put money in before the flop by choice (calling or raising). Forced blinds don't count.",
    "Plays lots of hands, so they're often weak", "Picky. When they play, they usually have something"],
  pfr: ["PFR", "How often they raise before the flop.",
    "Aggressive before the flop", "Mostly calls or folds, so a raise from them is strong"],
  threeBet: ["3-BET", "How often they re-raise when someone has already raised before the flop.",
    "Re-raises with lots of hands, often as a bluff", "Only re-raises with very strong hands (AA, KK, QQ, AK)"],
  f3b: ["Fold to 3-Bet", "After they raise, how often they fold when someone re-raises them.",
    "Gives up easily, so re-raising them as a bluff works", "Doesn't fold, so only re-raise them with strong hands"],
  cbet: ["C-BET", "After raising before the flop, how often they also bet the flop.",
    "Bets almost every flop, often with nothing", "Only bets the flop when they hit it"],
  fcb: ["Fold to C-Bet", "How often they fold when the player who raised before the flop bets the flop.",
    "Folds a lot, so bet the flop against them", "Rarely folds, so only bet with real hands"],
  steal: ["Steal", "When everyone folds to them in a late seat (CO, BTN or SB), how often they raise to try to win the blinds.",
    "Raises lots of weak hands from late seats", "A late-seat raise from them is a real hand"],
  cr: ["Check/Raise", "How often they check, then raise after someone else bets.",
    "Tricky: often a bluff or a draw", "Almost always a very strong hand"],
  wtsd: ["WTSD", "Went To ShowDown: of the hands where they saw the flop, how often they stayed to the end and showed cards.",
    "Calling station: rarely folds. Don't bluff; bet your good hands", "Folds a lot after the flop, so bluffs work"],
  wsd: ["WSD", "Won at ShowDown: when they get to the end, how often they win.",
    "Only goes to the end with strong hands", "Goes to the end with weak hands, so bet more of your OK hands"],
};

// Clockwise from the button: [label, name, preflop order, postflop order, group]
const SEATS = [["BTN", "Button", 5, 7, "late"], ["SB", "Small blind", 6, 1, "blind"], ["BB", "Big blind", 7, 2, "blind"],
  ["EP", "Under the gun", 1, 3, "early"], ["EP", "UTG+1", 2, 4, "early"], ["HJ", "Hijack", 3, 5, "mid"], ["CO", "Cutoff", 4, 6, "late"]];
const GROUP_COLOR = { early: "var(--red)", mid: "var(--orange)", late: "var(--green)", blind: "var(--blue)" };

function positionsSVG() {
  const cx = 330, cy = 190, rx = 250, ry = 135;
  let out = `<svg viewBox="0 0 660 385" width="100%" style="max-width:660px;display:block;margin:0 auto">
    <ellipse cx="${cx}" cy="${cy}" rx="${rx - 60}" ry="${ry - 45}" fill="#1d4d33" stroke="#2b6b47" stroke-width="6"/>
    <text x="${cx}" y="${cy - 6}" text-anchor="middle" fill="#cfe" font-size="14">Before the flop: #1 acts first, #7 last</text>
    <text x="${cx}" y="${cy + 16}" text-anchor="middle" fill="#cfe" font-size="14">After the flop: SB first, BTN last</text>`;
  SEATS.forEach(([lab, name, pre], i) => {
    const a = (90 + i * 360 / 7) * Math.PI / 180;
    const x = cx + rx * Math.cos(a), y = cy + ry * Math.sin(a);
    out += `<circle cx="${x}" cy="${y}" r="30" fill="#23242a" stroke="${GROUP_COLOR[SEATS[i][4]]}" stroke-width="3"/>
      <text x="${x}" y="${y + 5}" text-anchor="middle" fill="#fff" font-weight="700" font-size="15">${lab}</text>
      <text x="${x}" y="${y < cy - 40 ? y - 38 : y + 47}" text-anchor="middle" fill="#8d8e98" font-size="11">${name} · #${pre}</text>`;
    if (lab === "BTN") out += `<circle cx="${x + 40}" cy="${y - 24}" r="11" fill="#f4f4f6"/>
      <text x="${x + 40}" y="${y - 20}" text-anchor="middle" fill="#111" font-weight="700" font-size="12">D</text>`;
  });
  return out + "</svg>";
}

// Seat table: [seat, name, players still to act after you before the flop, after the flop, what to know]
const SEAT_INFO = [
  ["EP", "Early position: under the gun (UTG) and UTG+1", "6 or 5", "Out of position against anyone who calls from a later seat", "First in, with the most players left to act. Play your tightest range."],
  ["HJ", "Hijack", "4", "Out of position against the CO and BTN", "Two seats right of the button. Slightly wider than EP."],
  ["CO", "Cutoff", "3", "In position against everyone except the button", "One seat right of the button. A wide opening seat and a good place to steal the blinds."],
  ["BTN", "Button (dealer)", "2", "Always last: in position against everyone", "The best seat. Play the most hands here."],
  ["SB", "Small blind", "1", "Always first: out of position against everyone", "Forced bet before the cards are dealt (at your ₮0.10 tables it's the same size as the big blind). The worst seat after the flop. Opens the CO range."],
  ["BB", "Big blind", "0: you act last before the flop", "Out of position against everyone except the SB", "Forced 1bb bet, so you can call raises with more hands. You never open from here: if everyone folds, you win the blinds and antes."],
];
const CHART_SEATS = ["EP", "HJ", "CO", "BTN", "SB"];
const SEAT_COLOR = { EP: "var(--red)", HJ: "var(--orange)", CO: "#e6c84a", BTN: "var(--green)" };
const GRID_RANKS = "AKQJT98765432";
let learnFmt = "std", learnSeat = "BTN", learnTab = "live";
const LEARN_TABS = { live: "Live 1/2 playbook", open: "Opening hands", limp: "When players limp", basics: "Basics and words", stats: "HUD stats (online)" };

// Share of the 1,326 two-card starting hands in a set of hand classes.
const handShare = set => [...set].reduce((s, c) => s + combos(c), 0) / 1326;

// 13×13 starting-hand grid: pairs on the diagonal, suited above it, offsuit below. cellOf(cls) → { color, title }.
function rangeGridHTML(cellOf) {
  let out = `<div class="rgrid">`;
  for (let i = 0; i < 13; i++) for (let j = 0; j < 13; j++) {
    const a = GRID_RANKS[i], b = GRID_RANKS[j];
    const cls = i === j ? a + b : j > i ? a + b + "s" : b + a + "o";
    const { color, title } = cellOf(cls);
    out += `<div${color ? ` class="in" style="background:${color}"` : ""} title="${esc(title)}">${cls}</div>`;
  }
  return out + "</div>";
}

function renderOpenChart() {
  const el = $("openChart");
  if (!el) return;
  const R = OPEN_RANGES[learnFmt], set = R[learnSeat];
  const firstSeat = cls => ["EP", "HJ", "CO", "BTN"].find(s => R[s].has(cls));
  const grid = rangeGridHTML(cls => {
    const seats = CHART_SEATS.filter(s => R[s].has(cls));
    return { color: set.has(cls) ? SEAT_COLOR[firstSeat(cls)] : "", title: `${cls}: ${seats.length ? "open from " + seats.join(", ") : "fold from every seat"}` };
  });
  const nCombos = [...set].reduce((s, c) => s + combos(c), 0);
  const seg = (attr, cur, items) => `<span class="seg">${items.map(([v, label]) =>
    `<button data-${attr}="${v}"${v === cur ? ' class="on"' : ""}>${label}</button>`).join("")}</span>`;
  el.innerHTML = `
    <div>${seg("fmt", learnFmt, [["std", "Live 1/2 (no ante)"], ["ante", "Online with antes"]])}</div>
    <div>${seg("seat", learnSeat, CHART_SEATS.map(s => [s, s]))}</div>
    <div><b>${learnSeat}</b> opens <b>${Math.round(100 * handShare(set))}%</b> of hands <span class="sub">(${nCombos} of 1,326 combinations)</span></div>
    <div class="sub">${OPEN_RANGE_TEXT[learnFmt][learnSeat]}</div>
    ${grid}
    <div class="legend">Colour = the earliest seat that opens the hand:
      ${["EP", "HJ", "CO", "BTN"].map(s => `<span><i class="sq" style="background:${SEAT_COLOR[s]}"></i>${s === "BTN" ? "button only" : `from ${s} onward${s === "CO" ? " (and the SB)" : ""}`}</span>`).join("")}
      <span>Hover a hand to see every seat that opens it.</span></div>`;
  el.querySelectorAll("button[data-fmt]").forEach(b => b.onclick = () => { learnFmt = b.dataset.fmt; renderOpenChart(); });
  el.querySelectorAll("button[data-seat]").forEach(b => b.onclick = () => { learnSeat = b.dataset.seat; renderOpenChart(); });
}

function limpChartHTML() {
  const LIMP_COLOR = { raise: "var(--green)", limp: "var(--blue)" };
  return rangeGridHTML(cls => ISO_RAISE.has(cls) ? { color: LIMP_COLOR.raise, title: `${cls}: raise over the limpers` }
    : LIMP_BEHIND.has(cls) ? { color: LIMP_COLOR.limp, title: `${cls}: limp behind` }
    : { color: "", title: `${cls}: fold (unless one player limped and you're in the CO or BTN)` }) +
    `<div class="legend"><span><i class="sq" style="background:${LIMP_COLOR.raise}"></i>Raise (${Math.round(100 * handShare(ISO_RAISE))}% of hands)</span>
      <span><i class="sq" style="background:${LIMP_COLOR.limp}"></i>Limp behind (${Math.round(100 * handShare(LIMP_BEHIND))}%)</span>
      <span><i class="sq" style="background:var(--cell)"></i>Fold</span></div>`;
}

function renderLearn() {
  const statRows = Object.values(STAT_HELP).map(([l, what, hi, lo]) =>
    `<tr><td><b>${l}</b></td><td>${what}</td><td>${hi}</td><td>${lo}</td></tr>`).join("");
  const term = (t, d) => `<dt>${t}</dt><dd>${d}</dd>`;
  $("learnView").innerHTML = `
    <div class="seg" id="lTabs">${Object.entries(LEARN_TABS).map(([k, v]) => `<button data-l="${k}">${v}</button>`).join("")}</div>
    <div class="card-box" data-sec="live"><h3>The seven rules that beat $1/$2</h3>
      <ul>
        <li><b>Play few hands and raise them.</b> $10 when you're first in, plus $2 for each limper.</li>
        <li><b>Bet your good hands big, on every street.</b> Players here call too much. Two-thirds of the pot or more with top pair and a good kicker, or better.</li>
        <li><b>Don't bluff a crowd.</b> A small bluff into one player who folds a lot is fine. Into two or more, check.</li>
        <li><b>Believe big bets and raises on the turn and river.</b> They're almost never bluffs. One pair is a fold.</li>
        <li><b>Believe re-raises before the flop.</b> Expect tens or better, AK or AQ. Continue with QQ, KK, AA and AK.</li>
        <li><b>Fold trap hands to a raise:</b> KJ, KT, QJ offsuit, A9, AJ offsuit. They make second-best hands that cost a stack.</li>
        <li><b>Leave when your rules say so.</b> Your edge is patience. When that's gone, so is the edge.</li>
      </ul></div>
    <div class="card-box" data-sec="live"><h3>What Hungry Horse Poker teaches, and when to use it</h3>
      <p>Marc Goone's channel is about exploiting what live players actually do instead of playing a balanced strategy.</p>
      <table><tr><th>His idea</th><th>What it means for you</th></tr>
        <tr><td>Treat their big sizes as strong hands</td><td>Use it now. This one saves the most money at 1/2.</td></tr>
        <tr><td>If they underbluff, fold every hand that only beats a bluff</td><td>Use it now, against anyone who hasn't shown you a bluff.</td></tr>
        <tr><td>If they call too much, bluff far less</td><td>Use it now.</td></tr>
        <tr><td>Build defaults and ask the same questions every hand</td><td>Use it now: Who raised? What seat am I in? Who's still in? What do they do with this bet?</td></tr>
        <tr><td>Opponents react to what just happened to them, not to you</td><td>Use it now. Someone who just lost a big pot plays worse. So do you.</td></tr>
        <tr><td>Attack weak ranges on the turn and river with big bluffs</td><td>Later. It's how he beats bigger games, but at 1/2, before the basics are solid, it's a way to lose a stack.</td></tr></table>
      <p class="sub">He says it himself: poker is work and discipline, not freedom. He also plays far bigger games with a far bigger bankroll, so copy the reads, not the size of the swings.</p></div>
    <div class="card-box" data-sec="live"><h3>Winning, then giving it back</h3>
      <p>Playing worse after winning is so common it has a name: winner's tilt. Mental-game coach Jared Tendler puts it down to overconfidence or fear, not anger. The win feels like skill, so weak hands start to look playable.</p>
      <table><tr><th>You notice…</th><th>You do…</th></tr>
        <tr><td>"It's house money"</td><td>It's your money now. Losing it back is still losing.</td></tr>
        <tr><td>You want to play a hand to get back at someone</td><td>Fold, and stand up when the big blind reaches you.</td></tr>
        <tr><td>You just lost a big pot</td><td>Walk for one round. It costs $3 in missed blinds.</td></tr>
        <tr><td>You played one trash hand</td><td>That's the signal. Finish the hand and leave.</td></tr></table></div>
    <div class="card-box" data-sec="live"><h3>Red Hawk facts</h3>
      <ul><li><b>Buy-in:</b> $50–$200 at 1/2.</li>
        <li><b>Rake:</b> 10% up to $6 from pots over $9, and nothing if there's no flop. A June 2026 review also lists a $2 jackpot drop. Small pots barely pay, which is one more reason to fold weak hands.</li>
        <li><b>Bomb pots:</b> $5 each, on the first hand after a dealer change. They're optional, so skip them. Everyone sees a flop with random cards.</li>
        <li><b>Straddles:</b> up to $10 under the gun. Don't straddle: you're paying more to play a random hand from a bad seat.</li>
        <li><b>Phones:</b> not while you're in a hand.</li></ul>
      <p class="sub">From the poker room's October 2026 rules and PokerAtlas in December 2026. Check the board at the desk, these change.</p></div>

    <div class="card-box" data-sec="basics"><h3>The basics</h3>
      <p><b>bb (big blind)</b> is the unit for bet sizes. "Raise to 2.5bb" means 2.5 times the big blind. At a ₮0.10 table, 2.5bb is ₮0.25.</p>
      <p>A hand has four betting rounds: <b>preflop</b> (only your 2 cards), the <b>flop</b> (3 shared cards), the <b>turn</b> (4th card), and the <b>river</b> (5th card).
      If two or more players are still in after the river, it's a <b>showdown</b>: cards are shown and the best hand wins.</p>
      <p>Bets are described as a fraction of the pot. "Bet 1/3 pot" into ₮3 means betting ₮1.</p></div>

    <div class="card-box" data-sec="open"><h3>Positions</h3>
      <p>Your position is where you sit relative to the dealer button (D). It moves one seat clockwise every hand, so everyone plays every position.
      <b>Acting later is a big advantage</b>, for three reasons:</p>
      <ul>
        <li><b>Information.</b> You see what everyone before you did. Out of position you have to guess.</li>
        <li><b>Fewer players left to have a big hand.</b> From EP, six players still act after your raise, and any of them can wake up with something strong. From the button only the two blinds are left, so steals work far more often.</li>
        <li><b>Control.</b> The last player to act decides how a round ends: take a free card, check back a medium hand to keep the pot small, or bet when everyone has shown weakness.</li>
      </ul>
      ${positionsSVG()}
      <div class="legend"><span><i style="background:var(--red)"></i>Early: many players still to act after you, so play only strong hands</span>
        <span><i style="background:var(--orange)"></i>Middle</span>
        <span><i style="background:var(--green)"></i>Late: you act last after the flop, so you can play more hands</span>
        <span><i style="background:var(--blue)"></i>Blinds: forced bets, and the worst seats after the flop</span></div>
      <table style="margin-top:12px">
        <tr><th>Seat</th><th>Name</th><th class="n">Players after you, before the flop</th><th>After the flop</th><th class="n">Opens (ante)</th><th class="n">Opens (no ante)</th><th>What to know</th></tr>
        ${SEAT_INFO.map(([seat, name, after, post, note]) => {
          const open = fmt => OPEN_RANGES[fmt][seat] ? Math.round(100 * handShare(OPEN_RANGES[fmt][seat])) + "%" : "–";
          return `<tr><td><b>${seat}</b></td><td>${name}</td><td class="n">${after}</td><td>${post}</td><td class="n">${open("ante")}</td><td class="n">${open("std")}</td><td>${note}</td></tr>`;
        }).join("")}
      </table>
      ${HH ? `<p class="sub" style="margin-top:10px">For comparison, you played ${toStats(HH.hero).vpip}% of your hands in your loaded hand history. The widest chart below, the button at ante tables, opens ${Math.round(100 * handShare(OPEN_RANGES.ante.BTN))}%, and that seat is only one hand in seven.</p>` : ""}
      <p class="sub">Live tables usually seat 9 or 10. The extra seats come at the front (UTG+1, UTG+2, lojack), so treat every seat before the hijack as EP.</p></div>

    <div class="card-box" data-sec="open"><h3>Opening ranges</h3>
      <p>An <b>opening range</b> is the list of hands you raise with when <b>everyone before you has folded</b> (also called "raise first in"). Fold everything else.
      Don't limp: raising wins the pot outright more often, and builds a bigger pot when you have the better hand.</p>
      <p><b>Size:</b> $10 at live 1/2, because live players call so much. About 3bb online. The coach at the practice table uses exactly these charts.</p>
      <p><b>Why the ante charts are so much wider:</b> at your CoinPoker tables every player antes 1bb, so a full table's pot is already 9bb before anyone acts (7 antes plus the two blinds).
      A 3bb raise risks 3 to win 9, so it profits if everyone folds just 25% of the time. Without antes the pot is only 1.5bb, and a 2.5bb raise needs everyone to fold 63% of the time, so you need stronger hands.</p>
      <div id="openChart"></div>
      <p class="sub">How to read the grid: pairs run down the diagonal, suited hands (s) are above it and offsuit hands (o) below it. A pair counts as 6 suit combinations, a suited hand 4 and an offsuit hand 12, out of 1,326 starting hands in total.</p>
      <p class="sub">These charts only cover hands where nobody has acted yet. If someone has already raised, play much tighter: practise those spots in <b>Train → Someone raised</b>. If someone has limped, see the next section.</p></div>

    <div class="card-box" data-sec="limp"><h3>When players limp</h3>
      <p>A <b>limp</b> is just calling the big blind instead of raising. Limpers usually hold weak or medium hands, and they usually call a raise too, so these pots tend to have three or more players.
      That changes which hands you want: hands that only make one pair get worse, and hands that make sets, straights and flushes get better.</p>
      <table>
        <tr><th>Your situation</th><th>What to do</th></tr>
        <tr><td>A strong hand (green): ${LIMPED_POT_TEXT.raise}</td><td>Raise to $10 plus $2 per limper (3bb plus 1bb per limper online). You either win the pot now or play it with the best hand.</td></tr>
        <tr><td>A small pair, suited ace or suited connector (blue)</td><td><b>Limp behind</b>: call 1bb, and give up if you miss the flop. Hit a set, straight or flush and limpers will pay you off.</td></tr>
        <tr><td>A weak offsuit hand (grey), even one in your opening chart</td><td>Fold. Hands like A8o, KTo or QTo make one pair with a weak kicker, which loses to someone in a multiway pot.</td></tr>
        <tr><td>Exactly one limper, and you're in the CO or on the button</td><td>Raise your whole opening range to <b>isolate</b> them: you'll usually play one-on-one, in position, against a weak hand.</td></tr>
        <tr><td>You're in the big blind</td><td>Check the weak hands and see a free flop; raise only the green hands.</td></tr>
      </table>
      ${limpChartHTML()}
      <p style="margin-top:10px"><b>After the flop in a multiway pot</b></p>
      <ul>
        <li><b>Don't bluff.</b> With three or four players, someone usually has a piece of the board.</li>
        <li><b>Bet your strong hands.</b> Limpers call too much, so bet two pair, sets, and top pair with a good kicker for about ½–¾ of the pot on each street.</li>
        <li><b>One pair is worth less.</b> Top pair with a weak kicker is often beaten when several players continue. Keep the pot small and fold it to a big raise.</li>
        <li><b>Chase draws only when it's cheap.</b> Call small bets with a flush or straight draw; fold to big ones.</li>
      </ul>
      <p class="sub">The coach at the practice table follows these same rules when players limp.</p></div>

    <div class="card-box" data-sec="stats"><h3>The stats</h3>
      <p>Each stat is a percentage of the times something <i>could</i> have happened. They mean little until there are enough hands behind them; see the Hands count on the profile.</p>
      <table><tr><th>Stat</th><th>What it measures</th><th>If HIGH</th><th>If LOW</th></tr>${statRows}</table>
      <p style="margin-top:10px"><b>The one rule behind every quiz answer:</b> bluff players who fold, bet your good hands against players who call, and believe tight players when they suddenly get aggressive.</p></div>

    <div class="card-box" data-sec="basics"><h3>Poker words</h3><dl>
      ${term("Hero / Villain", "You / the opponent you're up against.")}
      ${term("Open / raise", "Put in the first raise before the flop.")}
      ${term("Limp", "Just call the big blind before the flop instead of raising. A weak play when you're first in.")}
      ${term("Limp behind", "Call after other players have already limped. Fine with hands that play well in multiway pots.")}
      ${term("Isolate", "Raise over a limper so you play the pot one-on-one against their weak hand.")}
      ${term("In / out of position", "In position: you act after your opponent on every street after the flop. Out of position: you act first.")}
      ${term("3-bet / 4-bet", "The re-raise after someone raises (3-bet), and the re-raise after that (4-bet).")}
      ${term("C-bet", "Continuation bet: the player who raised before the flop bets the flop too.")}
      ${term("Float", "Call a bet with a weak hand, planning to win later when the bettor gives up.")}
      ${term("Check-raise", "Check, then raise after an opponent bets. Usually shows strength.")}
      ${term("Check behind", "Check when you're the last to act, so the round ends with no bet.")}
      ${term("Value bet", "Betting because you think a worse hand will call.")}
      ${term("Bluff", "Betting with a weak hand so that a better hand folds.")}
      ${term("Showdown value", "Your hand can win at showdown without betting, e.g. a middle pair.")}
      ${term("Air", "A hand with nothing: no pair, no draw.")}
      ${term("Steal", "Raising from a late seat mainly to win the blinds.")}
      ${term("Range", "All the hands a player could have in a spot, based on how they've played.")}
      ${term("Top pair / kicker", "Top pair: you paired the highest card on the board. Kicker: your other card, which breaks ties.")}
      ${term("Overcards", "Your cards are both higher than every card on the board.")}
      ${term("Draw", "A hand that needs more cards to become strong, e.g. four cards to a flush.")}
      ${term("Suited / offsuit", "Your two cards are the same suit (s) or different suits (o). A5s = ace-five suited.")}
      ${term("Calling station", "A player who calls almost everything and rarely folds.")}
      ${term("Nit", "A very tight player who only plays strong hands.")}
    </dl></div>`;
  const tab = t => {
    learnTab = t;
    $("learnView").querySelectorAll("[data-sec]").forEach(x => { x.hidden = x.dataset.sec !== t; });
    $("lTabs").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.l === t));
  };
  $("lTabs").querySelectorAll("button").forEach(b => b.onclick = () => tab(b.dataset.l));
  tab(learnTab);
  renderOpenChart();
}

