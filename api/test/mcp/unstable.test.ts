import { describe, expect, it } from "vitest";
import { FikenQueue, createFikenClient } from "../../src/fiken/client.js";
import { callJson, connected, fakeFiken } from "./helpers.js";

describe("unstable_probe_internal_api", () => {
  it("asks Fiken's web app with the user's token and reports only the outcome", async () => {
    const f = fakeFiken([{ match: /^https:\/\/web\.test\/data\/foretak\/demo\/bank\/bkbf\/kontoer$/, body: [{ kontonavn: "Drift", kontonummer: "12345678903" }, { kontonavn: "Skatt" }] }]);
    const c = await connected(f.fetchImpl);
    const r = await callJson(c, "unstable_probe_internal_api", { companySlug: "demo" });
    expect(r.isError).toBe(false);
    expect(r.json()).toEqual({ endpoint: "/data/foretak/{companySlug}/bank/bkbf/kontoer", status: 200, accepted: true, contentType: "application/json", items: 2 });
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
    expect(r.json()).toEqual({ endpoint: "/data/foretak/{companySlug}/bank/bkbf/kontoer", status: 401, accepted: false, contentType: "text/html;charset=iso-8859-1" });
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

describe("internalGet", () => {
  it("stays under /data/foretak/ on the web app host", async () => {
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      urls.push(String(input));
      return new Response("[]", { headers: { "content-type": "application/json" } });
    };
    const client = createFikenClient({ baseUrl: "https://api.test/v2", webBaseUrl: "https://web.test", accessToken: "tok", queue: new FikenQueue(0), fetch: fetchImpl });
    expect((await client.internalGet("/data/foretak/demo/bank/bkbf/kontoer")).status).toBe(200);
    for (const bad of ["/data/other/x", "/data/foretak/demo/../../x", "/data/foretak/demo//x", "/data/foretak/demo/x?y=1", "https://evil.example/data/foretak/demo/x", "//evil.example/data/foretak/x"]) {
      await expect(client.internalGet(bad), bad).rejects.toMatchObject({ status: 400 });
    }
    expect(urls).toEqual(["https://web.test/data/foretak/demo/bank/bkbf/kontoer"]);
  });

  it("is refused when no web app address is configured", async () => {
    const client = createFikenClient({ baseUrl: "https://api.test/v2", accessToken: "tok", queue: new FikenQueue(0), fetch: async () => new Response("[]") });
    await expect(client.internalGet("/data/foretak/demo/bank/bkbf/kontoer")).rejects.toMatchObject({ status: 400 });
  });
});
