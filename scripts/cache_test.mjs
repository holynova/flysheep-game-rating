import assert from "node:assert/strict";

const local = {}, session = {};
function storage(store) {
  return {
    get: async key => ({ [key]: structuredClone(store[key]) }),
    set: async values => Object.assign(store, structuredClone(values)),
    remove: async key => delete store[key]
  };
}
let receive, closed, alarm;
globalThis.chrome = {
  runtime: { onMessage: { addListener(fn) { receive = fn; } }, getURL: path => path },
  storage: { local: storage(local), session: storage(session) },
  windows: { create: async () => ({ id: 42 }), onRemoved: { addListener(fn) { closed = fn; } } },
  alarms: { onAlarm: { addListener(fn) { alarm = fn; } }, create: async () => {}, clear: async () => {} }
};
let calls = 0, failing = false, credentials;
globalThis.fetch = async (url, options) => {
  if (url.hostname !== "api.xiaoheihe.cn") return Response.json({ items: [] });
  credentials = options.credentials;
  calls++;
  if (failing) return Response.json({ status: "failed", msg: "请登录" });
  return Response.json({ result: { games: [{ name: url.searchParams.get("q"), score: "9.1" }] } });
};
await import("../src/background.js");
function send(type, query) {
  return new Promise(resolve => receive({ type, query }, { url: "src/popup.html" }, resolve));
}
const cache = () => local["fgr-cache-v4"];
await Promise.all(["Hades", "Hades", "Portal", "Doom", "Celeste"].map(q => send("FGR_LOOKUP", q)));
assert.equal(credentials, "include");
assert.equal(calls, 4);
assert.equal(Object.keys(cache()).length, 4);
assert.equal((await send("FGR_LOOKUP", "Hades")).cached, true);
for (const entry of Object.values(cache())) entry.expiresAt = 1;
await send("FGR_REFRESH");
assert.equal(calls, 7);
await alarm({ name: "fgr-refresh" });
assert.equal(calls, 8);
failing = true;
cache().hades.expiresAt = 1;
await send("FGR_REFRESH");
assert.equal(cache().hades.data.stale, true);
assert.equal(cache().hades.data.heybox.score, "9.1");
await send("FGR_REFRESH");
assert.equal(calls, 9);
cache().inside = { data: { found: true, steam: { score: 90 } }, fetchedAt: Date.now() };
await send("FGR_LOGIN");
failing = false;
await closed(42);
assert.equal(cache().inside.data.heybox.score, "9.1");
await send("FGR_CLEAR");
assert.equal(cache(), undefined);
console.log("Cache and login checks passed");
