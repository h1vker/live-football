const fs = require("fs");
const links = JSON.parse(fs.readFileSync("links.json", "utf8"));
const cfg = fs.existsSync("notify.json")
  ? JSON.parse(fs.readFileSync("notify.json", "utf8"))
  : { enabled: false, competitions: [] };

const PAGE = "https://h1vker.github.io/live-football/";
const LIVE = ["IN_PLAY", "PAUSED", "LIVE"];
const UPCOMING = ["TIMED", "SCHEDULED"];

let state = { reminded: [], live: [], day: "", count: 0 };
try {
  state = { ...state, ...JSON.parse(fs.readFileSync("notified.json", "utf8")) };
} catch {}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));

const names = (m) => ({
  home: m.homeTeam.shortName || m.homeTeam.name,
  away: m.awayTeam.shortName || m.awayTeam.name,
});
const ytLink = (h, a) =>
  "https://www.youtube.com/results?search_query=" + encodeURIComponent(h + " vs " + a + " live");
const tamashaLink = (h, a) =>
  "https://www.google.com/search?q=" + encodeURIComponent(h + " vs " + a + " live Tamasha app");
const kick = (m) =>
  new Date(m.utcDate).toLocaleTimeString("en-GB", {
    timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hour12: true,
  }) + " PKT";

async function notify(matches) {
  if (!cfg.enabled || !process.env.WA_DISPATCH_TOKEN) {
    console.log("Notify skipped (disabled or no token).");
    return;
  }
  const now = Date.now();
  const allowed = (m) => (cfg.competitions || []).includes(m.competition.code);

  const liveNew = matches.filter(
    (m) =>
      LIVE.includes(m.status) &&
      allowed(m) &&
      !state.live.includes(m.id) &&
      new Date(m.utcDate).getTime() >= now - 25 * 60000
  );
  const soonNew = matches.filter((m) => {
    const t = new Date(m.utcDate).getTime();
    return (
      UPCOMING.includes(m.status) &&
      allowed(m) &&
      !state.reminded.includes(m.id) &&
      t > now &&
      t - now <= 35 * 60000
    );
  });
  console.log("Notify check: live", liveNew.length, "soon", soonNew.length);
  if (!liveNew.length && !soonNew.length) return;

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
  if (state.day !== today) {
    state.day = today;
    state.count = 0;
  }
  if (state.count >= (cfg.maxPerDay || 8)) {
    console.log("Daily message limit reached.");
    return;
  }

  const lines = [];
  if (liveNew.length) {
    lines.push("🔴 LIVE NOW", "");
    liveNew.slice(0, 4).forEach((m) => {
      const n = names(m);
      lines.push(`⚽ ${n.home} vs ${n.away} (${m.competition.name})`);
      if (links[m.competition.code]) lines.push(`🔗 Official: ${links[m.competition.code]}`);
      lines.push(`▶ YouTube: ${ytLink(n.home, n.away)}`);
      lines.push(`📺 Tamasha: ${tamashaLink(n.home, n.away)}`, "");
    });
    if (liveNew.length > 4) lines.push(`+${liveNew.length - 4} more matches live`, "");
  }
  if (soonNew.length) {
    lines.push("⏰ STARTING SOON", "");
    soonNew.slice(0, 4).forEach((m) => {
      const n = names(m);
      lines.push(`⚽ ${n.home} vs ${n.away} at ${kick(m)} (${m.competition.name})`);
    });
    if (soonNew.length > 4) lines.push(`+${soonNew.length - 4} more matches soon`);
    lines.push("");
  }
  lines.push("All matches: " + PAGE);
  const message = lines.join("\n");

  const res = await fetch(
    "https://api.github.com/repos/h1vker/wa-sender/actions/workflows/wa.yml/dispatches",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + process.env.WA_DISPATCH_TOKEN,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref: "main", inputs: { mode: "send", message } }),
    }
  );
  if (res.status === 204) {
    console.log("Sender triggered.");
    liveNew.forEach((m) => state.live.push(m.id));
    soonNew.forEach((m) => state.reminded.push(m.id));
    state.count += 1;
    state.live = state.live.slice(-300);
    state.reminded = state.reminded.slice(-300);
  } else {
    console.error("Trigger failed:", res.status, await res.text());
  }
}

function card(m, isLive) {
  const n = names(m);
  const official = links[m.competition.code];
  const yt = ytLink(n.home, n.away);
  const tamasha = tamashaLink(n.home, n.away);
  const hs = m.score?.fullTime?.home ?? 0;
  const as = m.score?.fullTime?.away ?? 0;
  const middle = isLive
    ? `<b class="score">${hs} - ${as}</b>`
    : `<time data-utc="${esc(m.utcDate)}"></time>`;
  const officialBtn = official
    ? `<a class="btn main" href="${esc(official)}" target="_blank" rel="noopener">Official stream</a>`
    : "";
  return `<div class="card">
  <div class="comp">${esc(m.competition.name)}${isLive ? ' <span class="live">LIVE</span>' : ""}</div>
  <div class="teams"><span>${esc(n.home)}</span>${middle}<span>${esc(n.away)}</span></div>
  <div class="btns">
    ${officialBtn}
    <a class="btn free" href="${esc(tamasha)}" target="_blank" rel="noopener">Free: Tamasha</a>
    <a class="btn free" href="${esc(yt)}" target="_blank" rel="noopener">Free: YouTube</a>
  </div>
</div>`;
}

async function main() {
  const res = await fetch("https://api.football-data.org/v4/matches", {
    headers: { "X-Auth-Token": process.env.FOOTBALL_TOKEN },
  });
  if (!res.ok) {
    console.error("API error", res.status, await res.text());
    process.exit(1);
  }
  const data = await res.json();
  const matches = data.matches || [];

  try {
    await notify(matches);
  } catch (e) {
    console.error("Notify error:", e?.message || e);
  }
  fs.writeFileSync("notified.json", JSON.stringify(state));

  const live = matches.filter((m) => LIVE.includes(m.status));
  const soon = matches
    .filter((m) => UPCOMING.includes(m.status))
    .sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate));

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="120">
<title>Live Football</title>
<style>
body{margin:0;padding:16px;font-family:system-ui,sans-serif;background:#0f1115;color:#eee;max-width:600px;margin:auto}
h1{font-size:22px} h2{font-size:16px;color:#9aa4b2;margin-top:24px}
.card{background:#1a1d24;border-radius:12px;padding:14px;margin:10px 0}
.comp{font-size:12px;color:#9aa4b2;margin-bottom:8px}
.teams{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:16px}
.teams time{font-size:13px;color:#9aa4b2;text-align:center}
.score{font-size:20px}
.live{background:#e11d48;color:#fff;border-radius:4px;padding:1px 6px;font-size:11px;margin-left:6px}
.btns{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.btn{flex:1 1 40%;text-align:center;color:#fff;text-decoration:none;padding:10px;border-radius:8px;font-weight:600;font-size:14px}
.main{background:#16a34a;flex-basis:100%}
.free{background:#2563eb}
.none{color:#9aa4b2}
.note{font-size:12px;color:#9aa4b2;margin-top:24px}
</style></head><body>
<h1>⚽ Live Football</h1>
<h2>Playing now</h2>
${live.length ? live.map((m) => card(m, true)).join("\n") : '<p class="none">No live matches right now.</p>'}
<h2>Coming up (Pakistan time)</h2>
${soon.length ? soon.map((m) => card(m, false)).join("\n") : '<p class="none">Nothing else scheduled.</p>'}
<p class="note">Free buttons open a search. Availability depends on the match.</p>
<script>
document.querySelectorAll("time[data-utc]").forEach(function(t){
  t.textContent = new Date(t.dataset.utc).toLocaleString("en-GB", {timeZone:"Asia/Karachi", weekday:"short", hour:"2-digit", minute:"2-digit", hour12:true}) + " PKT";
});
</script>
</body></html>`;

  fs.writeFileSync("index.html", html);
  console.log("Live:", live.length, "Upcoming:", soon.length);
}

main();
