// 后台 Service Worker：负责评分查询、缓存与并发控制。
// 内容脚本只做标题解析与标签注入，所有网络请求集中在这里。

import { getCacheTtlMs, getRatings, gradeFromScore } from "./ratings.js";

// v4：精准匹配（英文优先 + 词元/2-gram + 代数校验 + 页面 AppID 直连），淘汰旧缓存
const CACHE_KEY = "fgr-cache-v4";
const FALLBACK_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 800;
const MAX_CONCURRENT = 3;

const inflight = new Map();
let active = 0;
const waiting = [];

async function withSlot(task) {
  if (active >= MAX_CONCURRENT) {
    await new Promise((resolve) => waiting.push(resolve));
  }
  active++;
  try {
    return await task();
  } finally {
    active--;
    const next = waiting.shift();
    if (next) next();
  }
}

function normalizeKey(value) {
  return String(value || "").trim().toLowerCase();
}

async function readCache() {
  try {
    const data = await chrome.storage.local.get(CACHE_KEY);
    return data?.[CACHE_KEY] || {};
  } catch {
    return {};
  }
}

async function writeCache(cache) {
  const entries = Object.entries(cache);
  if (entries.length > MAX_ENTRIES) {
    entries.sort((a, b) => (b[1].fetchedAt || 0) - (a[1].fetchedAt || 0));
    for (const [key] of entries.slice(MAX_ENTRIES)) delete cache[key];
  }
  try {
    await chrome.storage.local.set({ [CACHE_KEY]: cache });
  } catch {
    // 存储失败不影响本次返回
  }
}

let opening;
async function gameScore(appid) {
  if (!await chrome.offscreen.hasDocument()) {
    opening ??= chrome.offscreen.createDocument({
      url: "src/offscreen.html",
      reasons: ["DOM_SCRAPING"],
      justification: "小黑盒搜索无评分时，读取对应官方游戏页显示的分数"
    }).finally(() => { opening = null; });
  }
  await opening;
  return chrome.runtime.sendMessage({ type: "FGR_GAME_PAGE", appid });
}

async function lookup(candidates, previous, steamAppid) {
  const payload = await getRatings(candidates, { steamAppid });
  const appid = steamAppid || payload.matched?.appid || previous?.data.steam?.appid || previous?.data.matched?.appid;
  if (!payload.heybox && appid) {
    const score = await gameScore(appid).catch(() => null);
    if (score) {
      payload.heyboxAuthRequired = false;
      payload.heybox = { appid, name: payload.matched?.name || previous?.data.steam?.name || payload.query, score };
      payload.errors = payload.errors?.filter(e => !e.startsWith("小黑盒")) || [];
      if (!payload.errors.length) payload.errors = null;
    } else {
      payload.errors ??= [];
      payload.errors.push("小黑盒游戏页暂无评分或需要登录");
    }
  }
  const steam = payload.steam
    ? {
        ...payload.steam,
        grade: gradeFromScore(payload.steam.score, payload.steam.total || 0)
      }
    : null;
  // 小黑盒搜索接口不返回评分数，数量门槛放行，仅按分数分级
  const heybox = payload.heybox
    ? {
        ...payload.heybox,
        grade: gradeFromScore(Number(payload.heybox.score) * 10, Number.POSITIVE_INFINITY)
      }
    : null;
  const found = steam?.score != null || Boolean(heybox?.score);
  return { ...payload, steam, heybox, found };
}

const REFRESH = "fgr-refresh";
let generation = 0;
let writes = Promise.resolve();

function serialize(task) {
  const result = writes.then(task);
  writes = result.catch(() => {});
  return result;
}

function expired(entry) {
  if (!entry.candidates && !entry.data.heybox && !entry.retryAt) return true;
  return Date.now() >= (entry.retryAt ?? entry.expiresAt ?? (entry.fetchedAt + FALLBACK_TTL_MS));
}

function refresh(key, candidates, previous, steamAppid = null) {
  if (inflight.has(key)) return inflight.get(key);
  const epoch = generation;
  const request = withSlot(async () => {
    if (epoch !== generation) return { found: false };
    const data = await lookup(candidates, previous, steamAppid);
    const stale = Boolean(data.errors?.length && previous &&
      ((previous.data.steam?.score != null && data.steam?.score == null) || (previous.data.heybox && !data.heybox)));
    if (stale) {
      if (data.steam?.score == null) data.steam = previous.data.steam;
      data.heybox ??= previous.data.heybox;
      data.found = true;
      data.stale = true;
    }
    await serialize(async () => {
      if (epoch !== generation) return;
      const cache = await readCache();
      const fetchedAt = stale ? previous.fetchedAt : Date.now();
      const ttl = getCacheTtlMs(data);
      if (!ttl) {
        if (previous) {
          delete cache[key];
          await writeCache(cache);
        }
        return;
      }
      const entry = { fetchedAt, data, candidates, steamAppid, expiresAt: Date.now() + ttl };
      await writeCache({ ...cache, [key]: entry });
    });
    return { ...data, cached: false };
  }).finally(() => {
    if (inflight.get(key) === request) inflight.delete(key);
  });
  inflight.set(key, request);
  return request;
}

async function query(candidates, id) {
  const steamAppid = Number.isSafeInteger(id) && id > 0 ? id : null;
  const key = steamAppid ? `appid:${steamAppid}` : normalizeKey(candidates[0]);
  const cache = await readCache();
  const hit = Object.hasOwn(cache, key) ? cache[key] : null;
  if (hit && !expired(hit)) return { ...hit.data, cached: true };
  return refresh(key, candidates, hit, steamAppid);
}

// 每批处理三款，弹窗关闭后由闹钟继续，无过期项时停止。
async function refreshBatch() {
  const epoch = generation;
  const entries = Object.entries(await readCache()).filter(([, item]) => expired(item));
  if (epoch !== generation) return;
  if (!entries.length) return chrome.storage.session.remove("refreshing");
  if (entries.length > MAX_CONCURRENT) {
    await chrome.alarms.create(REFRESH, { delayInMinutes: 1 });
  }
  await chrome.storage.session.set({ refreshing: entries.length });
  try {
    if (epoch !== generation) return;
    await Promise.all(entries.slice(0, MAX_CONCURRENT).map(([key, item]) =>
      refresh(key, item.candidates || [item.data.query || key], item,
        item.steamAppid ?? (/^appid:\d+$/.test(key) ? Number(key.slice(6)) : null))));
  } finally {
    await chrome.storage.session.remove("refreshing");
  }
}

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === REFRESH) return refreshBatch();
});

chrome.windows.onRemoved.addListener(async id => {
  if ((await chrome.storage.session.get("loginWindow")).loginWindow !== id) return;
  await chrome.storage.session.remove("loginWindow");
  await serialize(async () => {
    const cache = await readCache();
    for (const item of Object.values(cache)) {
      if (!item.data.heybox || item.data.stale || item.data.heyboxAuthRequired) item.retryAt = 0;
    }
    await writeCache(cache);
  });
  await refreshBatch();
});

async function handle(message) {
  switch (message.type) {
    case "FGR_LOGIN": {
      const win = await chrome.windows.create({
        url: "https://www.xiaoheihe.cn/", type: "popup", width: 1100, height: 800
      });
      await chrome.storage.session.set({ loginWindow: win.id });
      return true;
    }
    case "FGR_CLEAR":
      generation++;
      inflight.clear();
      await chrome.alarms.clear(REFRESH);
      await serialize(() => chrome.storage.local.remove(CACHE_KEY));
      return true;
    case "FGR_REFRESH":
      await refreshBatch();
      return true;
    case "FGR_LOOKUP":
      return query(message.candidates || [message.query], Number(message.steamAppid));
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type !== "FGR_LOOKUP" && sender.url !== chrome.runtime.getURL("src/popup.html")) return;
  handle(message).then(sendResponse, error =>
    sendResponse({ found: false, error: String(error.message || error) }));
  return true;
});
