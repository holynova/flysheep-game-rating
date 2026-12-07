// 共享评分标签构建与 DOM 渲染（经典脚本，供 content.js 与 popup.js 共用）。

((root) => {
  const HEYBOX_LOGIN_TIP =
    "小黑盒搜索接口现需登录，点击前往 xiaoheihe.cn 登录后刷新即可显示";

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

  root.FGRTags = { formatCount, buildRatingTags, makeTag };
})(globalThis);
