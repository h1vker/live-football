const fs = require("fs");
const links = JSON.parse(fs.readFileSync("links.json", "utf8"));

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));

function card(m, isLive) {
  const url =
    links[m.competition.code] ||
    "https://www.google.com/search?q=" +
      encodeURIComponent("where to watch " + m.competition.name + " live");
  const home = m.homeTeam.shortName || m.homeTeam.name;
  const away = m.awayTeam.shortName || m.awayTeam.name;
  const hs = m.score?.fullTime?.home ?? 0;
  const as = m.score?.fullTime?.away ?? 0;
  const middle = isLive
    ? `<b class="score">${hs} - ${as}</b>`
    : `<time data-utc="${esc(m.utcDate)}"></time>`;
  const btn = isLive ? "Watch now" : "Watch link";
  return `<a class="card" href="${esc(url)}" target="_blank" rel="noopener">
  <div class="comp">${esc(m.competition.name)}${isLive ? ' <span class="live">LIVE</span>' : ""}</div>
  <div class="teams"><span>${esc(home)}</span>${middle}<span>${esc(away)}</span></div>
  <div class="btn">${btn}</div>
</a>`;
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
  const live = matches.filter((m) => ["IN_PLAY", "PAUSED", "LIVE"].includes(m.status));
  const soon = matches
    .filter((m) => ["TIMED", "SCHEDULED"].includes(m.status))
    .sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate));

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="120">
<title>Live Football</title>
<style>
body{margin:0;padding:16px;font-family:system-ui,sans-serif;background:#0f1115;color:#eee;max-width:600px;margin:auto}
h1{font-size:22px} h2{font-size:16px;color:#9aa4b2;margin-top:24px}
.card{display:block;color:inherit;text-decoration:none;background:#1a1d24;border-radius:12px;padding:14px;margin:10px 0}
.comp{font-size:12px;color:#9aa4b2;margin-bottom:8px}
.teams{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:16px}
.teams time{font-size:13px;color:#9aa4b2;text-align:center}
.score{font-size:20px}
.live{background:#e11d48;color:#fff;border-radius:4px;padding:1px 6px;font-size:11px;margin-left:6px}
.btn{text-align:center;background:#16a34a;color:#fff;padding:10px;border-radius:8px;margin-top:12px;font-weight:600}
.none{color:#9aa4b2}
</style></head><body>
<h1>⚽ Live Football</h1>
<h2>Playing now</h2>
${live.length ? live.map((m) => card(m, true)).join("\n") : '<p class="none">No live matches right now.</p>'}
<h2>Coming up (Pakistan time)</h2>
${soon.length ? soon.map((m) => card(m, false)).join("\n") : '<p class="none">Nothing else scheduled.</p>'}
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
