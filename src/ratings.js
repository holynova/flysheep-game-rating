// 评分查询核心逻辑，移植自 holynova/game-rating-lookup（MIT）。
// 数据源：Steam Store Web API（SearchSuggestions / GetItems），小黑盒游戏搜索接口。

const STEAM_LABELS = {
  "Overwhelmingly Positive": "好评如潮",
  "Very Positive": "特别好评",
  Positive: "好评",
  "Mostly Positive": "多半好评",
  Mixed: "褒贬不一",
  "Mostly Negative": "多半差评",
  Negative: "差评",
  "Very Negative": "特别差评",
  "Overwhelmingly Negative": "差评如潮",
  "No user reviews": "暂无用户评测"
};

// matchScore 低于该值的搜索结果视为不相关，避免张冠李戴
const MIN_MATCH_SCORE = 55;
const STEAM_MATCH_THRESHOLD = 72;
const HIGH_CONFIDENCE_SCORE = 92;
const CACHE_TTL_FULL_MS = 14 * 24 * 60 * 60 * 1000;
const CACHE_TTL_PARTIAL_MS = 10 * 60 * 1000;
const CACHE_TTL_MISS_MS = 24 * 60 * 60 * 1000;

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/g;
const ROMAN_MAP = {
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10
};

export function normalizeTitle(value) {
  return String(value || "")
    .replace(ZERO_WIDTH_RE, "")
    .toLowerCase()
    .replace(
      /[\u2122\u00ae\u00a9:：'"`\u2018\u2019\u201c\u201d()[\]{}.,，。!！?？·\u00b7\u2022\u2013\u2014&/\\|+~\-_\s]/g,
      ""
    )
    .replace(/demo|试玩版|试用版|ost|soundtrack|原声带/g, "");
}

function hasCjk(value) {
  return /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/.test(String(value || ""));
}

function isAsciiQuery(value) {
  const cleaned = String(value || "").replace(ZERO_WIDTH_RE, "").trim();
  return Boolean(cleaned) && /^[\x00-\x7F]+$/.test(cleaned);
}

function extractSequelNumbers(value) {
  const cleaned = String(value || "")
    .replace(ZERO_WIDTH_RE, "")
    .replace(/\bv\d+(?:\.\d+)*[a-z]?\b/gi, " ")
    .replace(/(\d),(?=\d{3}\b)/g, "$1");

  const nums = new Set();

  for (const match of cleaned.matchAll(/(?<![\d.])(\d+)(?![\d.%a-zA-Z])/g)) {
    const num = Number(match[1]);
    if (num >= 2 && num <= 20) nums.add(num);
  }

  for (const match of cleaned.matchAll(/(?<![a-z0-9])(ii|iii|iv|vi|vii|viii|ix)(?![a-z0-9])/gi)) {
    nums.add(ROMAN_MAP[match[1].toLowerCase()]);
  }

  for (const match of cleaned.matchAll(
    /(?:[\u4e00-\u9fff]|\S\s+)(v|x)(?=$|[\s:：\-–—/|)\]])/gi
  )) {
    const token = match[1];
    const rest = cleaned.slice(match.index + match[0].length);
    if (token === "x" && /^\s+\S/.test(rest)) continue;
    nums.add(ROMAN_MAP[token.toLowerCase()]);
  }

  return nums;
}

function hasSequelConflict(query, candidate) {
  const qNums = extractSequelNumbers(query);
  const cNums = extractSequelNumbers(candidate);
  if (qNums.size !== cNums.size) return true;
  for (const num of qNums) {
    if (!cNums.has(num)) return true;
  }
  return false;
}

function tokenizeAscii(value) {
  const cleaned = String(value || "")
    .replace(ZERO_WIDTH_RE, "")
    .replace(/[\u2122\u00ae\u00a9]/g, "")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/\b(?:demo|ost|soundtrack)\b/gi, " ")
    .replace(/([a-z])(\d)/gi, "$1 $2")
    .replace(/(\d)([a-z])/gi, "$1 $2")
    .toLowerCase();

  return cleaned
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((token, idx) => {
      if (token === "v" || token === "x") {
        return idx > 0 ? String(ROMAN_MAP[token]) : token;
      }
      return ROMAN_MAP[token] ? String(ROMAN_MAP[token]) : token;
    });
}

function getBigrams(value) {
  const bigrams = new Set();
  for (let i = 0; i < value.length - 1; i++) {
    bigrams.add(value.slice(i, i + 2));
  }
  return bigrams;
}

export function scoreName(query, candidate) {
  if (hasSequelConflict(query, candidate)) return 0;

  const q = normalizeTitle(query);
  const c = normalizeTitle(candidate);
  if (!q || !c) return 0;
  if (q === c) return 100;

  if (q.length >= 2) {
    const rawCandidate = String(candidate || "").replace(ZERO_WIDTH_RE, "");
    const segments = rawCandidate
      .split(/[:：/|–—]|\s+-\s+/)
      .map((seg) => seg.trim())
      .filter(Boolean);
    if (
      segments.length >= 2 &&
      segments.some((seg) => hasCjk(seg)) &&
      segments.some((seg) => !hasCjk(seg) && /[a-z]/i.test(seg)) &&
      segments.some((seg) => normalizeTitle(seg) === q)
    ) {
      return HIGH_CONFIDENCE_SCORE;
    }
  }

  if (isAsciiQuery(query) && !hasCjk(candidate)) {
    const qTokens = tokenizeAscii(query);
    const cTokens = tokenizeAscii(candidate);
    if (!qTokens.length || !cTokens.length) return 0;
    if (qTokens.join(" ") === cTokens.join(" ")) return 100;

    const qSet = new Set(qTokens);
    const cSet = new Set(cTokens);
    let overlap = 0;
    for (const token of qSet) {
      if (cSet.has(token)) overlap += 1;
    }
    if (overlap === qSet.size && qTokens.length / cTokens.length >= 0.65) {
      return Math.round(65 + (qTokens.length / cTokens.length) * 30);
    }
    const dice = (2 * overlap) / (qSet.size + cSet.size);
    return Math.round(dice * 85);
  }

  if (c.includes(q) || q.includes(c)) {
    const ratio = Math.min(q.length, c.length) / Math.max(q.length, c.length);
    return Math.round(ratio * 92);
  }

  const qBigrams = getBigrams(q);
  const cBigrams = getBigrams(c);
  if (!qBigrams.size || !cBigrams.size) return 0;
  let overlap = 0;
  for (const bg of qBigrams) {
    if (cBigrams.has(bg)) overlap += 1;
  }
  const dice = (2 * overlap) / (qBigrams.size + cBigrams.size);
  return Math.round(dice * 85);
}

function exactTitleBoost(query, candidate) {
  return !hasSequelConflict(query, candidate) && normalizeTitle(query) === normalizeTitle(candidate)
    ? 45
    : 0;
}

function secondaryTitlePenalty(name) {
  const value = String(name || "").toLowerCase();
  const secondaryTerms = ["redmod", "bonus content", "soundtrack", "demo", "dlc", "ost"];
  return secondaryTerms.some((term) => value.includes(term)) ? 55 : 0;
}

function extractStoreSlug(item) {
  if (item?.store_url_slug) return String(item.store_url_slug);
  const path = String(item?.store_url_path || "");
  const match = path.match(/^app\/\d+\/([^/?#]+)/i);
  return match ? match[1] : "";
}

function parseStoreItemReviews(item) {
  const summary = item?.reviews?.summary_filtered;
  if (!summary) return null;
  const total = Number(summary.review_count || 0);
  const rawPercent = summary.percent_positive;
  const score =
    total > 0 &&
    rawPercent !== null &&
    rawPercent !== undefined &&
    rawPercent !== "" &&
    Number.isFinite(Number(rawPercent))
      ? Number(rawPercent)
      : null;
  const rawLabel = summary.review_score_label || "";
  const label = STEAM_LABELS[rawLabel] || rawLabel || "暂无用户评测";

  return {
    appid: Number(item.appid),
    name: item.name || "",
    label,
    positive: 0,
    negative: 0,
    total,
    score
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, options = {}) {
  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const init = {
        signal: controller.signal,
        headers: { accept: "application/json,text/plain,*/*" }
      };
      if (options.credentials) init.credentials = options.credentials;
      const response = await fetch(url, init);
      if (!response.ok) {
        const error = new Error(`${response.status} from ${url.hostname}`);
        if (response.status >= 400 && response.status < 500) error.noRetry = true;
        throw error;
      }
      return await response.json();
    } catch (error) {
      const normalized =
        error?.name === "AbortError" ? new Error(`查询超时: ${url.hostname}`) : error;
      if (normalized?.noRetry || attempt >= maxAttempts) throw normalized;
      await sleep(400);
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function searchSteam(query) {
  const url = new URL("https://api.steampowered.com/IStoreQueryService/SearchSuggestions/v1/");
  url.searchParams.set(
    "input_json",
    JSON.stringify({
      search_term: query,
      max_results: 15,
      context: {
        language: isAsciiQuery(query) ? "english" : "schinese",
        country_code: "US"
      },
      data_request: {
        include_reviews: true
      }
    })
  );

  const data = await fetchJson(url);
  const items = Array.isArray(data?.response?.store_items) ? data.response.store_items : [];
  const ranked = items
    .filter((item) => item?.appid && item?.name && (item.type === undefined || item.type === 0))
    .map((item, index) => {
      const slug = extractStoreSlug(item);
      const slugName = slug ? slug.replace(/_/g, " ") : "";
      const bestNameScore = Math.max(
        scoreName(query, item.name),
        slugName ? scoreName(query, slugName) : 0
      );
      const bestExactBoost = Math.max(
        exactTitleBoost(query, item.name),
        slugName ? exactTitleBoost(query, slugName) : 0
      );

      return {
        ...item,
        id: Number(item.appid),
        appid: Number(item.appid),
        store_url_slug: slug,
        nameScore: bestNameScore,
        reviews: parseStoreItemReviews(item),
        matchScore:
          bestNameScore +
          bestExactBoost +
          Math.max(0, 90 - index * 20) -
          secondaryTitlePenalty(item.name)
      };
    })
    .sort((a, b) => b.matchScore - a.matchScore);

  return ranked[0] || null;
}

export async function getSteamReviews(appid) {
  const url = new URL("https://api.steampowered.com/IStoreBrowseService/GetItems/v1/");
  url.searchParams.set(
    "input_json",
    JSON.stringify({
      ids: [{ appid: Number(appid) }],
      context: {
        language: "schinese",
        country_code: "US"
      },
      data_request: {
        include_reviews: true
      }
    })
  );

  const data = await fetchJson(url);
  const item = Array.isArray(data?.response?.store_items) ? data.response.store_items[0] : null;
  const parsed = item ? parseStoreItemReviews(item) : null;
  if (!parsed) throw new Error(`Steam 未返回评测数据 (appid ${appid})`);
  return parsed;
}

export async function searchHeybox(query, steamAppid = null) {
  const url = new URL("https://api.xiaoheihe.cn/game/search/");
  url.searchParams.set("os_type", "web");
  url.searchParams.set("version", "999.0.0");
  url.searchParams.set("q", query);

  const data = await fetchJson(url, { credentials: "include" });
  if (data?.status === "login") {
    const err = new Error(data.msg || "请登录后使用该功能");
    err.code = "HEYBOX_LOGIN_REQUIRED";
    throw err;
  }
  if (data?.status && data.status !== "ok") {
    throw new Error(data.msg || data.status);
  }

  const games = Array.isArray(data.result?.games) ? data.result.games : [];
  const ranked = games
    .filter((game) => game?.name && (game.score || game.score_desc))
    .map((game, index) => {
      const appid = Number(game.steam_appid || game.appid || 0);
      const exactAppidMatch = steamAppid && appid === Number(steamAppid);
      const typeBoost = game.type === "game" ? 12 : 0;
      const platformBoost =
        Array.isArray(game.platforms) && game.platforms.includes("steam") ? 8 : 0;
      return {
        ...game,
        matchScore:
          (exactAppidMatch ? 120 : 0) +
          scoreName(query, game.name) +
          exactTitleBoost(query, game.name) +
          Math.max(0, 50 - index * 10) -
          secondaryTitlePenalty(game.name) +
          typeBoost +
          platformBoost
      };
    })
    .sort((a, b) => b.matchScore - a.matchScore)
    .filter((game) => game.matchScore >= MIN_MATCH_SCORE);

  const match = ranked[0];
  if (!match) return null;

  // 小黑盒对 Steam 游戏维护着准确的 steam_appid 映射，比 Steam 中文搜索可靠
  const steamCandidate = ranked.find(
    (game) => Array.isArray(game.platforms) && game.platforms.includes("steam")
  );

  return {
    appid: match.appid || null,
    steamAppid: match.steam_appid || null,
    platforms: Array.isArray(match.platforms) ? match.platforms : null,
    name: match.name,
    score: match.score || null,
    scoreText: match.score || match.score_desc || null,
    steamAppidSuggestion: steamCandidate
      ? {
          appid: Number(steamCandidate.steam_appid || steamCandidate.appid || 0) || null,
          matchScore: steamCandidate.matchScore
        }
      : null
  };
}

// 暗黑装备色阶：金(传奇) / 紫(史诗) / 蓝(稀有) / 绿(优秀) / 白(普通)
// 评分换算为百分制；count 为评测数，未知时传 Infinity 放行数量门槛。
export function gradeFromScore(score100, count = 0) {
  if (score100 === null || score100 === undefined || Number.isNaN(score100)) return "white";
  if (score100 >= 95 && count >= 500) return "gold";
  if (score100 >= 85 && count >= 50) return "purple";
  if (score100 >= 75) return "blue";
  if (score100 >= 60) return "green";
  return "white";
}

export function getCacheTtlMs(result) {
  const hasSteamScore =
    result?.steam?.score !== null && result?.steam?.score !== undefined;
  const found =
    typeof result?.found === "boolean"
      ? result.found
      : Boolean(hasSteamScore || result?.heybox?.score);
  const hasIssue = Boolean(
    (Array.isArray(result?.errors) && result.errors.length > 0) ||
      result?.error ||
      result?.heyboxAuthRequired
  );

  if (found && !hasIssue) return CACHE_TTL_FULL_MS;
  if (found && hasIssue) return CACHE_TTL_PARTIAL_MS;
  if (!found && !hasIssue) return CACHE_TTL_MISS_MS;
  return 0;
}

function getSteamTitleScore(query, steamApp) {
  if (!steamApp) return 0;
  const slugName = steamApp.store_url_slug ? steamApp.store_url_slug.replace(/_/g, " ") : "";
  return Math.max(
    scoreName(query, steamApp.name),
    slugName ? scoreName(query, slugName) : 0
  );
}

// candidates：按优先级排列的游戏名候选（英文原名优先，中文主名兜底）。
// options.steamAppid：若页面已提取到精确 Steam AppID，直接查询评测并跳过模糊搜索。
export async function getRatings(candidates, options = {}) {
  const queries = (Array.isArray(candidates) ? candidates : [candidates]).filter(Boolean);
  const directSteamAppid =
    Number.isSafeInteger(Number(options?.steamAppid)) && Number(options.steamAppid) > 0
      ? Number(options.steamAppid)
      : null;

  let heybox = null;
  let heyboxAuthRequired = false;
  const errors = [];

  if (directSteamAppid) {
    let steam = null;
    let matched = null;
    try {
      const reviews = await getSteamReviews(directSteamAppid);
      steam = { ...reviews, name: reviews.name || queries[0] || "" };
      matched = { appid: directSteamAppid, name: steam.name, via: "page-appid" };
    } catch (error) {
      errors.push(`Steam评测: ${error.message}`);
    }

    const heyboxQuery = queries[0] || steam?.name || "";
    if (heyboxQuery) {
      try {
        heybox = await searchHeybox(heyboxQuery, directSteamAppid);
      } catch (error) {
        if (error?.code === "HEYBOX_LOGIN_REQUIRED") {
          heyboxAuthRequired = true;
        } else {
          errors.push(`小黑盒: ${error.message}`);
        }
        heybox = null;
      }
    }

    return {
      query: queries[0] || steam?.name || String(directSteamAppid),
      matched,
      steam,
      heybox: heybox && heybox.score ? heybox : null,
      heyboxAuthRequired,
      errors: errors.length ? errors : null
    };
  }

  let bestQuery = null;
  let bestSteam = null;
  let bestMatched = null;
  let bestSteamConfidence = 0;
  let bestHeybox = null;
  let bestUnreviewedSteam = null;
  let bestUnreviewedMatched = null;

  for (const query of queries) {
    let steamApp = null;
    try {
      steamApp = await searchSteam(query);
    } catch (error) {
      errors.push(`Steam搜索: ${error.message}`);
    }

    let currentHeybox = null;
    if (!heyboxAuthRequired && !bestHeybox) {
      try {
        currentHeybox = await searchHeybox(query, steamApp?.id);
        if (currentHeybox?.score) bestHeybox = currentHeybox;
      } catch (error) {
        if (error?.code === "HEYBOX_LOGIN_REQUIRED") {
          heyboxAuthRequired = true;
        } else {
          errors.push(`小黑盒: ${error.message}`);
        }
        currentHeybox = null;
      }
    }

    let currentSteam = null;
    let currentMatched = null;
    let currentConfidence = 0;

    const titleScore = getSteamTitleScore(query, steamApp);
    if (steamApp && titleScore >= STEAM_MATCH_THRESHOLD) {
      currentConfidence = titleScore;
      if (steamApp.reviews) {
        currentSteam = { ...steamApp.reviews, name: steamApp.name || steamApp.reviews.name };
        currentMatched = { appid: steamApp.id, name: steamApp.name, via: "steam" };
      } else {
        try {
          const reviews = await getSteamReviews(steamApp.id);
          currentSteam = { ...reviews, name: steamApp.name || reviews.name };
          currentMatched = { appid: steamApp.id, name: steamApp.name, via: "steam" };
        } catch (error) {
          errors.push(`Steam评测: ${error.message}`);
        }
      }
    } else {
      const suggestion = (currentHeybox || bestHeybox)?.steamAppidSuggestion;
      const heyboxSteamAppid =
        suggestion && suggestion.appid && suggestion.matchScore >= STEAM_MATCH_THRESHOLD
          ? Number(suggestion.appid)
          : 0;
      if (heyboxSteamAppid) {
        currentConfidence = Math.min(90, suggestion.matchScore);
        try {
          const reviews = await getSteamReviews(heyboxSteamAppid);
          currentSteam = { ...reviews, name: reviews.name || (currentHeybox || bestHeybox).name };
          currentMatched = { appid: heyboxSteamAppid, name: currentSteam.name, via: "heybox" };
        } catch (error) {
          errors.push(`Steam评测: ${error.message}`);
        }
      }
    }

    if (currentSteam && currentSteam.score === null) {
      if (!bestUnreviewedSteam) {
        bestUnreviewedSteam = currentSteam;
        bestUnreviewedMatched = currentMatched;
      }
    } else if (currentSteam && currentConfidence > bestSteamConfidence) {
      bestSteam = currentSteam;
      bestMatched = currentMatched;
      bestSteamConfidence = currentConfidence;
      bestQuery = query;
    }

    if (bestSteam && bestSteamConfidence >= HIGH_CONFIDENCE_SCORE) {
      break;
    }
  }

  return {
    query: bestQuery || queries[0] || "",
    matched: bestMatched || bestUnreviewedMatched,
    steam: bestSteam || bestUnreviewedSteam,
    heybox: bestHeybox && bestHeybox.score ? bestHeybox : null,
    heyboxAuthRequired,
    errors: errors.length ? errors : null
  };
}
