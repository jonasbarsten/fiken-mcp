import { z } from "zod";
import { defineOperation, type Operation } from "../operations.js";
import { toolJson } from "../context.js";
import { decodeDirectUpload, directUploadProblem, MAX_DIRECT_BASE64_LENGTH } from "../../upload/direct.js";
import { detectType, safeFilename } from "../../upload/detect.js";
import { companySlug, CONFIRM, paged, paging, toolText, withCompany } from "./common.js";

interface FikenInboxDocument {
  documentId: number;
  name: string;
  filename: string;
  status: unknown;
  createdAt: string;
}

export const inboxOperations: Operation[] = [
  defineOperation({
    name: "list_inbox",
    concept: "inbox",
    kind: "read",
    destructive: false,
    title: "List inbox documents",
    description:
      "Documents in the company's inbox (bilag) not yet used as documentation. The upload widget puts receipts here; " +
      "documentId is what create_purchase takes as inboxDocumentId. When the client already has a small file, " +
      "write-enabled inbox connections can use upload_inbox_document (via fiken_write) without a picker. To show the result to the user, use show_table.",
    input: z.object({
      companySlug,
      ...paging,
      status: z.enum(["unused", "used", "all"]).default("unused").describe("Filter to documents that are unused, used, or all"),
      name: z.string().optional().describe("Filter by document name"),
    }),
    async run(ctx, { companySlug: slug, page, pageSize, status, name }) {
      return withCompany(ctx, slug, async () => {
        const { items, total } = await ctx.fiken.list<FikenInboxDocument>(`/companies/${slug}/inbox`, {
          page,
          pageSize,
          status,
          name,
          sortBy: "createdDate desc",
        });
        return paged(
          items.map((d) => ({ documentId: d.documentId, name: d.name, filename: d.filename, status: d.status, createdAt: d.createdAt })),
          total,
          page,
          pageSize,
        );
      });
    },
  }),
  defineOperation({
    name: "upload_inbox_document",
    concept: "inbox",
    kind: "write",
    destructive: true,
    title: "Upload file directly to the inbox",
    description:
      "Upload a small existing or agent-generated PDF, PNG, JPEG or GIF to the company's Fiken inbox without asking the user to pick a file or use curl. " +
      "Use the exact file bytes encoded as standard base64 (at most 1 MiB decoded); never invent or transcribe the payload. " +
      "Returns documentId, which create_purchase takes as inboxDocumentId; attach_inbox_document (via fiken_write) can attach it to a booked document or invoice. " +
      "This only uploads the file, it does not book or send anything. " + CONFIRM,
    input: z.object({
      companySlug,
      filename: z.string().min(1).max(255).describe("Original file basename, with extension; sanitized and corrected using the detected file type"),
      contentBase64: z.string().max(MAX_DIRECT_BASE64_LENGTH).superRefine((value, ctx) => {
        const problem = directUploadProblem(value);
        if (problem) ctx.addIssue({ code: "custom", message: problem });
      }).describe("Exact file bytes, canonical standard base64 (including padding when required); maximum 1 MiB decoded"),
    }),
    async run(ctx, { companySlug: slug, filename: rawName, contentBase64 }) {
      const bytes = decodeDirectUpload(contentBase64);
      const detected = bytes && detectType(bytes);
      if (!bytes || !detected) return toolText("Invalid or unsupported file.");
      const filename = safeFilename(rawName, detected.ext);
      const form = new FormData();
      form.append("name", filename);
      form.append("filename", filename);
      form.append("description", "Uploaded via Fiken MCP");
      form.append("file", new Blob([bytes], { type: detected.mime }), filename);
      return withCompany(ctx, slug, async () => {
        const result = await ctx.fiken.upload(`/companies/${slug}/inbox`, form);
        if (result.id === undefined || !Number.isSafeInteger(result.id) || result.id <= 0) {
          return toolText("Fiken accepted the file but did not return a usable document id. Do not repeat the upload; check list_inbox.");
        }
        return toolJson({ documentId: result.id, name: filename, size: bytes.length, type: detected.mime });
      });
    },
  }),
];
