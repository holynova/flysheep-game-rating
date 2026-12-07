// 内容脚本：解析 flysheep6.com 页面上的游戏标题，注入评分标签。
// 列表页标题形如：【VBS】无主之地4（Borderlands 4）v1.11全DLC豪华中文版
// 详情页标题为 h3.blog-title，列表页为 article > h4.entry-title。

(() => {
  const processed = new WeakSet();

  function collectUrlsFromContainer(container) {
    if (!container) return [];
    const urls = [];
    const containerStyle = container.getAttribute?.("style");
    if (containerStyle) urls.push(containerStyle);

    for (const img of container.querySelectorAll("img")) {
      for (const attr of ["src", "data-src", "data-lazy-src", "srcset"]) {
        const val = img.getAttribute(attr);
        if (val) urls.push(val);
      }
    }
    for (const link of container.querySelectorAll("a[href]")) {
      const href = link.getAttribute("href");
      if (href) urls.push(href);
    }
    for (const media of container.querySelectorAll("video, source")) {
      for (const attr of ["src", "poster", "data-src"]) {
        const val = media.getAttribute(attr);
        if (val) urls.push(val);
      }
    }
    for (const node of container.querySelectorAll("[data-url]")) {
      const val = node.getAttribute("data-url");
      if (val) urls.push(val);
    }
    for (const node of container.querySelectorAll("[style]")) {
      const val = node.getAttribute("style");
      if (val) urls.push(val);
    }
    return urls;
  }

  function getTitleTargets() {
    const targets = [];

    const detailTitle = document.querySelector("h3.blog-title");
    if (detailTitle && !processed.has(detailTitle)) {
      const container = detailTitle.closest(".detail-content") || detailTitle.parentElement;
      targets.push({
        mountAfter: detailTitle,
        title: detailTitle.textContent,
        container,
        isDetail: true
      });
    }

    for (const article of document.querySelectorAll("article")) {
      if (article.dataset.fgr) continue;
      const titleEl = article.querySelector("h4.entry-title");
      if (!titleEl || processed.has(titleEl)) continue;
      targets.push({
        mountAfter: titleEl,
        title: titleEl.textContent,
        container: article,
        article
      });
    }
    return targets;
  }

  function createLoadingBar() {
    const bar = document.createElement("div");
    bar.className = "fgr-tags";
    bar.dataset.state = "loading";
    const placeholder = document.createElement("span");
    placeholder.className = "fgr-tag fgr-grade-none";
    placeholder.textContent = "评分加载中…";
    bar.appendChild(placeholder);
    return bar;
  }

  function render(bar, data) {
    bar.textContent = "";
    bar.dataset.state = "ready";
    const { buildRatingTags, makeTag } = globalThis.FGRTags;
    for (const tag of buildRatingTags(data)) {
      bar.appendChild(makeTag(tag));
    }
  }

  async function process(target) {
    const { extractCandidates, extractSteamAppIdFromUrls } = globalThis.FGRTags;
    const candidates = extractCandidates(target.title);
    const steamAppid = extractSteamAppIdFromUrls(collectUrlsFromContainer(target.container));
    if (!candidates.length && !steamAppid) return;

    const bar = createLoadingBar();
    target.mountAfter.insertAdjacentElement("afterend", bar);

    try {
      const data = await chrome.runtime.sendMessage({
        type: "FGR_LOOKUP",
        candidates,
        steamAppid
      });
      render(bar, data);
    } catch (error) {
      render(bar, { error: String(error?.message || error) });
    }
  }

  function scan() {
    for (const target of getTitleTargets()) {
      processed.add(target.mountAfter);
      if (target.article) target.article.dataset.fgr = "1";
      process(target);
    }
  }

  let scanTimer = null;
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan();
    }, 400);
  }

  scan();
  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();
