import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { issueTokens } from "../../src/auth/tokens.js";
import { testConfig } from "../../src/config.js";
import { FikenQueue, createFikenClient } from "../../src/fiken/client.js";
import { callJson, connected, fakeFiken } from "./helpers.js";

describe("unstable_probe_internal_api", () => {
  it("asks Fiken's web app with the user's token and reports only the outcome", async () => {
    const f = fakeFiken([{ match: /^https:\/\/web\.test\/data\/foretak\/demo\/bank\/bkbf\/kontoer$/, body: [{ kontonavn: "Drift", kontonummer: "12345678903" }, { kontonavn: "Skatt" }] }]);
    const c = await connected(f.fetchImpl);
    const r = await callJson(c, "unstable_probe_internal_api", { companySlug: "demo" });
    expect(r.isError).toBe(false);
    expect(r.json()).toEqual({ endpoint: "/data/foretak/{companySlug}/bank/bkbf/kontoer", login: "oauth", status: 200, accepted: true, contentType: "application/json", items: 2 });
    expect(r.text).not.toContain("Drift");
    expect(f.calls).toHaveLength(1);
    expect(new Headers(f.calls[0]?.init?.headers).get("authorization")).toBe("Bearer tok");
    expect(f.calls[0]?.init?.redirect).toBe("manual");
    expect(f.calls[0]?.init?.method).toBeUndefined();
  });

  it("reports a refused login as an outcome, not as a dead session", async () => {
    const session = { fikenUnauthorized: false, wrote: false };
    const f = fakeFiken([{ match: /web\.test\/data\//, status: 401, body: "nope", headers: { "content-type": "text/html;charset=iso-8859-1" } }]);
    const c = await connected(f.fetchImpl, { session });
    const r = await callJson(c, "unstable_probe_internal_api", { companySlug: "demo" });
    expect(r.isError).toBe(false);
    expect(r.json()).toEqual({ endpoint: "/data/foretak/{companySlug}/bank/bkbf/kontoer", login: "oauth", status: 401, accepted: false, contentType: "text/html;charset=iso-8859-1" });
    expect(session.fikenUnauthorized).toBe(false);
  });

  it("reports a redirect without following it", async () => {
    const f = fakeFiken([{ match: /web\.test\/data\//, status: 302, headers: { location: "https://web.test/login", "content-type": "text/html" } }]);
    const c = await connected(f.fetchImpl);
    const r = await callJson(c, "unstable_probe_internal_api", { companySlug: "demo" });
    expect(r.json()).toMatchObject({ status: 302, accepted: false, redirect: "https://web.test/login" });
    expect(f.calls).toHaveLength(1);
  });

  it("refuses a slug that is not a slug before any request", async () => {
    const f = fakeFiken([]);
    const c = await connected(f.fetchImpl);
    expect((await callJson(c, "unstable_probe_internal_api", { companySlug: "demo/../x" })).isError).toBe(true);
    expect(f.calls).toHaveLength(0);
  });
});

describe("the x-fiken-session request header", () => {
  const seen: Array<{ url: string; headers: Headers }> = [];
  const cfg = testConfig({
    fetch: async (input, init) => {
      seen.push({ url: String(input), headers: new Headers(init?.headers) });
      return Response.json([{ kontonavn: "Drift" }]);
    },
  });
  const app = createApp(cfg);
  const token = issueTokens(cfg, { access_token: "FA", refresh_token: "FR", expires_in: 3600 }, "anon").access_token;
  const probe = (session?: string) =>
    app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, ...(session === undefined ? {} : { "x-fiken-session": session }) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fiken_read", arguments: { operation: "unstable_probe_internal_api", args: { companySlug: "demo" } } } }),
    });

  it("reaches Fiken's web app as the cookie, and the answer never repeats it", async () => {
    const res = await probe("c2Vzc2lvbi12YWx1ZS0x");
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(JSON.parse(text).result.content[0].text)).toMatchObject({ login: "session", status: 200, accepted: true, items: 1 });
    expect(text).not.toContain("c2Vzc2lvbi12YWx1ZS0x");
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe("https://fiken.test/data/foretak/demo/bank/bkbf/kontoer");
    expect(seen[0]?.headers.get("cookie")).toBe("JSESSIONID=c2Vzc2lvbi12YWx1ZS0x");
    expect(seen[0]?.headers.has("authorization")).toBe(false);
  });

  it("falls back to the token without the header", async () => {
    seen.length = 0;
    const res = await probe();
    expect(JSON.parse((await res.json()).result.content[0].text)).toMatchObject({ login: "oauth" });
    expect(seen[0]?.headers.get("authorization")).toBe("Bearer FA");
    expect(seen[0]?.headers.has("cookie")).toBe(false);
  });

  it("refuses a value that is not a plain cookie value, before any request", async () => {
    seen.length = 0;
    for (const bad of ["short", "abcdefghijklmnop; other=1", "abcdefghijklmnop qrst"]) {
      const res = await probe(bad);
      expect(res.status, bad).toBe(400);
      expect(await res.text()).not.toContain(bad);
    }
    expect(seen).toHaveLength(0);
  });
});

describe("internalGet", () => {
  it("stays under /data/foretak/ on the web app host", async () => {
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      urls.push(String(input));
      return new Response("[]", { headers: { "content-type": "application/json" } });
    };
    const client = createFikenClient({ baseUrl: "https://api.test/v2", webBaseUrl: "https://web.test", accessToken: "tok", queue: new FikenQueue(0), fetch: fetchImpl });
    const got = await client.internalGet("/data/foretak/demo/bank/bkbf/kontoer");
    expect(got.login).toBe("oauth");
    expect(got.res.status).toBe(200);
    for (const bad of ["/data/other/x", "/data/foretak/demo/../../x", "/data/foretak/demo//x", "/data/foretak/demo/x?y=1", "https://evil.example/data/foretak/demo/x", "//evil.example/data/foretak/x"]) {
      await expect(client.internalGet(bad), bad).rejects.toMatchObject({ status: 400 });
    }
    expect(urls).toEqual(["https://web.test/data/foretak/demo/bank/bkbf/kontoer"]);
  });

  it("sends a browser session as the only login, and the token nowhere near it", async () => {
    const seen: Array<{ url: string; headers: Headers; redirect?: RequestRedirect }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      seen.push({ url: String(input), headers: new Headers(init?.headers), redirect: init?.redirect });
      return new Response("[]", { headers: { "content-type": "application/json" } });
    };
    const client = createFikenClient({ baseUrl: "https://api.test/v2", webBaseUrl: "https://web.test", webSession: "c2Vzc2lvbi12YWx1ZS0x", accessToken: "tok", queue: new FikenQueue(0), fetch: fetchImpl });
    const got = await client.internalGet("/data/foretak/demo/bank/bkbf/kontoer");
    expect(got.login).toBe("session");
    expect(seen[0]?.headers.get("cookie")).toBe("JSESSIONID=c2Vzc2lvbi12YWx1ZS0x");
    expect(seen[0]?.headers.has("authorization")).toBe(false);
    expect(seen[0]?.redirect).toBe("manual");
    // The public API still gets the token and never the session.
    await client.json("/companies");
    expect(seen[1]?.headers.get("authorization")).toBe("Bearer tok");
    expect(seen[1]?.headers.has("cookie")).toBe(false);
  });

  it("is refused when no web app address is configured", async () => {
    const client = createFikenClient({ baseUrl: "https://api.test/v2", accessToken: "tok", queue: new FikenQueue(0), fetch: async () => new Response("[]") });
    await expect(client.internalGet("/data/foretak/demo/bank/bkbf/kontoer")).rejects.toMatchObject({ status: 400 });
  });
});
