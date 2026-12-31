// 共享评分标签构建与 DOM 渲染（经典脚本，供 content.js 与 popup.js 共用）。

((root) => {
  const HEYBOX_LOGIN_TIP =
    "小黑盒搜索接口现需登录，点击前往 xiaoheihe.cn 登录后刷新即可显示";
  const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/g;
  const LEADING_TAG_RE = /(?:【[^】]*】|\[[^\]]*\])/g;
  const EMOJI_RE = /\p{Extended_Pictographic}/gu;
  const PAREN_RE = /[（(]\s*([^（()）]+?)\s*[）)]/g;
  const TAIL_RE =
    /(?:\s*(?:v\d+(?:\.\d+)*[a-z]?|免安装|全DLC|学习版|免DVD|RUNE|TENOKE|FLT|CODEX|DOGE|SKIDROW|集成|豪华|中文版|英文版|日文版|多国语言|中文|解锁|完整版?|官方|正版|PC|绿色版|单机版|汉化版|最终版|典藏版|魔改补丁|修改器|全版本))+\s*$/i;
  const STEAM_APPID_URL_RE =
    /(?:store\.steampowered\.com\/app|steam\/apps|store_trailers)\/(\d+)/i;

  function extractCandidates(rawTitle) {
    let text = String(rawTitle || "")
      .replace(ZERO_WIDTH_RE, "")
      .replace(/\s+/g, " ")
      .trim();
    text = text.replace(LEADING_TAG_RE, " ").replace(EMOJI_RE, " ").replace(/\s+/g, " ").trim();
    if (!text) return [];

    const parenMatches = [...text.matchAll(PAREN_RE)];
    const english = parenMatches
      .map((match) => match[1].replace(ZERO_WIDTH_RE, "").trim())
      .filter((value) => /^[a-z0-9]/i.test(value) && /[a-z]/i.test(value));

    let zh = text.replace(PAREN_RE, " ").trim();
    let previous;
    do {
      previous = zh;
      zh = zh.replace(TAIL_RE, "").replace(/\s+/g, " ").trim();
    } while (zh !== previous && zh);

    const candidates = [];
    const addCandidate = (value) => {
      if (
        value &&
        value.length >= 2 &&
        !candidates.some((item) => item.toLowerCase() === value.toLowerCase())
      ) {
        candidates.push(value);
      }
    };

    for (const name of english) addCandidate(name);
    addCandidate(zh);
    return candidates;
  }

  function extractSteamAppIdFromUrls(urls) {
    if (!urls) return null;
    for (const raw of urls) {
      if (!raw) continue;
      const match = String(raw).match(STEAM_APPID_URL_RE);
      if (match) {
        const appid = Number(match[1]);
        if (Number.isSafeInteger(appid) && appid > 0) return appid;
      }
    }
    return null;
  }

  function formatCount(value) {
    const count = Number(value);
    if (!Number.isFinite(count) || count <= 0) return "";
    return count >= 10000 ? `${(count / 10000).toFixed(1)}万` : String(count);
  }

  function buildRatingTags(data) {
    const tags = [];
    const hasSteamScore =
      data?.steam?.score !== null && data?.steam?.score !== undefined;

    if (hasSteamScore) {
      const countText = formatCount(data.steam.total);
      tags.push({
        cls: `fgr-grade-${data.steam.grade}`,
        text: `Steam ${data.steam.score}%`,
        tip: `${data.steam.name || ""}，${data.steam.label}${countText ? `，${countText}条评测` : ""}，点击打开 Steam 商店页`,
        href: data.steam.appid
          ? `https://store.steampowered.com/app/${data.steam.appid}/`
          : null
      });
    }

    if (data?.heybox?.score) {
      const heyboxAppid = data.heybox.appid || data.heybox.steamAppid;
      tags.push({
        cls: `fgr-grade-${data.heybox.grade}`,
        text: `小黑盒 ${data.heybox.score}`,
        tip: `小黑盒匹配：${data.heybox.name || ""}（满分10分），点击打开小黑盒页面`,
        href: heyboxAppid
          ? `https://www.xiaoheihe.cn/app/topic/game/pc/${heyboxAppid}`
          : null
      });
    }

    if (!data?.heybox && data?.heyboxAuthRequired && tags.length) {
      tags.push({
        cls: "fgr-grade-none",
        text: "小黑盒 需登录",
        tip: HEYBOX_LOGIN_TIP,
        href: "https://www.xiaoheihe.cn/"
      });
    }

    if (!hasSteamScore && tags.length) {
      if (data?.steam?.appid) {
        tags.push({
          cls: "fgr-grade-none",
          text: "Steam 暂无评测",
          tip: `${data.steam.name || ""}，${data.steam.label || "暂无用户评测"}，点击打开 Steam 商店页`,
          href: `https://store.steampowered.com/app/${data.steam.appid}/`
        });
      } else {
        tags.push({
          cls: "fgr-grade-none",
          text: data?.errors ? "Steam 失败" : "Steam 未匹配",
          tip: Array.isArray(data?.errors) ? data.errors.join("；") : "Steam 搜索无匹配结果"
        });
      }
    }

    if (!tags.length) {
      const errorText =
        data?.error ||
        (Array.isArray(data?.errors) && data.errors.length ? data.errors.join("；") : "");
      if (errorText) {
        tags.push({
          cls: "fgr-grade-err",
          text: "查询失败",
          tip: errorText
        });
      } else if (data?.heyboxAuthRequired) {
        if (data?.steam?.appid) {
          tags.push({
            cls: "fgr-grade-none",
            text: "Steam 暂无评测",
            tip: `${data.steam.name || ""}，${data.steam.label || "暂无用户评测"}，点击打开 Steam 商店页`,
            href: `https://store.steampowered.com/app/${data.steam.appid}/`
          });
        } else {
          tags.push({
            cls: "fgr-grade-none",
            text: "Steam 未匹配",
            tip: "Steam 搜索无匹配结果"
          });
        }
        tags.push({
          cls: "fgr-grade-none",
          text: "小黑盒 需登录",
          tip: HEYBOX_LOGIN_TIP,
          href: "https://www.xiaoheihe.cn/"
        });
      } else if (data?.steam?.appid) {
        tags.push({
          cls: "fgr-grade-none",
          text: "Steam 暂无评测",
          tip: `${data.steam.name || ""}，${data.steam.label || "暂无用户评测"}，点击打开 Steam 商店页`,
          href: `https://store.steampowered.com/app/${data.steam.appid}/`
        });
      } else {
        tags.push({
          cls: "fgr-grade-none",
          text: "未收录",
          tip: "Steam 与小黑盒均未匹配到该游戏"
        });
      }
    }

    if (data?.stale) tags.push({ cls: "fgr-grade-none", text: "含上次评分", tip: "部分刷新失败，稍后自动重试" });
    return tags;
  }

  function makeTag(tag) {
    const el = document.createElement(tag.href ? "a" : "span");
    el.className = `fgr-tag ${tag.cls}`;
    el.textContent = tag.text;
    el.title = tag.tip || "";
    if (tag.href) {
      el.href = tag.href;
      el.target = "_blank";
      el.rel = "noopener noreferrer";
    }
    return el;
  }

  root.FGRTags = {
    extractCandidates,
    extractSteamAppIdFromUrls,
    formatCount,
    buildRatingTags,
    makeTag
  };
})(globalThis);
