import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_PATH = path.join(__dirname, "state.json");

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || "-1005670574971";
const CLOUDFLARE_STATUS_URL = process.env.CLOUDFLARE_STATUS_URL || "https://drama-monitor.truthsayer969.workers.dev/status";
const FORCE_RUN = process.env.FORCE_RUN === "true";
const SEND_TEST = process.env.SEND_TEST === "true";
const DRY_RUN = process.env.DRY_RUN === "true";

const WATCHLIST = [
  { title: "Bilibili Donghua", seasonType: 4, category: "Donghua", isMovie: false },
  { title: "Bilibili Dramas", seasonType: 5, category: "Drama", isMovie: false },
  { title: "Bilibili Movies", seasonType: 2, category: "Movie", isMovie: true },
];

function loadState() {
  try {
    if (fs.existsSync(STATE_PATH)) {
      return JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
    }
  } catch (e) {
    console.warn("Failed to read state.json, starting fresh:", e.message);
  }
  return {};
}

function saveState(state) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + "\n", "utf8");
}

function extractEpisodeNumber(epStr) {
  if (!epStr) return 0;
  const epMatch = epStr.match(/(?:更新至|全|第|Ep\s*)(\d+)/i) || epStr.match(/(\d+)\s*[集话]/);
  return epMatch ? parseInt(epMatch[1], 10) : 0;
}

function isGenuineNewRelease(rel, rank, seenSet, seenMap) {
  if (seenSet.has(rel.id)) return false;
  const prev = seenMap[rel.showId];
  if (prev) {
    if (rel.isMovie) return false;
    const prevNum = prev.epNum || extractEpisodeNumber(prev.episode);
    const newNum = extractEpisodeNumber(rel.episode);
    if (newNum > 0 && prevNum > 0) return newNum > prevNum;
    return prev.episode !== rel.episode && rank <= 1;
  }
  if (rank > 1) return false;
  if (rel.isMovie) return true;
  if (rel.isCompleted && rank > 0) return false;
  return true;
}

async function isDesktopAppActive() {
  if (!CLOUDFLARE_STATUS_URL || FORCE_RUN) return false;
  try {
    const res = await fetch(CLOUDFLARE_STATUS_URL, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return false;
    const json = await res.json();
    return json?.cloudflare_cron === "paused_by_desktop";
  } catch {
    return false;
  }
}

async function fetchBilibiliMainland(seasonType, category, isMovie) {
  const url = `https://api.bilibili.com/pgc/season/index/result?season_type=${seasonType}&type=1&order=0&st=${seasonType}&sort=0&page=1&pagesize=20`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
      "Referer": "https://www.bilibili.com/",
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"
    },
    signal: AbortSignal.timeout(10000)
  });

  if (!res.ok) {
    throw new Error(`Bilibili HTTP ${res.status}${res.status === 412 ? " (IP blocked by Bilibili WAF)" : ""}`);
  }
  const json = await res.json();
  if (json.code !== 0) {
    throw new Error(`Bilibili API code=${json.code} msg=${json.message || ""}`);
  }

  const list = json?.data?.list || [];
  const results = [];
  const seenIds = new Set();

  for (const item of list) {
    const showId = String(item.season_id || item.media_id || "");
    const title = (item.title || "").trim();
    if (!showId || !title || seenIds.has(showId)) continue;
    seenIds.add(showId);

    const indexShow = (item.index_show || "").trim();
    const badge = (item.badge || "").trim();

    const isNoise = ["预告", "花絮", "看点", "特辑", "片段", "敬请期待", "预约", "定档"].some(
      tag => title.includes(tag) || indexShow.includes(tag)
    );
    if (isNoise) continue;

    let tier = "Free";
    if (badge.includes("大会员") || badge.includes("VIP")) tier = "VIP";
    else if (badge.includes("付费") || badge.includes("点映")) tier = "Express VIP";

    let episode;
    if (isMovie) {
      episode = tier !== "Free" ? `${tier} Full Movie (正片)` : "Full Movie (正片)";
    } else {
      const baseEp = indexShow || "最新更新";
      episode = tier !== "Free" ? `${baseEp} (${tier})` : baseEp;
    }

    const isCompleted = isMovie || item.is_finish === 1 || indexShow.startsWith("全") || indexShow.endsWith("全");
    let poster = item.cover || "";
    if (poster.startsWith("http:")) poster = poster.replace("http:", "https:");
    const watchUrl = item.link || `https://www.bilibili.com/bangumi/play/ss${showId}`;

    results.push({
      title,
      episode,
      rawEpisode: indexShow || episode,
      tier,
      showId,
      poster,
      url: watchUrl,
      platform: "Bilibili Mainland",
      category,
      id: `bili_${showId}_${episode}`,
      isCompleted,
      isMovie
    });
  }
  return results;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function sendTelegramPhoto(item) {
  if (DRY_RUN) {
    console.log(`[DRY_RUN] Would send Telegram alert: ${item.title} | ${item.episode} | ${item.category}`);
    return;
  }
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.warn("TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not set; skipping Telegram send.");
    return;
  }

  const header = item.isMovie ? "🍿 <b>New Movie Dropped!</b>" : "🎬 <b>New Episode Dropped!</b>";
  const labelTitle = item.isMovie ? "Movie" : "Series";
  const caption = `${header}\n\n` +
    `📺 <b>${labelTitle}:</b> ${escapeHtml(item.title)}\n` +
    `📂 <b>Category:</b> ${escapeHtml(item.category)}\n` +
    `🔢 <b>Episode:</b> ${escapeHtml(item.episode)}\n` +
    `🏷️ <b>Platform:</b> ${escapeHtml(item.platform)}`;

  const photoUrl = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendPhoto`;
  const textUrl = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;

  if (item.poster) {
    try {
      const imgRes = await fetch(item.poster, {
        headers: { "Referer": "https://www.bilibili.com/", "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(8000)
      });
      if (imgRes.ok) {
        const blob = await imgRes.blob();
        const form = new FormData();
        form.append("chat_id", TELEGRAM_CHAT_ID);
        form.append("photo", blob, "poster.jpg");
        form.append("caption", caption);
        form.append("parse_mode", "HTML");
        const upRes = await fetch(photoUrl, { method: "POST", body: form });
        if (upRes.ok) return;
        console.warn("Telegram photo upload failed:", await upRes.text());
      }
    } catch (e) {
      console.warn("Poster download failed, falling back to text:", e.message);
    }
  }

  const textRes = await fetch(textUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: TELEGRAM_CHAT_ID,
      text: caption,
      parse_mode: "HTML",
      disable_web_page_preview: false
    })
  });
  if (!textRes.ok) {
    console.error("Telegram text fallback failed:", await textRes.text());
  }
}

async function main() {
  const timestamp = new Date().toISOString();
  console.log(`[${timestamp}] Starting Bilibili Mainland monitor check...`);

  if (await isDesktopAppActive()) {
    console.log("Skipping check: PC Desktop App is currently active (automatic failover).");
    return;
  }

  if (SEND_TEST) {
    console.log("SEND_TEST=true: Fetching #1 latest Bilibili Donghua to send a live test photo card...");
    const list = await fetchBilibiliMainland(4, "Donghua", false);
    if (list[0]) {
      await sendTelegramPhoto(list[0]);
      console.log(`Test alert sent: ${list[0].title} (${list[0].episode})`);
    }
    return;
  }

  const state = loadState();
  let stateChanged = false;
  let hasFatalError = false;

  for (const feed of WATCHLIST) {
    const key = `bili_st_${feed.seasonType}`;
    const prevState = state[key];
    const isInitial = !prevState;
    const seenSet = new Set(Array.isArray(prevState?.items) ? prevState.items : []);
    const seenMap = (prevState?.map && typeof prevState.map === "object") ? { ...prevState.map } : {};

    try {
      const releases = await fetchBilibiliMainland(feed.seasonType, feed.category, feed.isMovie);
      const newlyReleased = [];

      releases.forEach((rel, rank) => {
        const prevEntry = seenMap[rel.showId];
        if (!isInitial && isGenuineNewRelease(rel, rank, seenSet, seenMap)) {
          newlyReleased.push(rel);
        }
        seenSet.add(rel.id);
        const prevNum = prevEntry ? (prevEntry.epNum || extractEpisodeNumber(prevEntry.episode)) : 0;
        const currNum = extractEpisodeNumber(rel.episode);
        seenMap[rel.showId] = {
          episode: (currNum >= prevNum || !prevEntry) ? rel.episode : prevEntry.episode,
          epNum: Math.max(prevNum, currNum),
          isCompleted: !!rel.isCompleted,
          rank,
          updated: timestamp
        };
      });

      const nextFeedState = {
        items: [...seenSet].slice(-500),
        map: seenMap
      };

      if (isInitial || newlyReleased.length > 15) {
        console.log(`[${feed.title}] ${isInitial ? "Baseline recorded" : "Flood guard synced"}: ${releases.length} items (top: ${releases[0]?.title || "none"} - ${releases[0]?.episode || ""})`);
      } else if (newlyReleased.length > 0) {
        console.log(`[${feed.title}] ${newlyReleased.length} new update(s): ${newlyReleased.map(x => `${x.title} (${x.episode})`).join(", ")}`);
        for (const item of newlyReleased.slice(0, 5)) {
          await sendTelegramPhoto(item);
          await new Promise(r => setTimeout(r, 350));
        }
      } else {
        console.log(`[${feed.title}] OK (0 new updates, ${releases.length} tracked)`);
      }

      const prevJson = JSON.stringify(prevState || {});
      const nextJson = JSON.stringify(nextFeedState);
      if (prevJson !== nextJson) {
        state[key] = nextFeedState;
        stateChanged = true;
      }
    } catch (e) {
      console.error(`[${feed.title}] ERROR:`, e.message);
      hasFatalError = true;
    }
  }

  if (stateChanged && !DRY_RUN) {
    saveState(state);
    console.log("Updated state.json.");
  }

  if (hasFatalError) {
    process.exitCode = 1;
  }
}

main();
