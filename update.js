const fs = require("fs");
const { execSync } = require("child_process");
const links = JSON.parse(fs.readFileSync("links.json", "utf8"));
const cfg = fs.existsSync("notify.json")
  ? JSON.parse(fs.readFileSync("notify.json", "utf8"))
  : { enabled: false, competitions: [] };

const PAGE = "https://h1vker.github.io/live-football/";
const LIVE = ["IN_PLAY", "PAUSED", "LIVE"];
const UPCOMING = ["TIMED", "SCHEDULED"];
const DEAD = ["FINISHED", "POSTPONED", "CANCELLED", "SUSPENDED", "AWARDED"];
const LINE = "━━━━━━━━━━━━━━━━━━";
const MIN = 60000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let state = {
  reminded: [], live: [], highlights: [], seeded: false, day: "", count: 0, hcount: 0,
};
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
const kickoff = (m) => new Date(m.utcDate).getTime();
const kick = (m) =>
  new Date(m.utcDate).toLocaleTimeString("en-GB", {
    timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hour12: true,
  }) + " PKT";
const isLiveNow = (m) =>
  LIVE.includes(m.status) ||
  (UPCOMING.includes(m.status) && kickoff(m) <= Date.now() && Date.now() - kickoff(m) < 125 * MIN);

function buildLive(list) {
  const out = ["🔴 *LIVE NOW*", LINE, ""];
  list.slice(0, 4).forEach((m) => {
    const n = names(m);
    out.push(`⚽ *${n.home} vs ${n.away}*`, `🏆 ${m.competition.name}`, "", "*Watch here:*");
    if (links[m.competition.code]) out.push(`🔗 Official: ${links[m.competition.code]}`);
    out.push(`▶️ YouTube: ${ytLink(n.home, n.away)}`);
    out.push(`📺 Tamasha: ${tamashaLink(n.home, n.away)}`, "", LINE, "");
  });
  if (list.length > 4) out.push(`_+${list.length - 4} more matches are live_`, "");
  out.push("📋 *All matches and links:*", PAGE);
  return out.join("\n");
}

function buildSoon(list, now) {
  const out = ["⏰ *STARTING SOON*", LINE, ""];
  list.slice(0, 4).forEach((m) => {
    const n = names(m);
    const mins = Math.max(1, Math.round((kickoff(m) - now) / MIN));
    out.push(`⚽ *${n.home} vs ${n.away}*`, `🏆 ${m.competition.name}`);
    out.push(`🕘 Kickoff: ${kick(m)} (in ${mins} min)`, "");
  });
  if (list.length > 4) out.push(`_+${list.length - 4} more matches soon_`, "");
  out.push(LINE, "", "📋 *All matches and links:*", PAGE);
  return out.join("\n");
}

function buildHighlights(m) {
  const n = names(m);
  const hs = m.score?.fullTime?.home ?? 0;
  const as = m.score?.fullTime?.away ?? 0;
  const q = n.home + " vs " + n.away + " highlights " + m.competition.name;
  return [
    "🏁 *FULL TIME*",
    LINE,
    "",
    `⚽ *${n.home} ${hs} - ${as} ${n.away}*`,
    `🏆 ${m.competition.name}`,
    "",
    "🎬 *Missed it? Watch the highlights:*",
    "▶️ YouTube: https://www.youtube.com/results?search_query=" + encodeURIComponent(q),
    "",
    LINE,
    "",
    "📋 *All matches:*",
    PAGE,
  ].join("\n");
}

async function dispatch(message) {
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
    return true;
  }
  console.error("Trigger failed:", res.status, await res.text());
  return false;
}

function rollDay() {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
  if (state.day !== today) {
    state.day = today;
    state.count = 0;
    state.hcount = 0;
  }
}
const underCap = () => {
  rollDay();
  return state.count < (cfg.maxPerDay || 8);
};
const underHCap = () => {
  rollDay();
  return state.hcount < (cfg.maxHighlightsPerDay || 4);
};

async function notify(matches) {
  if (!cfg.enabled || !process.env.WA_DISPATCH_TOKEN) {
    console.log("Notify skipped (disabled or no token).");
    return;
  }
  const inList = (m) => (cfg.competitions || []).includes(m.competition.code);
  const allowed = (m) => inList(m) && !DEAD.includes(m.status);
  let sent = 0;

  if (!state.seeded) {
    matches
      .filter((m) => m.status === "FINISHED")
      .forEach((m) => state.highlights.push(m.id));
    state.seeded = true;
    console.log("First run: finished matches marked, no old highlights sent.");
  }

  let now = Date.now();
  const soon = matches.filter(
    (m) =>
      allowed(m) &&
      !state.reminded.includes(m.id) &&
      kickoff(m) - now > 14 * MIN &&
      kickoff(m) - now <= 40 * MIN
  );
  if (soon.length && underCap()) {
    if (await dispatch(buildSoon(soon, now))) {
      soon.forEach((m) => state.reminded.push(m.id));
      state.count += 1;
      sent += 1;
    }
  }

  now = Date.now();
  const pending = matches.filter(
    (m) =>
      allowed(m) &&
      !state.live.includes(m.id) &&
      kickoff(m) - now <= 14 * MIN &&
      now - kickoff(m) <= 15 * MIN
  );
  console.log("Notify check: reminders", soon.length, "kickoffs", pending.length);

  if (pending.length) {
    const first = Math.min(...pending.map(kickoff));
    const group = pending.filter((m) => kickoff(m) <= first + 3 * MIN);
    const wait = first - 40000 - Date.now();
    if (wait > 0) {
      console.log("Waiting", Math.round(wait / 1000), "seconds for kickoff");
      await sleep(wait);
    }
    if (underCap()) {
      if (await dispatch(buildLive(group))) {
        group.forEach((m) => state.live.push(m.id));
        state.count += 1;
        sent += 1;
      }
    } else {
      console.log("Daily message limit reached.");
    }
  }

  if (sent === 0 && underHCap()) {
    now = Date.now();
    const due = matches
      .filter(
        (m) =>
          inList(m) &&
          m.status === "FINISHED" &&
          !state.highlights.includes(m.id) &&
          now - kickoff(m) >= 180 * MIN &&
          now - kickoff(m) <= 20 * 60 * MIN
      )
      .sort((a, b) => kickoff(a) - kickoff(b));
    console.log("Highlights due:", due.length);
    if (due.length) {
      const m = due[0];
      if (await dispatch(buildHighlights(m))) {
        state.highlights.push(m.id);
        state.hcount += 1;
      }
    }
  }

  state.live = state.live.slice(-300);
  state.reminded = state.reminded.slice(-300);
  state.highlights = state.highlights.slice(-300);
}

function card(m, isLive) {
  const n = names(m);
  const official = links[m.competition.code];
  const yt = ytLink(n.home, n.away);
  const tamasha = tamashaLink(n.home, n.away);
  const hs = m.score?.fullTime?.home ?? 0;
  const as = m.score?.fullTime?.away ?? 0;
  const middle = isLive
    ? LIVE.includes(m.status)
      ? `<b class="score">${hs} - ${as}</b>`
      : `<b class="score">vs</b>`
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

function publish() {
  try {
    execSync("git add index.html && (git diff --staged --quiet || (git commit -m page && git push))", {
      stdio: "inherit",
    });
  } catch (e) {
    console.error("Publish error:", e.message);
  }
}

const dayStr = (d) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

async function main() {
  const url =
    "https://api.football-data.org/v4/matches?dateFrom=" + dayStr(-1) + "&dateTo=" + dayStr(1);
  const res = await fetch(url, {
    headers: { "X-Auth-Token": process.env.FOOTBALL_TOKEN },
  });
  if (!res.ok) {
    console.error("API error", res.status, await res.text());
    process.exit(1);
  }
  const data = await res.json();
  const matches = data.matches || [];
  const now = Date.now();

  const live = matches
    .filter((m) => !DEAD.includes(m.status) && isLiveNow(m))
    .sort((a, b) => kickoff(a) - kickoff(b));
  const soon = matches
    .filter((m) => UPCOMING.includes(m.status) && kickoff(m) > now)
    .sort((a, b) => kickoff(a) - kickoff(b))
    .slice(0, 12);
  const updated = new Date().toLocaleTimeString("en-GB", {
    timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hour12: true,
  });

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
<p class="note">Updated ${updated} PKT. Free buttons open a search. Availability depends on the match.</p>
<script>
document.querySelectorAll("time[data-utc]").forEach(function(t){
  t.textContent = new Date(t.dataset.utc).toLocaleString("en-GB", {timeZone:"Asia/Karachi", weekday:"short", hour:"2-digit", minute:"2-digit", hour12:true}) + " PKT";
});
</script>
</body></html>`;

  fs.writeFileSync("index.html", html);
  console.log("Live:", live.length, "Upcoming:", soon.length);
  publish();

  try {
    await notify(matches);
  } catch (e) {
    console.error("Notify error:", e?.message || e);
  }
  fs.writeFileSync("notified.json", JSON.stringify(state));
}

main();
