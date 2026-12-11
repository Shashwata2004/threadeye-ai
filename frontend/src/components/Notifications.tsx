"use client";

import { useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useState } from "react";
import { request } from "@/lib/api/operations";
import type { components } from "@/lib/api/schema";
import { ghostBtn, useBi } from "./screenKit";

type Notification = components["schemas"]["DeliveryNotificationOut"] | components["schemas"]["CuttingNotificationOut"];

export function Notifications({userId, kind}: {userId: string; kind: "delivery" | "cutting"}) {
  const bi = useBi();
  const t = useTranslations("lotVerdict.decisions");
  const format = useFormatter();
  const feed = `${kind}-notifications`;
  const storageKey = `threadeye.${feed}.v1.${userId}`;
  const [seen, setSeen] = useState(() => {
    try { return Number(localStorage.getItem(storageKey)) || 0; }
    catch { return 0; }
  });
  const query = useQuery({
    queryKey: [feed, userId],
    queryFn: () => request<Notification[]>(`/api/v1/${feed}`),
    refetchInterval: 15000,
  });
  const entries = query.data ?? [];
  const unread = entries.filter(entry => entry.id > seen).length;

  function markRead() {
    const latest = entries[0]?.id;
    if (latest == null || latest <= seen) return;
    setSeen(latest);
    try { localStorage.setItem(storageKey, String(latest)); }
    catch { /* The read marker still works for the current session. */ }
  }

  return <details className="relative z-20">
    <summary className="te-btn cursor-pointer rounded-md px-3 py-1 text-sm">
      {bi("Notifications", "নোটিফিকেশন")}{unread > 0 && ` (${unread})`}
    </summary>
    <div className="absolute end-0 mt-2 w-[min(21rem,calc(100vw-2rem))] rounded-lg border border-(--te-line) bg-(--te-linen-card) p-3 text-(--te-ink) shadow-lg">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{kind === "delivery"
          ? bi("Delivery decisions", "চালানের সিদ্ধান্ত")
          : bi("Cutting receipts", "কাটিং নির্দেশনা গ্রহণ")}</h2>
        {unread > 0 && <button type="button" className={ghostBtn} onClick={markRead}>{bi("Mark all read", "সব পড়া হয়েছে")}</button>}
      </div>
      {query.isError && <p role="alert" className="text-sm">{bi("Could not load notifications.", "নোটিফিকেশন আনা যায়নি।")}</p>}
      {query.isPending && <p className="text-sm">{bi("Loading…", "লোড হচ্ছে…")}</p>}
      {query.isSuccess && !entries.length && <p className="text-sm">{bi("No notifications yet.", "এখনও কোনো নোটিফিকেশন নেই।")}</p>}
      <ul className="max-h-80 divide-y divide-(--te-line) overflow-y-auto">
        {entries.map(entry => <li key={entry.id} className="py-2 text-sm">
          <Link className="font-semibold text-brand-teal underline"
            href={"roll_code" in entry ? `/inspections/${entry.inspection_id}/cutting` : `/lots/${entry.lot_id}#lot-decision`}
            onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); }}>
            {entry.challan}
          </Link>
          {entry.id > seen && <span className="ms-2 text-xs font-semibold">{bi("New", "নতুন")}</span>}
          {"roll_code" in entry ? <p>{entry.roll_code} · {entry.acknowledged_by
            ? bi(`${entry.acknowledged_by} acknowledged the cutting instructions.`, `${entry.acknowledged_by} কাটিং নির্দেশনা গ্রহণ করেছেন।`)
            : bi("Cutting instructions acknowledged.", "কাটিং নির্দেশনা গ্রহণ করা হয়েছে।")}</p>
            : <p>{entry.mill} · {t(entry.decision)}</p>}
          <time dateTime={entry.at} className="text-xs text-(--te-ink-soft)">
            {format.dateTime(new Date(entry.at), {dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka"})}
          </time>
        </li>)}
      </ul>
    </div>
  </details>;
}
