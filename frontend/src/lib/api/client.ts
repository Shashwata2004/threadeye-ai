import createClient from "openapi-fetch";
import type { components, paths } from "./schema";

export const cloudDemo = process.env.NEXT_PUBLIC_CLOUD_DEMO === "true";
// Give the hosted API time to start on the first request. Local failures can surface sooner.
export const readTimeoutMs = cloudDemo ? 45_000 : 20_000;

// Same-origin: Caddy (edge) or Next.js rewrites (dev/cloud) route /api to FastAPI. Types come from
// docs/api/openapi.json via `pnpm gen:api`, so the contract is shared with the backend.
export const api = createClient<paths>({
  baseUrl: "", credentials: "same-origin",
  fetch: (request) => request.method === "GET"
    ? fetch(request, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(readTimeoutMs)]) })
    : fetch(request),
});

export type Me = components["schemas"]["MeOut"];
export type SystemStatus = components["schemas"]["SystemStatusOut"];
export type Health = components["schemas"]["HealthOut"];
export type ProviderAvailability = components["schemas"]["ProviderAvailabilityOut"];
export type AuditEntry = components["schemas"]["AuditEntryOut"];
export type AuditVerify = components["schemas"]["AuditVerifyOut"];
export type Role = Me["role"];

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function hasPerm(me: Me | null | undefined, perm: string): boolean {
  return !!me && me.permissions.includes(perm);
}
export type Lot = components["schemas"]["LotOut"];
export type LotVerdict = components["schemas"]["LotVerdictOut"];
export type MillScorecard = components["schemas"]["MillScorecard"];
export type Roll = components["schemas"]["RollOut"];
export type RollCreate = components["schemas"]["RollCreate"];
export type Inspection = components["schemas"]["InspectionSnapshot"];
export type InspectionListItem = components["schemas"]["InspectionListItem"];
export type Defect = components["schemas"]["DefectOut"];
// view_region is a 4-tuple in the schema; the generated response type widens it to number[].
export type Track = Omit<components["schemas"]["TrackOut"], "view_region"> & { view_region: number[] };
export type SamplingPlan = components["schemas"]["SamplingPlanOut"];
export type ScoreSummary = components["schemas"]["ScoreSummary"];
export type EventEnvelope = components["schemas"]["EventEnvelope"];
export type Dataset = components["schemas"]["DatasetOut"];
export type Machine = components["schemas"]["MachineOut"];

/** Defect classes the inspector can choose (taxonomy.yaml, kind "defect"). */
export const DEFECT_CLASSES = [
  "hole",
  "stain",
  "oil_stain",
  "slub",
  "broken_yarn",
  "missing_yarn",
  "knot",
  "crease_mark",
  "contamination",
  "shade_bar",
  "selvage_defect",
  "other_defect",
] as const;

export const REJECT_REASONS = [
  "sticker",
  "loose_thread",
  "wrinkle",
  "pin_hole",
  "hand",
  "board",
  "not_visible",
  "other",
] as const;

/** A fresh key per user action: a retried request with the same key is applied once. */
export function idempotencyKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();

  // Edge deployments may serve the app over HTTP on the local network.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
