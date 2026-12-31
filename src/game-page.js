// 只在扩展的后台文档中读取官方游戏页公开展示的评分。
if (window.parent !== window && location.ancestorOrigins[0] === chrome.runtime.getURL("").slice(0, -1)) {
  const timer = setInterval(() => {
    const score = Number(document.querySelector(".score-wrapper .score")?.textContent.trim());
    if (score > 0 && score <= 10) {
      clearInterval(timer);
      parent.postMessage({ appid: location.pathname.split("/").pop(), score }, location.ancestorOrigins[0]);
    }
  }, 300);
}
