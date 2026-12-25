"use strict";
// Navigation between the tabs. Loaded last.

const VIEWS = ["home", "train", "table", "trips", "learn", "online"];
let view = "home", onlineTab = "mygame";

function showView(v, sub) {
  view = v;
  for (const x of VIEWS) $(x + "View").hidden = x !== v;
  document.querySelectorAll(".view").forEach(b => b.classList.toggle("on", b.dataset.view === v));
  if (v === "home") Home.show();
  if (v === "train") Train.show(sub);
  if (v === "table") Table.show();
  if (v === "trips") Trips.show();
  if (v === "learn") renderLearn();
  if (v === "online") {
    onlineTab = sub || onlineTab;
    $("quizView").hidden = onlineTab !== "quiz";
    $("mygameView").hidden = onlineTab !== "mygame";
    document.querySelectorAll("[data-online]").forEach(b => b.classList.toggle("on", b.dataset.online === onlineTab));
    if (onlineTab === "mygame") renderMyGame();
  }
  window.scrollTo(0, 0);
}

document.querySelectorAll(".view").forEach(b => b.onclick = () => showView(b.dataset.view));
document.querySelectorAll("[data-online]").forEach(b => b.onclick = () => showView("online", b.dataset.online));
showView("home");
