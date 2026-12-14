import type { components } from "./schema";
import { ApiError, readTimeoutMs } from "./client";
import { errorDetail } from "./hooks";

export type Profile = components["schemas"]["ProfileOut"];
export type Rules = components["schemas"]["RuleProfile"];
export type MachineDetail = components["schemas"]["MachineDetail"];
export type User = components["schemas"]["UserOut"];
export type Run = components["schemas"]["RunOut"];
export interface Cutting {
  inspection_id: string; source_hash: string; simulated: boolean;
  policy_selection?: "buyer" | "all" | "two_plus" | "three_plus" | "four_plus";
  policy_locked?: boolean;
  approval_block_reason?: "lot_rejected" | "lot_roll_rejected" | "rejected" | "superseded" | "awaiting_acceptance" | null;
  fabric?: {image_url: string; length_yd: number; width_cm: number} | null;
  defects?: {id: string; number: number; cls: string; start_yd: number; end_yd: number;
    across_start_cm: number; across_end_cm: number}[];
  status: "draft" | "approved" | "acknowledged" | "completed";
  approved_at: string | null; acknowledged_at: string | null; completed_at: string | null;
  plan: {length_yd: number; usable_yd: number; skipped_yd: number;
    segments: {start_yd: number; end_yd: number; action: "keep" | "skip"}[];
    policy: {margin_in: number; min_piece_yd: number; min_points_to_cut: number}};
}
export interface CuttingWork {
  inspection_id: string; roll_code: string; challan: string;
  status: "approved" | "acknowledged" | "completed";
  approved_at: string; acknowledged_at: string | null; completed_at: string | null;
  usable_yd: number; skipped_yd: number;
}
export interface Dashboard {
  date: string | null; scope: string; rolls: number; verdicts: Record<string, number>; avg_per_100: number | null;
  today: string;
  false_alarm_share: number | null; reviewed_detections: number; simulated_rolls: number;
  defect_mix: Record<string, number>;
  coverage_pct: number | null; by_machine: Record<string, number>; by_supplier: Record<string, number>;
  active: {id: string; roll_id: string; status: string}[];
  filter_options: {
    mills: {id: string; name: string}[];
    lots: {id: string; challan: string; mill_id: string; mill: string}[];
  };
}

export async function request<T>(url: string, body?: unknown, method = "POST"): Promise<T> {
  const response = await fetch(url, {credentials: "same-origin", method: body === undefined ? "GET" : method,
    signal: body === undefined ? AbortSignal.timeout(readTimeoutMs) : undefined,
    headers: body === undefined ? undefined : {"Content-Type": "application/json"},
    body: body === undefined ? undefined : JSON.stringify(body)});
  const data = await response.json().catch(() => null);
  if (response.ok && data === null) throw new ApiError(502, "Invalid response");
  if (!response.ok) throw new ApiError(response.status, errorDetail(data, response.status));
  return data as T;
}
