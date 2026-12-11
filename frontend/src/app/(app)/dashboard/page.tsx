"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useMe, useSystemStatus, useProviders } from "@/lib/api/hooks";
import { hasPerm } from "@/lib/api/client";
import { request, type Dashboard } from "@/lib/api/operations";
import { Card, CardTitle, KpiCard, PageHeader, inputCls, screenRoot, useBi } from "@/components/screenKit";
import { ProviderBadge, SampleBadge } from "@/components/badges";

const VerdictDonut = dynamic(() => import("@/components/charts/VerdictDonut"), { ssr: false });

export default function DashboardPage() {
  const bi = useBi();
  const {data: me} = useMe();
  const {data: status} = useSystemStatus();
  const {data: providers} = useProviders();
  const [dateSelection, setDateSelection] = useState("");
  const allTime = dateSelection === "all";
  const day = allTime ? "" : dateSelection;
  const [mill, setMill] = useState("");
  const [lot, setLot] = useState("");
  const enabled = hasPerm(me, "dashboard.read") || hasPerm(me, "dashboard.own_shift");
  const filters = new URLSearchParams();
  if (day) filters.set("day", day);
  if (allTime) filters.set("all_time", "true");
  if (mill) filters.set("mill_id", mill);
  if (lot) filters.set("lot_id", lot);
  const query = useQuery({queryKey: ["dashboard", me?.id, dateSelection, mill, lot], enabled,
    queryFn: () => request<Dashboard>(`/api/v1/dashboard?${filters}`),
    refetchInterval: 15000, placeholderData: keepPreviousData});
  const data = query.isPlaceholderData ? undefined : query.data;
  const options = query.data?.filter_options;
  const lots = options?.lots ?? [];
  const today = query.data?.today;
  const allDates = allTime || (!day && !!(mill || lot));
  const dateLabel = allDates ? bi("All dates", "সব তারিখ") : day || today || "—";
  const verification = Object.values(data?.verification ?? {});
  const failed = verification.some((v) => v.passed === false || v.status === "failed");
  const running = verification.some((v) => v.status === "running" || v.status === "queued");
  const checked = verification.length && !failed && !running;
  return <div className={`${screenRoot} space-y-5`}>
    <PageHeader title={bi("Dashboard", "ড্যাশবোর্ড")} sample={false}
      subtitle={`${bi("Inspection date (Dhaka)", "পরীক্ষার তারিখ (ঢাকা)")} · ${dateLabel} · ${me?.display_name ?? ""}`}/>
    {enabled && <>
      {query.isError && <p role="alert" className="text-red-600">{bi("Dashboard could not be loaded.", "হিসাব আনা যায়নি।")}</p>}
      <Card><div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <label htmlFor="inspection-date" className="text-sm">{bi("Date", "তারিখ")}</label>
          <div className="flex flex-wrap items-center gap-2">
            <input id="inspection-date" type="date" className={`${inputCls} min-w-0`} value={day || (allDates ? "" : today ?? "")} max={today}
              onChange={event => {
                if (event.target.validity.valid) setDateSelection(event.target.value);
              }}/>
            <button type="button" className="te-btn shrink-0 rounded-md px-3 py-2 text-sm" disabled={!today}
              aria-pressed={!allDates && !!today && (!day || day === today)}
              onClick={() => setDateSelection(today ?? "")}>
              {bi("Today", "আজ")}
            </button>
            <button type="button" className="te-btn shrink-0 rounded-md px-3 py-2 text-sm"
              aria-pressed={allDates} onClick={() => setDateSelection("all")}>
              {bi("All time", "সব সময়")}
            </button>
            {day && <button type="button" className="te-btn shrink-0 rounded-md px-3 py-2 text-sm" onClick={() => setDateSelection("")}>
              {bi("Clear date", "তারিখ সরান")}
            </button>}
          </div>
        </div>
        <label className="space-y-1 text-sm"><span>{bi("Mill", "মিল")}</span>
          <select className={inputCls} value={mill} disabled={!options} onChange={event => {
            const selected = event.target.value;
            setMill(selected);
            if (selected && lots.some(item => item.id === lot && item.mill_id !== selected)) setLot("");
          }}>
            <option value="">{bi("All mills", "সব মিল")}</option>
            {(options?.mills ?? []).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm"><span>{bi("Challan", "চালান")}</span>
          <select className={inputCls} value={lot} disabled={!options} onChange={event => setLot(event.target.value)}>
            <option value="">{bi("All challans", "সব চালান")}</option>
            {lots.filter(item => !mill || item.mill_id === mill).map(item =>
              <option key={item.id} value={item.id}>{item.challan} · {item.mill}</option>)}
          </select>
        </label>
      </div></Card>
      <p className="text-sm text-slate-500">{allDates
        ? bi("Counting the latest finalized inspection per roll across all dates.", "সব তারিখ মিলিয়ে প্রতি রোলের সর্বশেষ চূড়ান্ত পরীক্ষার হিসাব।")
        : bi("Counting the latest finalized inspection per roll on the displayed date.", "দেখানো তারিখে প্রতি রোলের সর্বশেষ চূড়ান্ত পরীক্ষার হিসাব।")}</p>
      {!!data?.simulated_rolls && <p className="flex items-center gap-2 text-sm"><SampleBadge/>{bi(
        `${data.simulated_rolls} rolls used simulated video; these are not factory impact measurements.`,
        `${data.simulated_rolls}টি রোলে ভিডিও সিমুলেটেড; এগুলো কারখানার impact-এর মাপ নয়।`)}</p>}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="kpi-tiles">
        <KpiCard label={bi("Rolls inspected", "পরীক্ষিত রোল")} value={data?.rolls ?? "—"}/>
        <KpiCard label="PASS / BORDERLINE / FAIL" value={data ?
          `${data.verdicts.PASS ?? 0} / ${data.verdicts.BORDERLINE ?? 0} / ${data.verdicts.FAIL ?? 0}` : "—"}/>
        <KpiCard label={bi("Average points / 100 sq yd", "প্রতি ১০০ বর্গগজে গড় পয়েন্ট")} value={data?.avg_per_100?.toFixed(2) ?? "—"}/>
        <KpiCard label={bi("Average coverage", "গড় কভারেজ")} value={data?.coverage_pct == null ? "—" : `${data.coverage_pct}%`}/>
        <KpiCard label={bi("Rejected share of reviewed AI flags", "পর্যালোচিত AI সতর্কতার বাতিল অংশ")}
          value={data?.false_alarm_share == null ? "—" : `${(data.false_alarm_share * 100).toFixed(1)}%`}
          sub={bi(`${data?.reviewed_detections ?? 0} reviewed flags; not test-set false-positive rate`,
            `${data?.reviewed_detections ?? 0}টি পর্যালোচিত সতর্কতা; test-set false-positive rate নয়`)}/>
      </section>
      {data && <Card><CardTitle>{bi("Roll verdict distribution", "রোলের ফলাফলের অনুপাত")}</CardTitle>
        {data.rolls ? <VerdictDonut verdicts={data.verdicts}/> :
          <p className="text-sm">{bi("No finalized inspections match these filters.", "এই ফিল্টারে কোনো চূড়ান্ত পরীক্ষা পাওয়া যায়নি।")}</p>}
      </Card>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><CardTitle>{day ? bi("Verification on selected date", "বাছাই করা দিনের যাচাই") : bi("Today's verification", "আজকের যাচাই")}</CardTitle>
          <p data-testid="verification-status" className={failed ? "text-red-600" : checked ? "text-emerald-600" : "text-brand-amber"}>
            {failed ? bi("RED: check failed", "লাল: যাচাইয়ে সমস্যা") : checked ? bi("GREEN: checked machines passed", "সবুজ: যাচাই করা মেশিন উত্তীর্ণ") :
              running ? bi("Checks are running", "যাচাই চলছে") : bi("AMBER: no check on this date", "হলুদ: এই দিনে যাচাই হয়নি")}</p>
          <Link href="/verification" className="text-brand-teal underline">{bi("Open verification", "যাচাই খুলুন")}</Link>
        </Card>
        <Card><CardTitle>{bi("Confirmed defects", "নিশ্চিত ত্রুটি")}</CardTitle>
          {Object.entries(data?.defect_mix ?? {}).map(([name, n]) => <p key={name}>{name}: {n}</p>)}
          {data && !Object.keys(data.defect_mix).length && <p>{bi("No confirmed defects for this selection.", "এই ফিল্টারে নিশ্চিত ত্রুটি নেই।")}</p>}
        </Card>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">{[
        [bi("By machine", "মেশিন অনুযায়ী"), data?.by_machine],
        [bi("By mill", "মিল অনুযায়ী"), data?.by_supplier],
      ].map(([label, counts], index) => <Card key={index}><CardTitle>{String(label)}</CardTitle>
        {Object.entries((counts ?? {}) as Record<string, number>).map(([name, n]) => <p key={name}>{name}: {n}</p>)}
      </Card>)}</div>
      <Card><CardTitle>{bi("Open inspections", "অসমাপ্ত পরীক্ষা")}</CardTitle>
        {data?.active.map((row) => <p key={row.id}><Link className="text-brand-teal underline" href={`/inspect/${row.id}`}>
          {row.id.slice(0, 8)} · {row.status}</Link></p>)}
        {data && !data.active.length && <p>{bi("No open inspections.", "অসমাপ্ত পরীক্ষা নেই।")}</p>}
      </Card>
    </>}
    <Card><CardTitle>{bi("System", "সিস্টেম")}</CardTitle>
      <div data-testid="system-status">{bi("Database", "ডাটাবেজ")}: {status?.db ?? "—"} · {bi("Worker", "ওয়ার্কার")}: {status?.worker.alive ? bi("Online", "চালু") : bi("Not connected", "সংযুক্ত নেই")}</div>
      {providers?.filter((p) => p.active).map((p) => <ProviderBadge key={p.provider_id} name={p.display_name} simulated={p.is_simulated}/>)}
    </Card>
  </div>;
}
