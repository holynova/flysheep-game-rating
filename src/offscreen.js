chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type !== "FGR_GAME_PAGE" || sender.tab || !/^\d+$/.test(message.appid)) return;
  const frame = document.createElement("iframe");
  const origin = "https://www.xiaoheihe.cn";
  frame.src = origin + "/app/topic/game/pc/" + message.appid;
  frame.width = 1280;
  frame.height = 800;
  function finish(score) {
    clearTimeout(timeout);
    window.removeEventListener("message", receive);
    frame.remove();
    reply(score);
  }
  function receive(event) {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    if (event.data?.appid === String(message.appid) && Number.isFinite(event.data.score)
        && event.data.score > 0 && event.data.score <= 10) finish(event.data.score);
  }
  const timeout = setTimeout(() => finish(null), 20000);
  window.addEventListener("message", receive);
  document.body.append(frame);
  return true;
});
