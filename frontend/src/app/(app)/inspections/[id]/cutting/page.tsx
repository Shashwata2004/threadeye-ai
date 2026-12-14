"use client";

import { RequestError } from "@/components/RequestError";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useMe } from "@/lib/api/hooks";
import { hasPerm } from "@/lib/api/client";
import { request, type Cutting } from "@/lib/api/operations";
import { CuttingRollMap } from "@/components/CuttingRollMap";
import { Card, CardTitle, KpiCard, PageHeader, primaryBtn, ghostBtn, inputCls, screenRoot, useBi } from "@/components/screenKit";

export default function CuttingPage() {
  const {id} = useParams<{id: string}>();
  const bi = useBi();
  const {data: me} = useMe();
  const client = useQueryClient();
  const [pendingAction, setPendingAction] = useState<"approve" | "acknowledge" | "complete" | "policy" | null>(null);
  const busy = pendingAction !== null;
  const [error, setError] = useState("");
  const query = useQuery({queryKey: ["cutting", id], queryFn: () => request<Cutting>(`/api/v1/inspections/${id}/cutting`),
    refetchInterval: 15000});
  async function decide(action: "approve" | "acknowledge" | "complete") {
    setPendingAction(action); setError("");
    try {
      const updated = await request<Cutting>(`/api/v1/inspections/${id}/cutting/${action}`, {});
      await client.cancelQueries({queryKey: ["cutting", id], exact: true});
      client.setQueryData(["cutting", id], updated);
      // The saved sheet can accept the next action while the other screens refresh.
      void Promise.all([
        client.invalidateQueries({queryKey: ["cutting-work"], refetchType: "all"}),
        client.invalidateQueries({queryKey: ["inspections"]}),
        client.invalidateQueries({queryKey: ["cutting-notifications"]}),
      ]);
    }
    catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      await client.invalidateQueries({queryKey: ["cutting", id]});
    } finally {setPendingAction(null);}
  }
  async function selectPolicy(selection: NonNullable<Cutting["policy_selection"]>) {
    setPendingAction("policy"); setError("");
    try {
      const updated = await request<Cutting>(`/api/v1/inspections/${id}/cutting/policy`, {selection}, "PUT");
      client.setQueryData(["cutting", id], updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      await client.invalidateQueries({queryKey: ["cutting", id]});
    } finally {setPendingAction(null);}
  }
  const data = query.data;
  const policyDisabled = busy || data?.policy_locked || data?.status !== "draft" || !hasPerm(me, "cutting.approve");
  return <div className={`${screenRoot} space-y-4`}>
    <Link className={ghostBtn} href="/cutting">{bi("Back to cutting work", "কাটিং কাজের তালিকায় ফিরুন")}</Link>
    <PageHeader title={bi("Cutting sheet", "কাটিং নির্দেশনা")} sample={!!data?.simulated}
      subtitle={bi("Whole-width skip zones from confirmed defects, buyer margins and minimum usable pieces.",
        "নিশ্চিত ত্রুটি, বায়ারের মার্জিন ও ন্যূনতম টুকরোর দৈর্ঘ্য অনুযায়ী পুরো প্রস্থজুড়ে বাদ দেওয়ার অংশ।")}/>
    <Link href={`/inspections/${id}`} className={ghostBtn}>{bi("Back to inspection", "পরীক্ষায় ফিরুন")}</Link>
    {error && <p role="alert" className="text-red-600">{error}</p>}
    {query.error && <RequestError error={query.error} retry={query.refetch} />}
    {query.isLoading && <p>{bi("Loading…", "লোড হচ্ছে…")}</p>}
    {data && <>
      {data.approval_block_reason && <p id="cutting-block-reason" role="alert" className="rounded border border-amber-500 bg-amber-500/10 p-3">
        {data.approval_block_reason === "lot_rejected"
          ? bi("The whole delivery was rejected for return. Do not cut this roll.",
            "পুরো চালান ফেরত দেওয়ার সিদ্ধান্ত হয়েছে। এই রোল কাটবেন না।")
          : data.approval_block_reason === "lot_roll_rejected"
          ? bi("This roll is marked for return in the delivery decision. Do not cut this roll.",
            "চালানের সিদ্ধান্তে এই রোল মিলে ফেরতের তালিকায় আছে। এই রোল কাটবেন না।")
          : data.approval_block_reason === "rejected"
          ? bi("This roll is rejected for return to the mill. Cutting approval and receipt are blocked.",
            "এই রোল মিলে ফেরত পাঠানোর সিদ্ধান্ত হয়েছে। কাটিং অনুমোদন ও গ্রহণ বন্ধ আছে।")
          : data.approval_block_reason === "superseded"
            ? bi("A newer finalized inspection exists for this roll. Open its cutting sheet.",
              "এই রোলের আরও নতুন চূড়ান্ত পরীক্ষা আছে। সেই পরীক্ষার কাটিং নির্দেশনা খুলুন।")
            : bi("Record the supervisor's Accept or Accept with claim decision before approving cutting.",
              "কাটিং অনুমোদনের আগে সুপারভাইজারের গ্রহণ বা দাবি সহ গ্রহণের সিদ্ধান্ত রেকর্ড করুন।")}
      </p>}
      <Card><label className="block space-y-2">
        <span className="font-semibold">{bi("Cutting policy", "কাটিং নীতি")}</span>
        <select aria-label={bi("Cutting policy", "কাটিং নীতি")} className={inputCls}
          value={data.policy_selection ?? "buyer"}
          disabled={policyDisabled}
          onChange={e => void selectPolicy(e.target.value as NonNullable<Cutting["policy_selection"]>)}>
          <option value="buyer">{bi("Buyer policy (automatic default)", "বায়ারের নিয়ম (স্বয়ংক্রিয় নির্বাচন)")}</option>
          <option value="all">{bi("Skip every confirmed defect (1–4 points)", "সব নিশ্চিত ত্রুটি বাদ (১–৪ পয়েন্ট)")}</option>
          <option value="two_plus">{bi("Skip defects of 2 points or more", "২ পয়েন্ট বা বেশি হলে বাদ")}</option>
          <option value="three_plus">{bi("Skip defects of 3 points or more", "৩ পয়েন্ট বা বেশি হলে বাদ")}</option>
          <option value="four_plus">{bi("Skip 4-point defects only", "শুধু ৪ পয়েন্টের ত্রুটি বাদ")}</option>
        </select>
      </label><p className="mt-2 text-sm text-slate-500">{data.policy_locked || data.status !== "draft"
        ? bi("This cutting policy is locked after approval.", "অনুমোদনের পর এই কাটিং নীতি স্থির করা হয়েছে; বদলানো যাবে না।")
        : bi("The buyer policy is selected automatically. A supervisor can select another policy before approval; it saves automatically and updates the red zones. Roll PASS/FAIL rules stay the same.",
          "বায়ারের নিয়ম নিজে থেকেই নির্বাচিত থাকে। অনুমোদনের আগে সুপারভাইজার অন্য নীতি বাছলে সেটি স্বয়ংক্রিয়ভাবে সেভ হবে ও লাল অংশ বদলাবে। রোলের PASS/FAIL-এর নিয়ম একই থাকবে।")}</p></Card>
      <div className="grid gap-3 sm:grid-cols-3"><KpiCard label={bi("Usable (yd)", "ব্যবহারযোগ্য (গজ)")} value={data.plan.usable_yd.toFixed(3)}/>
        <KpiCard label={bi("Skip (yd)", "বাদ (গজ)")} value={data.plan.skipped_yd.toFixed(3)} tone="red"/>
        <KpiCard label={bi("Status", "অবস্থা")}
          value={data.status === "completed" ? bi("Work done", "কাজ শেষ")
            : data.status === "draft" ? bi("Draft", "খসড়া")
            : data.status === "approved" ? bi("Approved", "অনুমোদিত") : bi("Acknowledged", "গ্রহণ নিশ্চিত")}/></div>
      <Card><CardTitle>{bi("Roll strip and segments", "রোলের মানচিত্র ও অংশ")}</CardTitle>
        <CuttingRollMap key={data.source_hash} data={data}/>
        <table className="w-full text-left text-sm"><thead><tr><th>{bi("From (yd)", "শুরু (গজ)")}</th><th>{bi("To (yd)", "শেষ (গজ)")}</th><th>{bi("Action", "করণীয়")}</th></tr></thead>
          <tbody>{data.plan.segments.map((s, i) => <tr key={i} className="border-t border-slate-300"><td className="py-2">{s.start_yd.toFixed(3)}</td><td>{s.end_yd.toFixed(3)}</td><td>{s.action === "keep" ? bi("KEEP", "রাখুন") : bi("SKIP", "বাদ দিন")}</td></tr>)}</tbody></table>
        <p className="mt-3 text-sm text-slate-500">{bi("Margin / minimum piece / minimum defect points", "মার্জিন / ন্যূনতম টুকরো / ন্যূনতম ত্রুটি পয়েন্ট")}: {data.plan.policy.margin_in} in / {data.plan.policy.min_piece_yd} yd / {data.plan.policy.min_points_to_cut} pt</p>
      </Card>
      <div className="flex flex-wrap gap-3">
        {hasPerm(me, "cutting.approve") && data.status === "draft" && <button className={primaryBtn} disabled={busy || !!data.approval_block_reason} onClick={() => void decide("approve")}>{bi("Approve cutting plan", "কাটিং অনুমোদন")}</button>}
        {hasPerm(me, "cutting.acknowledge") && data.status === "approved" &&
          <button type="button" className={primaryBtn} disabled={busy || !!data.approval_block_reason}
            aria-busy={pendingAction === "acknowledge"} onClick={() => void decide("acknowledge")}>
            {pendingAction === "acknowledge" ? bi("Saving…", "সেভ হচ্ছে…") : bi("Acknowledge instructions", "নির্দেশনা গ্রহণ নিশ্চিত")}
          </button>}
        {hasPerm(me, "cutting.acknowledge") && data.status === "acknowledged" &&
          <button type="button" className={primaryBtn} disabled={busy || !!data.approval_block_reason}
            aria-busy={pendingAction === "complete"}
            aria-describedby={data.approval_block_reason ? "cutting-block-reason" : undefined} onClick={() => void decide("complete")}>
            {pendingAction === "complete" ? bi("Saving…", "সেভ হচ্ছে…") : bi("Mark work done", "কাজ শেষ করুন")}
          </button>}
        <a className={ghostBtn} target="_blank" rel="noopener" href={`/api/v1/inspections/${id}/cutting.pdf?lang=en`}>PDF · English</a>
        <a className={ghostBtn} target="_blank" rel="noopener" href={`/api/v1/inspections/${id}/cutting.pdf?lang=bn`}>PDF · বাংলা</a>
      </div>
      <p className="break-all font-mono text-xs text-slate-500">SHA256: {data.source_hash}</p>
    </>}
  </div>;
}
