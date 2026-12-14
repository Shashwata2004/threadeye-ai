"use client";

import { useQueries } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect, useState } from "react";
import { request } from "@/lib/api/operations";
import type { components } from "@/lib/api/schema";
import { ghostBtn, useBi } from "./screenKit";

type Notification = components["schemas"]["DeliveryNotificationOut"]
  | components["schemas"]["CuttingNotificationOut"] | components["schemas"]["WorkflowNotificationOut"];
const kinds = ["cutting", "delivery", "workflow"] as const;
type Kind = (typeof kinds)[number];

function seenKey(kind: Kind, userId: string) {
  return `threadeye.${kind}-notifications.v1.${userId}`;
}

function readSeen(kind: Kind, userId: string) {
  try { return Number(localStorage.getItem(seenKey(kind, userId))) || 0; }
  catch { return 0; }
}

function notificationLink(entry: Notification) {
  if ("roll_code" in entry) return `/inspections/${entry.inspection_id}/cutting`;
  if ("decision" in entry) return `/lots/${entry.lot_id}#lot-decision`;
  if (!entry.inspection_id) return `/lots/${entry.lot_id}`;
  return entry.inspection_finalized
    ? `/inspections/${entry.inspection_id}#roll-decision`
    : `/inspect/${entry.inspection_id}`;
}

export function Notifications({userId, cutting, delivery, workflow}: {
  userId: string; cutting: boolean; delivery: boolean; workflow: boolean;
}) {
  const bi = useBi();
  const t = useTranslations("lotVerdict.decisions");
  const activity = useTranslations("notifications");
  const format = useFormatter();
  const allowed = {cutting, delivery, workflow};
  const feeds = kinds.filter(kind => allowed[kind]);
  const [seen, setSeen] = useState(() => ({
    cutting: readSeen("cutting", userId), delivery: readSeen("delivery", userId), workflow: readSeen("workflow", userId),
  }));
  useEffect(() => {
    function syncReadPosition(event: StorageEvent) {
      const kind = kinds.find(kind => seenKey(kind, userId) === event.key);
      const position = Number(event.newValue);
      if (kind && Number.isSafeInteger(position)) {
        setSeen(current => position > current[kind] ? {...current, [kind]: position} : current);
      }
    }
    window.addEventListener("storage", syncReadPosition);
    return () => window.removeEventListener("storage", syncReadPosition);
  }, [userId]);
  const queries = useQueries({
    queries: feeds.map(kind => ({
      queryKey: [`${kind}-notifications`, userId],
      queryFn: () => request<Notification[]>(`/api/v1/${kind}-notifications`),
      refetchInterval: 15000,
      refetchOnWindowFocus: true,
    })),
  });
  const entries = queries.flatMap((query, index) =>
    (query.data ?? []).map(entry => ({ entry, kind: feeds[index] })),
  ).sort((a, b) => b.entry.id - a.entry.id);
  const unread = entries.filter(({ entry, kind }) => entry.id > seen[kind]).length;

  function markRead() {
    const next = { ...seen };
    for (const { entry, kind } of entries) next[kind] = Math.max(next[kind], entry.id);
    for (const kind of feeds) {
      next[kind] = Math.max(next[kind], readSeen(kind, userId));
      try { localStorage.setItem(seenKey(kind, userId), String(next[kind])); }
      catch { /* The read marker still works for the current session. */ }
    }
    setSeen(next);
  }

  return <details className="relative z-20" onToggle={event => {
    if (event.currentTarget.open) void Promise.all(queries.map(query => query.refetch()));
  }}>
    <summary className="te-btn cursor-pointer rounded-md px-3 py-1 text-sm">
      {bi("Notifications", "নোটিফিকেশন")}{unread > 0 && ` (${unread})`}
    </summary>
    <div className="absolute end-0 mt-2 w-[min(32rem,calc(100vw-2rem))] rounded-lg border border-(--te-line) bg-(--te-linen-card) p-3 text-(--te-ink) shadow-lg">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{workflow
          ? activity("workflow")
          : cutting && delivery
          ? bi("Delivery decisions and cutting updates", "চালানের সিদ্ধান্ত ও কাটিংয়ের খবর")
          : delivery
          ? bi("Delivery decisions", "চালানের সিদ্ধান্ত")
          : bi("Cutting updates", "কাটিংয়ের খবর")}</h2>
        {unread > 0 && <button type="button" className={ghostBtn} onClick={markRead}>{bi("Mark all read", "সব পড়া হয়েছে")}</button>}
      </div>
      {queries.some(query => query.isError) && <p role="alert" className="text-sm">{bi("Could not load notifications.", "নোটিফিকেশন আনা যায়নি।")}</p>}
      {queries.some(query => query.isPending) && <p className="text-sm">{bi("Loading…", "লোড হচ্ছে…")}</p>}
      {queries.every(query => query.isSuccess) && !entries.length && <p className="text-sm">{bi("No notifications yet.", "এখনও কোনো নোটিফিকেশন নেই।")}</p>}
      <ul className="max-h-80 divide-y divide-(--te-line) overflow-y-auto">
        {entries.map(({ entry, kind }) => <li key={entry.id} className="py-2 text-sm">
          <Link className="font-semibold text-brand-teal underline [overflow-wrap:anywhere]"
            href={notificationLink(entry)}
            onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); }}>
            {"roll_code" in entry ? <span className="font-mono">{entry.roll_code}</span>
              : "event" in entry && entry.event === "inspection.complete"
                ? <span className="font-mono">{entry.roll_codes?.[0] ?? entry.challan}</span>
                : entry.challan}
          </Link>
          {entry.id > seen[kind] && <span className="ms-2 text-xs font-semibold">{bi("New", "নতুন")}</span>}
          {"roll_code" in entry ? <>
            <p className="text-xs text-(--te-ink-soft)">{entry.challan}</p>
            <p>{entry.event === "cutting.complete"
              ? entry.completed_by
                ? bi(`${entry.completed_by} marked cutting work done.`, `${entry.completed_by} কাটিং কাজ শেষ করেছেন।`)
                : bi("Cutting work marked done.", "কাটিং কাজ শেষ হয়েছে।")
              : entry.acknowledged_by
              ? bi(`${entry.acknowledged_by} acknowledged the cutting instructions.`, `${entry.acknowledged_by} কাটিং নির্দেশনা গ্রহণ করেছেন।`)
              : bi("Cutting instructions acknowledged.", "কাটিং নির্দেশনা গ্রহণ করা হয়েছে।")}</p>
          </>
            : <>
              {"event" in entry ? (
                entry.event === "inspection.complete" ? <>
                  <p className="text-xs text-(--te-ink-soft)">{entry.challan}</p>
                  <p>{activity("inspectionCompleted")}</p>
                </> : <p>{entry.event === "lot.create"
                  ? activity("challanRegistered")
                  : activity("rollsRegistered", { count: entry.roll_count ?? 0 })}</p>
              ) : <p>{entry.mill} · {t(entry.decision)}</p>}
              {!("event" in entry && entry.event === "inspection.complete") && !!entry.roll_codes?.length && (
                <ul aria-label={bi("Roll codes", "রোল কোড")} className="font-mono text-xs [overflow-wrap:anywhere]">
                  {entry.roll_codes.map(code => <li key={code}>{code}</li>)}
                </ul>
              )}
              {"decision" in entry && entry.roll_count > (entry.roll_codes?.length ?? 0) && (
                <p className="text-xs text-(--te-ink-soft)">{bi(
                  `${format.number(entry.roll_count)} rolls in this challan`,
                  `এই চালানে মোট ${format.number(entry.roll_count)}টি রোল`,
                )}</p>
              )}
            </>}
          <time dateTime={entry.at} className="text-xs text-(--te-ink-soft)">
            {format.dateTime(new Date(entry.at), {dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka"})}
          </time>
        </li>)}
      </ul>
    </div>
  </details>;
}
