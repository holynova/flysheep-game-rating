import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as ratings from "../src/ratings.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(body, { status = 200, ok = status >= 200 && status < 300, redirected = false } = {}) {
  return {
    ok,
    status,
    redirected,
    async json() {
      return body;
    },
    async text() {
      return typeof body === "string" ? body : JSON.stringify(body);
    }
  };
}

function parseInputJson(url) {
  const parsed = new URL(String(url));
  const raw = parsed.searchParams.get("input_json");
  return raw ? JSON.parse(raw) : null;
}

describe("searchSteam", () => {
  it("uses IStoreQueryService/SearchSuggestions, picks language by script, prefers base games, and parses reviews", async () => {
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      const input = parseInputJson(url);

      if (input?.search_term === "Hades") {
        return jsonResponse({
          response: {
            store_items: [
              {
                appid: 1145361,
                type: 11,
                name: "Hades",
                store_url_path: "app/1145361/Hades_Soundtrack/",
                reviews: {
                  summary_filtered: {
                    review_count: 1200,
                    percent_positive: 99,
                    review_score_label: "Overwhelmingly Positive"
                  }
                }
              },
              {
                appid: 1145362,
                type: 4,
                name: "Hades",
                store_url_path: "app/1145362/Hades_DLC/",
                reviews: {
                  summary_filtered: {
                    review_count: 800,
                    percent_positive: 95,
                    review_score_label: "Overwhelmingly Positive"
                  }
                }
              },
              {
                appid: 1145360,
                type: 0,
                name: "Hades",
                store_url_path: "app/1145360/Hades/",
                reviews: {
                  summary_filtered: {
                    review_count: 250000,
                    percent_positive: 97,
                    review_score_label: "Overwhelmingly Positive"
                  }
                }
              }
            ]
          }
        });
      }

      if (input?.search_term === "哈迪斯") {
        return jsonResponse({
          response: {
            store_items: [
              {
                appid: 2999990,
                type: 0,
                name: "赛博格-哈迪斯",
                store_url_path: "app/2999990/Cyborg_Hades/",
                reviews: {
                  summary_filtered: {
                    review_count: 0,
                    percent_positive: 0,
                    review_score_label: "No user reviews"
                  }
                }
              }
            ]
          }
        });
      }

      throw new Error(`Unexpected URL: ${url}`);
    };

    const enMatch = await ratings.searchSteam("Hades");
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /^https:\/\/api\.steampowered\.com\/IStoreQueryService\/SearchSuggestions\/v1\//);
    assert.equal(parseInputJson(calls[0].url)?.context?.language, "english");
    assert.equal(enMatch.id, 1145360);
    assert.equal(enMatch.name, "Hades");
    assert.deepEqual(
      {
        appid: enMatch.reviews?.appid,
        name: enMatch.reviews?.name,
        label: enMatch.reviews?.label,
        total: enMatch.reviews?.total,
        score: enMatch.reviews?.score
      },
      {
        appid: 1145360,
        name: "Hades",
        label: "好评如潮",
        total: 250000,
        score: 97
      }
    );

    const zhMatch = await ratings.searchSteam("哈迪斯");
    assert.equal(calls.length, 2);
    assert.equal(parseInputJson(calls[1].url)?.context?.language, "schinese");
    assert.equal(zhMatch.id, 2999990);
    assert.equal(zhMatch.reviews?.total, 0);
    assert.equal(zhMatch.reviews?.score, null);
    assert.equal(zhMatch.reviews?.label, "暂无用户评测");
  });
});

describe("getSteamReviews", () => {
  it("uses IStoreBrowseService/GetItems instead of store.steampowered.com/appreviews", async () => {
    const calls = [];
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      return jsonResponse({
        response: {
          store_items: [
            {
              appid: 1145360,
              type: 0,
              name: "Hades",
              reviews: {
                summary_filtered: {
                  review_count: 250000,
                  percent_positive: 97,
                  review_score_label: "Overwhelmingly Positive"
                }
              }
            }
          ]
        }
      });
    };

    const result = await ratings.getSteamReviews(1145360);
    assert.equal(calls.length, 1);
    assert.match(calls[0], /^https:\/\/api\.steampowered\.com\/IStoreBrowseService\/GetItems\/v1\//);
    const input = parseInputJson(calls[0]);
    assert.deepEqual(input?.ids, [{ appid: 1145360 }]);
    assert.equal(input?.data_request?.include_reviews, true);
    assert.equal(result.appid, 1145360);
    assert.equal(result.name, "Hades");
    assert.equal(result.label, "好评如潮");
    assert.equal(result.total, 250000);
    assert.equal(result.score, 97);
  });
});

describe("getRatings candidate fallback and round-trip efficiency", () => {
  it('continues past 0-review Chinese false positive for ["哈迪斯", "Hades"] and returns real Hades 97%', async () => {
    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes("IStoreQueryService/SearchSuggestions")) {
        const term = parseInputJson(urlStr)?.search_term;
        if (term === "哈迪斯") {
          return jsonResponse({
            response: {
              store_items: [
                {
                  appid: 2999990,
                  type: 0,
                  name: "赛博格-哈迪斯",
                  store_url_path: "app/2999990/Cyborg_Hades/",
                  reviews: {
                    summary_filtered: {
                      review_count: 0,
                      percent_positive: 0,
                      review_score_label: "No user reviews"
                    }
                  }
                }
              ]
            }
          });
        }
        if (term === "Hades") {
          return jsonResponse({
            response: {
              store_items: [
                {
                  appid: 1145360,
                  type: 0,
                  name: "Hades",
                  store_url_path: "app/1145360/Hades/",
                  reviews: {
                    summary_filtered: {
                      review_count: 250000,
                      percent_positive: 97,
                      review_score_label: "Overwhelmingly Positive"
                    }
                  }
                }
              ]
            }
          });
        }
      }
      if (urlStr.includes("api.xiaoheihe.cn/game/search/")) {
        return jsonResponse({ status: "ok", result: { games: [] } });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const result = await ratings.getRatings(["哈迪斯", "Hades"]);
    assert.equal(result.steam?.appid, 1145360);
    assert.equal(result.steam?.name, "Hades");
    assert.equal(result.steam?.score, 97);
    assert.equal(result.steam?.label, "好评如潮");
    assert.equal(result.query, "Hades");
  });

  it('skips Chinese mismatch for ["无主之地4", "Borderlands 4"] and uses SearchSuggestions reviews without extra GetItems call', async () => {
    const steamCalls = [];
    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes("api.steampowered.com")) {
        steamCalls.push(urlStr);
        const term = parseInputJson(urlStr)?.search_term;
        if (term === "无主之地4") {
          return jsonResponse({
            response: {
              store_items: [
                {
                  appid: 397540,
                  type: 0,
                  name: "无主之地3",
                  store_url_path: "app/397540/Borderlands_3/",
                  reviews: {
                    summary_filtered: {
                      review_count: 110000,
                      percent_positive: 85,
                      review_score_label: "Very Positive"
                    }
                  }
                }
              ]
            }
          });
        }
        if (term === "Borderlands 4") {
          return jsonResponse({
            response: {
              store_items: [
                {
                  appid: 1285190,
                  type: 0,
                  name: "Borderlands 4",
                  store_url_path: "app/1285190/Borderlands_4/",
                  reviews: {
                    summary_filtered: {
                      review_count: 18500,
                      percent_positive: 82,
                      review_score_label: "Very Positive"
                    }
                  }
                }
              ]
            }
          });
        }
      }
      if (urlStr.includes("api.xiaoheihe.cn/game/search/")) {
        return jsonResponse({ status: "ok", result: { games: [] } });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const result = await ratings.getRatings(["无主之地4", "Borderlands 4"]);
    assert.equal(result.steam?.appid, 1285190);
    assert.equal(result.steam?.name, "Borderlands 4");
    assert.equal(result.steam?.score, 82);
    assert.equal(
      steamCalls.filter((u) => u.includes("IStoreBrowseService/GetItems")).length,
      0,
      "should not call GetItems when SearchSuggestions already returned reviews"
    );
    assert.equal(
      steamCalls.filter((u) => parseInputJson(u)?.search_term === "Borderlands 4").length,
      1
    );
  });
});

describe("searchHeybox", () => {
  it("sends credentials: include, throws coded error on login, throws on failed, and parses ok results", async () => {
    const calls = [];
    let mode = "login";
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      if (mode === "login") {
        return jsonResponse({ status: "login", msg: "请登录后使用该功能" });
      }
      if (mode === "failed") {
        return jsonResponse({ status: "failed", msg: "请求过于频繁" });
      }
      return jsonResponse({
        status: "ok",
        result: {
          games: [
            {
              appid: 1145360,
              steam_appid: 1145360,
              name: "哈迪斯",
              score: "9.6",
              type: "game",
              platforms: ["steam"]
            }
          ]
        }
      });
    };

    await assert.rejects(
      () => ratings.searchHeybox("哈迪斯"),
      (err) => err?.code === "HEYBOX_LOGIN_REQUIRED"
    );
    assert.equal(calls[0].init?.credentials, "include");

    mode = "failed";
    await assert.rejects(() => ratings.searchHeybox("哈迪斯"), /请求过于频繁|failed/);
    assert.equal(calls[1].init?.credentials, "include");

    mode = "ok";
    const okResult = await ratings.searchHeybox("哈迪斯", 1145360);
    assert.equal(okResult?.name, "哈迪斯");
    assert.equal(okResult?.score, "9.6");
    assert.equal(okResult?.steamAppidSuggestion?.appid, 1145360);
  });
});

describe("getRatings heyboxAuthRequired handling", () => {
  it("sets heyboxAuthRequired=true and skips subsequent Heybox calls for remaining candidates", async () => {
    let heyboxCalls = 0;
    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes("api.xiaoheihe.cn/game/search/")) {
        heyboxCalls += 1;
        return jsonResponse({ status: "login", msg: "请登录后使用该功能" });
      }
      if (urlStr.includes("IStoreQueryService/SearchSuggestions")) {
        const term = parseInputJson(urlStr)?.search_term;
        if (term === "哈迪斯") {
          return jsonResponse({ response: { store_items: [] } });
        }
        return jsonResponse({
          response: {
            store_items: [
              {
                appid: 1145360,
                type: 0,
                name: "Hades",
                reviews: {
                  summary_filtered: {
                    review_count: 250000,
                    percent_positive: 97,
                    review_score_label: "Overwhelmingly Positive"
                  }
                }
              }
            ]
          }
        });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const result = await ratings.getRatings(["哈迪斯", "Hades"]);
    assert.equal(result.heyboxAuthRequired, true);
    assert.equal(heyboxCalls, 1, "should not repeat Heybox requests after login required");
    assert.equal(result.errors, null, "login required should not pollute generic errors");
    assert.equal(result.steam?.score, 97);
  });
});

describe("getCacheTtlMs", () => {
  it("computes TTL for full success, partial success, genuine miss, and failure", () => {
    assert.equal(typeof ratings.getCacheTtlMs, "function");

    const DAY = 24 * 60 * 60 * 1000;
    const MIN = 60 * 1000;

    assert.equal(
      ratings.getCacheTtlMs({
        found: true,
        steam: { score: 97 },
        heybox: { score: "9.6" },
        heyboxAuthRequired: false,
        errors: null
      }),
      14 * DAY
    );

    assert.equal(
      ratings.getCacheTtlMs({
        found: true,
        steam: { score: 97 },
        heybox: null,
        heyboxAuthRequired: true,
        errors: null
      }),
      10 * MIN
    );

    assert.equal(
      ratings.getCacheTtlMs({
        found: true,
        steam: { score: 97 },
        heybox: null,
        heyboxAuthRequired: false,
        errors: ["小黑盒: 503"]
      }),
      10 * MIN
    );

    assert.equal(
      ratings.getCacheTtlMs({
        found: false,
        steam: null,
        heybox: null,
        heyboxAuthRequired: false,
        errors: null
      }),
      1 * DAY
    );

    assert.equal(
      ratings.getCacheTtlMs({
        found: false,
        steam: null,
        heybox: null,
        heyboxAuthRequired: false,
        errors: ["Steam搜索: 查询超时"]
      }),
      0
    );

    assert.equal(
      ratings.getCacheTtlMs({
        found: false,
        steam: null,
        heybox: null,
        heyboxAuthRequired: true,
        errors: null
      }),
      0
    );
  });
});

describe("UI tag builder", () => {
  it("renders 查询失败 on plural errors array and clickable 小黑盒 需登录 when Steam succeeded but Heybox needs login", async () => {
    await import("../src/tags.js");
    const buildRatingTags = globalThis.FGRTags?.buildRatingTags;
    assert.equal(typeof buildRatingTags, "function");

    const errTags = buildRatingTags({
      found: false,
      steam: null,
      heybox: null,
      errors: ["Steam搜索: 查询超时", "小黑盒: 502 from api.xiaoheihe.cn"]
    });
    assert.equal(errTags.length, 1);
    assert.equal(errTags[0].cls, "fgr-grade-err");
    assert.equal(errTags[0].text, "查询失败");
    assert.match(errTags[0].tip, /Steam搜索: 查询超时/);
    assert.match(errTags[0].tip, /小黑盒: 502/);

    const authTags = buildRatingTags({
      found: true,
      steam: { appid: 1145360, name: "Hades", score: 97, total: 250000, label: "好评如潮", grade: "gold" },
      heybox: null,
      heyboxAuthRequired: true,
      errors: null
    });
    assert.equal(authTags.length, 2);
    assert.equal(authTags[0].text, "Steam 97%");
    assert.equal(authTags[1].text, "小黑盒 需登录");
    assert.equal(authTags[1].href, "https://www.xiaoheihe.cn/");

    const steamMissAuthTags = buildRatingTags({
      found: false,
      steam: null,
      heybox: null,
      heyboxAuthRequired: true,
      errors: null
    });
    assert.equal(steamMissAuthTags.length, 2);
    assert.equal(steamMissAuthTags[0].text, "Steam 未匹配");
    assert.equal(steamMissAuthTags[1].text, "小黑盒 需登录");
    assert.equal(steamMissAuthTags[1].href, "https://www.xiaoheihe.cn/");

    const missTags = buildRatingTags({
      found: false,
      steam: null,
      heybox: null,
      heyboxAuthRequired: false,
      errors: null
    });
    assert.equal(missTags.length, 1);
    assert.equal(missTags[0].text, "未收录");
  });
});
