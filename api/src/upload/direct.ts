import { detectType } from "./detect.js";

// A compact fallback for clients that can pass bytes in MCP calls but cannot
// reach the ticketed HTTP endpoint. Leave ample headroom for JSON and Lambda
// request encoding; use the existing widget/HTTP route for larger documents.
export const MAX_DIRECT_UPLOAD_BYTES = 1024 * 1024;
export const MAX_DIRECT_BASE64_LENGTH = 4 * Math.ceil(MAX_DIRECT_UPLOAD_BYTES / 3);

/** Only canonical, padded standard base64: Buffer's decoder alone is deliberately permissive. */
export function decodeDirectUpload(value: string): Uint8Array<ArrayBuffer> | undefined {
  if (value.length === 0 || value.length > MAX_DIRECT_BASE64_LENGTH || value.length % 4 !== 0) return undefined;
  if (/[^A-Za-z0-9+/=]/.test(value)) return undefined;
  const decoded = Buffer.from(value, "base64");
  if (decoded.length === 0 || decoded.length > MAX_DIRECT_UPLOAD_BYTES || decoded.toString("base64") !== value) return undefined;
  return new Uint8Array(decoded);
}

export function directUploadProblem(value: string): string | undefined {
  const bytes = decodeDirectUpload(value);
  if (!bytes) return "Provide a nonempty, canonical standard base64 file of at most 1 MiB.";
  if (!detectType(bytes)) return "Only PDF, PNG, JPEG and GIF files are supported (checked by magic bytes).";
  return undefined;
}
