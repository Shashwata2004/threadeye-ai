"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState, type ComponentProps, type ReactNode } from "react";
import { useMe, useSystemStatus, useProviders } from "@/lib/api/hooks";
import { hasPerm } from "@/lib/api/client";
import { request, type Dashboard } from "@/lib/api/operations";
import { Card, CardTitle, useBi } from "@/components/screenKit";
import { ProviderBadge, SampleBadge } from "@/components/badges";
import { HomeIcon } from "@/components/home/HomeIcon";
import styles from "./dashboard.module.css";

const VerdictDonut = dynamic(() => import("@/components/charts/VerdictDonut"), { ssr: false });

function Metric({ label, value, icon, tone, note }: {
  label: string;
  value: ReactNode;
  icon: ComponentProps<typeof HomeIcon>["name"];
  tone: "teal" | "navy" | "amber";
  note?: string;
}) {
  return <div className={styles.metric}>
    <span className={styles.metricIcon} data-tone={tone}><HomeIcon name={icon}/></span>
    <p className={styles.metricLabel}>{label}</p>
    <div className={styles.metricValue}>{value}</div>
    {note && <p className={styles.note}>{note}</p>}
  </div>;
}

function Counts({ counts }: { counts: Record<string, number> }) {
  return <dl className={styles.rows}>{Object.entries(counts).map(([name, count]) =>
    <div key={name}><dt>{name}</dt><dd>{count}</dd></div>)}</dl>;
}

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
  return <div className={styles.page}>
    <header className={styles.heading}>
      <h1>{bi("Dashboard", "ড্যাশবোর্ড")}</h1>
      <p>{bi("Inspection date (Dhaka)", "পরীক্ষার তারিখ (ঢাকা)")} · {dateLabel} · {me?.display_name}</p>
    </header>
    {enabled && <>
      {query.isError && <p role="alert" className={styles.notice} data-tone="red">{bi("Dashboard could not be loaded.", "হিসাব আনা যায়নি।")}</p>}
      <Card className={styles.panel}><div className={styles.filters}>
        <div className={`${styles.field} ${styles.dateField}`}>
          <label htmlFor="inspection-date">{bi("Date", "তারিখ")}</label>
          <div className={styles.dateControls}>
            <input id="inspection-date" type="date" value={day || (allDates ? "" : today ?? "")} max={today}
              onChange={event => {
                if (event.target.validity.valid) setDateSelection(event.target.value);
              }}/>
            <button type="button" disabled={!today}
              aria-pressed={!allDates && !!today && (!day || day === today)}
              onClick={() => setDateSelection(today ?? "")}>
              {bi("Today", "আজ")}
            </button>
            <button type="button"
              aria-pressed={allDates} onClick={() => setDateSelection("all")}>
              {bi("All time", "সব সময়")}
            </button>
            {day && <button type="button" onClick={() => setDateSelection("")}>
              {bi("Clear date", "তারিখ সরান")}
            </button>}
          </div>
        </div>
        <div className={styles.field}><label htmlFor="inspection-mill">{bi("Mill", "মিল")}</label>
          <select id="inspection-mill" value={mill} disabled={!options} onChange={event => {
            const selected = event.target.value;
            setMill(selected);
            if (selected && lots.some(item => item.id === lot && item.mill_id !== selected)) setLot("");
          }}>
            <option value="">{bi("All mills", "সব মিল")}</option>
            {(options?.mills ?? []).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </div>
        <div className={styles.field}><label htmlFor="inspection-lot">{bi("Challan", "চালান")}</label>
          <select id="inspection-lot" value={lot} disabled={!options} onChange={event => setLot(event.target.value)}>
            <option value="">{bi("All challans", "সব চালান")}</option>
            {lots.filter(item => !mill || item.mill_id === mill).map(item =>
              <option key={item.id} value={item.id}>{item.challan} · {item.mill}</option>)}
          </select>
        </div>
      </div></Card>
      <p className={styles.note}>{allDates
        ? bi("Counting the latest finalized inspection per roll across all dates.", "সব তারিখ মিলিয়ে প্রতি রোলের সর্বশেষ চূড়ান্ত পরীক্ষার হিসাব।")
        : bi("Counting the latest finalized inspection per roll on the displayed date.", "দেখানো তারিখে প্রতি রোলের সর্বশেষ চূড়ান্ত পরীক্ষার হিসাব।")}</p>
      {!!data?.simulated_rolls && <p className={styles.disclosure}><SampleBadge/>{bi(
        `${data.simulated_rolls} rolls used simulated video; these are not factory impact measurements.`,
        `${data.simulated_rolls}টি রোলে ভিডিও সিমুলেটেড; এগুলো কারখানার impact-এর মাপ নয়।`)}</p>}
      <section className={styles.metrics} data-testid="kpi-tiles">
        <Metric icon="inspection" tone="teal" label={bi("Rolls inspected", "পরীক্ষিত রোল")} value={data?.rolls ?? "—"}/>
        <Metric icon="decision" tone="teal" label="PASS / BORDERLINE / FAIL" value={data ?
          <ul className={styles.verdicts}>
            <li data-tone="teal"><span className="sr-only">PASS </span>{data.verdicts.PASS ?? 0}</li>
            <li data-tone="amber"><span className="sr-only">BORDERLINE </span>{data.verdicts.BORDERLINE ?? 0}</li>
            <li data-tone="red"><span className="sr-only">FAIL </span>{data.verdicts.FAIL ?? 0}</li>
          </ul> : "—"}/>
        <Metric icon="scoring" tone="navy" label={bi("Average points / 100 sq yd", "প্রতি ১০০ বর্গগজে গড় পয়েন্ট")} value={data?.avg_per_100?.toFixed(2) ?? "—"}/>
        <Metric icon="consistency" tone="teal" label={bi("Average coverage", "গড় কভারেজ")} value={data?.coverage_pct == null ? "—" : `${data.coverage_pct}%`}/>
        <Metric icon="correction" tone="amber" label={bi("Rejected share of reviewed AI flags", "পর্যালোচিত AI সতর্কতার বাতিল অংশ")}
          value={data?.false_alarm_share == null ? "—" : `${(data.false_alarm_share * 100).toFixed(1)}%`}
          note={bi(`${data?.reviewed_detections ?? 0} reviewed flags; not test-set false-positive rate`,
            `${data?.reviewed_detections ?? 0}টি পর্যালোচিত সতর্কতা; test-set false-positive rate নয়`)}/>
      </section>
      {data && <Card className={styles.panel}><CardTitle>{bi("Roll verdict distribution", "রোলের ফলাফলের অনুপাত")}</CardTitle>
        {data.rolls ? <VerdictDonut verdicts={data.verdicts}/> :
          <p className="text-sm">{bi("No finalized inspections match these filters.", "এই ফিল্টারে কোনো চূড়ান্ত পরীক্ষা পাওয়া যায়নি।")}</p>}
      </Card>}
      <div className={styles.panelPair}>
        <Card className={styles.panel}><CardTitle>{day ? bi("Verification on selected date", "বাছাই করা দিনের যাচাই") : bi("Today's verification", "আজকের যাচাই")}</CardTitle>
          <p data-testid="verification-status" className={styles.status} data-tone={failed ? "red" : checked ? "teal" : "amber"}>
            {failed ? bi("RED: check failed", "লাল: যাচাইয়ে সমস্যা") : checked ? bi("GREEN: checked machines passed", "সবুজ: যাচাই করা মেশিন উত্তীর্ণ") :
              running ? bi("Checks are running", "যাচাই চলছে") : bi("AMBER: no check on this date", "হলুদ: এই দিনে যাচাই হয়নি")}</p>
          <Link href="/verification" className={styles.panelLink}>{bi("Open verification", "যাচাই খুলুন")}</Link>
        </Card>
        <Card className={styles.panel}><CardTitle>{bi("Confirmed defects", "নিশ্চিত ত্রুটি")}</CardTitle>
          <Counts counts={data?.defect_mix ?? {}}/>
          {data && !Object.keys(data.defect_mix).length && <p>{bi("No confirmed defects for this selection.", "এই ফিল্টারে নিশ্চিত ত্রুটি নেই।")}</p>}
        </Card>
      </div>
      <div className={styles.panelPair}>{([
        [bi("By machine", "মেশিন অনুযায়ী"), data?.by_machine],
        [bi("By mill", "মিল অনুযায়ী"), data?.by_supplier],
      ] as const).map(([label, counts]) => <Card key={label} className={styles.panel}><CardTitle>{label}</CardTitle>
        <Counts counts={counts ?? {}}/>
      </Card>)}</div>
      <Card className={styles.panel}><CardTitle>{bi("Open inspections", "অসমাপ্ত পরীক্ষা")}</CardTitle>
        {data?.active.map((row) => <p key={row.id}><Link className={styles.panelLink} href={`/inspect/${row.id}`}>
          {row.id.slice(0, 8)} · {row.status}</Link></p>)}
        {data && !data.active.length && <p>{bi("No open inspections.", "অসমাপ্ত পরীক্ষা নেই।")}</p>}
      </Card>
    </>}
    <Card className={styles.panel}><CardTitle>{bi("System", "সিস্টেম")}</CardTitle>
      <div data-testid="system-status">{bi("Database", "ডাটাবেজ")}: {status?.db ?? "—"} · {bi("Worker", "ওয়ার্কার")}: {status?.worker.alive ? bi("Online", "চালু") : bi("Not connected", "সংযুক্ত নেই")}</div>
      <div className={styles.providers}>{providers?.filter((p) => p.active).map((p) => <ProviderBadge key={p.provider_id} name={p.display_name} simulated={p.is_simulated}/>)}</div>
    </Card>
  </div>;
}
