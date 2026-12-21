import { describe, expect, it } from "vitest";
import { buildPreview } from "../../src/mcp/preview.js";
import { getOperation } from "../../src/mcp/registry.js";
import { decodeDirectUpload, MAX_DIRECT_UPLOAD_BYTES } from "../../src/upload/direct.js";
import { callJson, connected, fakeFiken } from "./helpers.js";

const pdf = Buffer.from("%PDF-1.7\nsynthetic test file\n%%EOF\n");
const args = { companySlug: "demo", filename: "../report.jpg", contentBase64: pdf.toString("base64") };
const upload = { match: /\/companies\/demo\/inbox$/, status: 201, headers: { location: "https://api.test/v2/companies/demo/inbox/42" } };
const op = getOperation("upload_inbox_document")!;

describe("direct inbox upload", () => {
  it("uses the existing Fiken multipart API and returns metadata, not contents", async () => {
    const f = fakeFiken([upload]);
    const c = await connected(f.fetchImpl);
    const r = await callJson(c, op.name, args);
    expect(r.isError).toBe(false);
    expect(r.json()).toEqual({ documentId: 42, name: "report.pdf", size: pdf.length, type: "application/pdf" });
    expect(r.text).not.toContain(args.contentBase64);
    expect(f.calls).toHaveLength(1);
    const { url, init } = f.calls[0]!;
    expect(url).toBe("https://api.test/v2/companies/demo/inbox");
    expect(init!.method).toBe("POST");
    expect(new Headers(init!.headers).get("authorization")).toBe("Bearer tok");
    const form = init!.body as FormData;
    expect(form.get("name")).toBe("report.pdf");
    expect(form.get("filename")).toBe("report.pdf");
    expect(form.get("description")).toBe("Uploaded via Fiken MCP");
    const file = form.get("file") as File;
    expect(file.name).toBe("report.pdf");
    expect(file.type).toBe("application/pdf");
    expect(Buffer.from(await file.arrayBuffer())).toEqual(pdf);
  });

  it("hides file data from previews, but binds the reference to the actual bytes", async () => {
    const f = fakeFiken([]);
    const c = await connected(f.fetchImpl);
    const r = await c.callTool({ name: "preview_booking", arguments: { operation: op.name, args } });
    const p = buildPreview(op, args);
    expect(r.structuredContent).toEqual(p);
    expect(p.checks).toBe("ok");
    expect(JSON.stringify(r)).not.toContain(args.contentBase64);
    expect(p.summary).toContainEqual({ label: "Filnavn", value: "report.pdf" });
    expect(p.summary.find((s) => s.label === "Filinnhold")!.value).toMatch(/^\d+ bytes; SHA-256: [0-9a-f]{64}$/);
    expect(buildPreview(op, { ...args, contentBase64: Buffer.from("%PDF-1.7\nchanged\n%%EOF").toString("base64") }).ref).not.toBe(p.ref);
    const invalid = "not valid BASE64!";
    const invalidPreview = buildPreview(op, { ...args, contentBase64: invalid });
    expect(invalidPreview.checks).not.toBe("ok");
    expect(JSON.stringify(invalidPreview)).not.toContain(invalid);
    expect(f.calls).toHaveLength(0);
  });

  it("refuses empty, noncanonical, unsupported, oversized and stray inputs before any request", async () => {
    const f = fakeFiken([]);
    const c = await connected(f.fetchImpl);
    for (const bad of [
      { ...args, contentBase64: "" },
      { ...args, contentBase64: "%%%%" },
      { ...args, contentBase64: "abc" },
      { ...args, contentBase64: "Zh==" }, // nonzero padding bits
      { ...args, contentBase64: Buffer.from("not a recognized file").toString("base64") },
      { ...args, contentBase64: Buffer.concat([pdf, Buffer.alloc(MAX_DIRECT_UPLOAD_BYTES)]).toString("base64") },
      { ...args, contentBase64: "https://example.test/test.pdf" },
      { ...args, url: "https://example.test/test.pdf" },
    ]) expect((await callJson(c, op.name, bad)).isError).toBe(true);
    const max = Buffer.alloc(MAX_DIRECT_UPLOAD_BYTES);
    expect(decodeDirectUpload(max.toString("base64"))?.length).toBe(MAX_DIRECT_UPLOAD_BYTES);
    expect(decodeDirectUpload(Buffer.alloc(MAX_DIRECT_UPLOAD_BYTES + 1).toString("base64"))).toBeUndefined();
    expect(f.calls).toHaveLength(0);
  });

  it("is visible only on write-enabled connections that include inbox", async () => {
    const f = fakeFiken([upload]);
    const readOnly = await connected(f.fetchImpl, { options: { readOnly: true } });
    expect((await readOnly.listTools()).tools.map((t) => t.name)).not.toContain("fiken_write");
    expect((await callJson(readOnly, "fiken_explore", { path: op.name })).isError).toBe(true);
    const invoiceOnly = await connected(f.fetchImpl, { options: { readOnly: false, concepts: new Set(["invoices"]) } });
    expect((await callJson(invoiceOnly, op.name, args)).isError).toBe(true);
    expect(f.calls).toHaveLength(0);
    const inbox = await connected(f.fetchImpl, { options: { readOnly: false, concepts: new Set(["inbox"]) } });
    const schema = await callJson(inbox, "fiken_explore", { path: op.name });
    expect(schema.isError).toBe(false);
    expect(schema.text).toContain("contentBase64");
    expect((await callJson(inbox, op.name, args)).isError).toBe(false);
    expect(f.calls).toHaveLength(1);
  });

  it("does not suggest repeating uploads accepted by Fiken without a document id", async () => {
    for (const headers of [{ location: "https://api.test/v2/companies/demo/inbox/not-numeric" }, undefined]) {
      const f = fakeFiken([{ ...upload, headers }]);
      const c = await connected(f.fetchImpl);
      const r = await callJson(c, op.name, args);
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/Do not repeat/);
      expect(f.calls).toHaveLength(1);
    }
  });
});
