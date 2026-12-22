import { z } from "zod";
import { defineOperation, type Operation } from "../operations.js";
import { toolJson } from "../context.js";
import { companySlug } from "./common.js";

/** Company slugs are lowercase words joined by hyphens; anything else never reaches Fiken's web app. */
const SLUG = /^[a-z0-9-]+$/;

/**
 * Experiments against the endpoints Fiken's own screens use (`/data/foretak/...`), which the public API
 * does not cover. They are undocumented and unversioned, so nothing here may write until a read has shown
 * that the login is accepted at all.
 */
export const unstableOperations: Operation[] = [
  defineOperation({
    name: "unstable_probe_internal_api",
    concept: "unstable",
    kind: "read",
    destructive: false,
    title: "Probe Fiken's internal endpoints (unstable)",
    description:
      "Experiment, read-only: asks one of the undocumented endpoints behind Fiken's own screens (the company's bank account list) with the connector's normal Fiken login, and reports only whether Fiken accepted it: HTTP status, content type, any redirect target, and the number of items when the answer is a JSON list. No accounting data is returned. Answers the question of whether this login works outside the public API; it books and changes nothing.",
    input: z.object({ companySlug }),
    async run(ctx, { companySlug: slug }) {
      if (!SLUG.test(slug)) return { content: [{ type: "text", text: "companySlug must be a slug from list_companies." }], isError: true };
      const res = await ctx.fiken.internalGet(`/data/foretak/${slug}/bank/bkbf/kontoer`);
      const contentType = res.headers.get("content-type");
      let items: number | undefined;
      if (res.ok && contentType?.includes("json")) {
        const body: unknown = await res.json();
        if (Array.isArray(body)) items = body.length;
      }
      return toolJson({
        endpoint: "/data/foretak/{companySlug}/bank/bkbf/kontoer",
        status: res.status,
        accepted: res.ok && items !== undefined,
        contentType,
        redirect: res.headers.get("location") ?? undefined,
        items,
      });
    },
  }),
];
