// FlySheep 评分标签：扩展弹窗交互脚本

const CACHE_KEY = "fgr-cache-v4";

const cacheCountEl = document.getElementById("cache-count");
const clearCacheBtn = document.getElementById("clear-cache-btn");
const searchForm = document.getElementById("search-form");
const searchInput = document.getElementById("search-input");
const searchBtn = document.getElementById("search-btn");
const searchResultEl = document.getElementById("search-result");
const resultNameEl = document.getElementById("result-name");
const resultTagsEl = document.getElementById("result-tags");

function renderTags(container, data) {
  container.textContent = "";
  const { buildRatingTags, makeTag } = globalThis.FGRTags;
  for (const tag of buildRatingTags(data)) {
    container.appendChild(makeTag(tag));
  }
}

async function updateCacheCount() {
  try {
    const data = await chrome.storage.local.get(CACHE_KEY);
    const cache = data?.[CACHE_KEY] || {};
    const count = Object.keys(cache).length;
    cacheCountEl.textContent = `${count} 款游戏`;
  } catch {
    cacheCountEl.textContent = "0 款";
  }
}

clearCacheBtn.addEventListener("click", async () => {
  try {
    await chrome.storage.local.remove(CACHE_KEY);
    cacheCountEl.textContent = "已清空";
    clearCacheBtn.textContent = "已清空";
    setTimeout(() => {
      clearCacheBtn.textContent = "清空缓存";
      updateCacheCount();
    }, 1200);
  } catch (e) {
    console.error(e);
  }
});

searchForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const query = searchInput.value.trim();
  if (!query) return;

  searchBtn.disabled = true;
  searchBtn.textContent = "查询中…";
  searchResultEl.style.display = "block";
  resultNameEl.textContent = `查询「${query}」…`;
  resultTagsEl.textContent = "";

  const loadingTag = document.createElement("span");
  loadingTag.className = "fgr-tag fgr-grade-none";
  loadingTag.textContent = "正在查询评分…";
  resultTagsEl.appendChild(loadingTag);

  try {
    const data = await chrome.runtime.sendMessage({
      type: "FGR_LOOKUP",
      candidates: [query]
    });
    resultNameEl.textContent = data?.steam?.name || data?.heybox?.name || query;
    renderTags(resultTagsEl, data);
    updateCacheCount();
  } catch (err) {
    resultTagsEl.textContent = "";
    const errTag = document.createElement("span");
    errTag.className = "fgr-tag fgr-grade-err";
    errTag.textContent = "查询异常";
    errTag.title = String(err?.message || err);
    resultTagsEl.appendChild(errTag);
  } finally {
    searchBtn.disabled = false;
    searchBtn.textContent = "查询";
  }
});

updateCacheCount();
