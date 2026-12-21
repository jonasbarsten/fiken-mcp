import { describe, expect, it } from "vitest";
import { buildPreview } from "../../src/mcp/preview.js";
import { getOperation } from "../../src/mcp/registry.js";
import { MAX_DIRECT_UPLOAD_BYTES } from "../../src/upload/direct.js";
import { callJson, connected, fakeFiken } from "./helpers.js";

const pdf = Buffer.from("%PDF-1.7\nsynthetic test data\n%%EOF\n");
const args = { companySlug: "demo", draftId: 42, filename: "../detail.jpg", contentBase64: pdf.toString("base64"), comment: "Supporting document" };
const op = getOperation("attach_file_to_invoice_draft")!;
const match = /\/companies\/demo\/invoices\/drafts\/42\/attachments$/;

describe("invoice draft attachments", () => {
  it("posts exact validated bytes to the draft, without an inbox, issue or send request", async () => {
    const f = fakeFiken([{ match, status: 201 }]);
    const c = await connected(f.fetchImpl);
    const r = await callJson(c, op.name, args);
    expect(r.isError).toBe(false);
    expect(r.json()).toEqual({ draftId: 42, filename: "detail.pdf", size: pdf.length, type: "application/pdf" });
    expect(r.text).not.toContain(args.contentBase64);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe("https://api.test/v2/companies/demo/invoices/drafts/42/attachments");
    expect(f.calls[0]!.init!.method).toBe("POST");
    const form = f.calls[0]!.init!.body as FormData;
    expect(form.get("filename")).toBe("detail.pdf");
    expect(form.get("comment")).toBe("Supporting document");
    const file = form.get("file") as File;
    expect(file.name).toBe("detail.pdf");
    expect(file.type).toBe("application/pdf");
    expect(Buffer.from(await file.arrayBuffer())).toEqual(pdf);
  });

  it("reads draft attachments for verification, including on read-only connections", async () => {
    const fixture = [{ uuid: "example", filename: "detail.pdf", comment: "Supporting document", type: "unspecified" }];
    const f = fakeFiken([{ match, body: fixture }]);
    const c = await connected(f.fetchImpl, { options: { readOnly: true } });
    const r = await callJson(c, "get_invoice_draft_attachments", { companySlug: "demo", draftId: 42 });
    expect(r.isError).toBe(false);
    expect(r.json()).toEqual({ draftId: 42, items: fixture });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe("https://api.test/v2/companies/demo/invoices/drafts/42/attachments");
    expect(f.calls[0]!.init?.method ?? "GET").toBe("GET");
    expect((await callJson(c, "fiken_explore", { path: op.name })).isError).toBe(true);
  });

  it("previews the filename, draft id and hash instead of file bytes", async () => {
    const p = buildPreview(op, args);
    expect(p.checks).toBe("ok");
    expect(p.summary).toContainEqual({ label: "Filnavn", value: "detail.pdf" });
    expect(p.summary).toContainEqual({ label: "draftId", value: "42" });
    expect(p.summary.find((s) => s.label === "Filinnhold")!.value).toMatch(/^\d+ bytes; SHA-256: [0-9a-f]{64}$/);
    expect(JSON.stringify(p)).not.toContain(args.contentBase64);
    expect(buildPreview(op, { ...args, draftId: 43 }).ref).not.toBe(p.ref);
  });

  it("rejects wrong type, noncanonical or oversized base64 and wrong targets prior to writing", async () => {
    const f = fakeFiken([]);
    const c = await connected(f.fetchImpl);
    for (const bad of [
      { ...args, contentBase64: "%%%%" },
      { ...args, contentBase64: Buffer.from("unknown format").toString("base64") },
      { ...args, contentBase64: Buffer.concat([pdf, Buffer.alloc(MAX_DIRECT_UPLOAD_BYTES)]).toString("base64") },
      { ...args, draftId: 0 },
      { ...args, invoiceId: 42 },
    ]) expect((await callJson(c, op.name, bad)).isError).toBe(true);
    const inbox = await connected(f.fetchImpl, { options: { readOnly: false, concepts: new Set(["inbox"]) } });
    expect((await callJson(inbox, op.name, args)).isError).toBe(true);
    expect(f.calls).toHaveLength(0);
  });
});
