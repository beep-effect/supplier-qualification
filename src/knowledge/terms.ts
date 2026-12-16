import type { Tenant } from "../contract/model.ts";
import { digest } from "../server/hash.ts";

/** Match concepts by company and normalized spelling, while keeping the original text for display. */
export const normalizeTerm = (s: string) =>
  s.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
export const termKey = (tenant: Tenant, phrase: string) =>
  digest([tenant, "purchasing", normalizeTerm(phrase)]);
