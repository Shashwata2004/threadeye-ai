"use client";

import { RequestError } from "@/components/RequestError";

import Link from "next/link";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFormatter } from "next-intl";
import { useState } from "react";
import { hasPerm } from "@/lib/api/client";
import { useMe } from "@/lib/api/hooks";
import { request, type Cutting, type CuttingWork } from "@/lib/api/operations";
import { Card, PageHeader, Pill, ghostBtn, inputCls, primaryBtn, screenRoot, useBi } from "@/components/screenKit";

const completeCuttingKey = ["complete-cutting"];

export default function CuttingWorkPage() {
  const bi = useBi();
  const format = useFormatter();
  const client = useQueryClient();
  const {data: me} = useMe();
  const [filter, setFilter] = useState("approved");
  const query = useQuery({queryKey: ["cutting-work"], queryFn: () => request<CuttingWork[]>("/api/v1/cutting"),
    refetchInterval: 15000});
  const finish = useMutation({
    mutationKey: completeCuttingKey,
    mutationFn: ({inspection_id}: CuttingWork) => request<Cutting>(`/api/v1/inspections/${inspection_id}/cutting/complete`, {}),
    onSuccess: async (sheet, item) => {
      client.setQueryData(["cutting", item.inspection_id], sheet);
      await Promise.all([
        client.invalidateQueries({queryKey: ["cutting-work"]}),
        client.invalidateQueries({queryKey: ["cutting-notifications"]}),
        client.invalidateQueries({queryKey: ["inspections"]}),
      ]);
    },
  });
  const pendingRolls = useMutationState({
    filters: {mutationKey: completeCuttingKey, exact: true, status: "pending"},
    select: mutation => (mutation.state.variables as CuttingWork).inspection_id,
  });
  const items = (query.data ?? []).filter(item => filter === "all" || item.status === filter);
  return <div className={`${screenRoot} space-y-4`}>
    <PageHeader title={bi("Cutting work", "কাটিং কাজ")} sample={false}
      subtitle={bi("Acknowledge the QC-approved instructions, then mark the roll done when you finish cutting.",
        "QC অনুমোদিত নির্দেশনা গ্রহণ করুন। রোল কাটা শেষ হলে কাজ শেষ করুন বাটনে চাপ দিন।")}/>
    <Card>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">{bi("Show", "দেখান")}
          <select className={inputCls} value={filter} onChange={event => setFilter(event.target.value)}>
            <option value="approved">{bi("Awaiting receipt", "গ্রহণের অপেক্ষায়")}</option>
            <option value="acknowledged">{bi("Receipt acknowledged", "গ্রহণ নিশ্চিত করা হয়েছে")}</option>
            <option value="completed">{bi("Work done", "কাজ শেষ")}</option>
            <option value="all">{bi("All approved instructions", "সব অনুমোদিত নির্দেশনা")}</option>
          </select>
        </label>
        <button className={ghostBtn} disabled={query.isFetching} onClick={() => void query.refetch()}>{bi("Refresh", "আবার দেখুন")}</button>
      </div>
      {finish.isError && <p role="alert" className="mb-3 text-sm text-red-600">
        {finish.variables.roll_code} · {bi("Could not mark cutting work done.", "কাটিং কাজ শেষ হিসেবে সেভ হয়নি।")} {finish.error.message}
      </p>}
      {finish.isSuccess && <p role="status" className="mb-3 text-sm">
        {finish.variables.roll_code} · {bi("Work marked done", "কাজ শেষ হিসেবে সেভ হয়েছে")}
      </p>}
      {query.isPending ? <p>{bi("Loading cutting work…", "কাটিং কাজ লোড হচ্ছে…")}</p> : query.isError ?
        <RequestError error={query.error} retry={query.refetch} /> :
        !items.length ? <p>{bi("No cutting work matches this filter.", "এই ফিল্টারে কোনো কাটিং কাজ নেই।")}</p> :
        <div className="overflow-x-auto"><table className="w-full text-left text-sm" data-testid="cutting-work-list">
          <thead><tr><th>{bi("Roll / delivery", "রোল / চালান")}</th><th>{bi("Approved", "অনুমোদনের সময়")}</th>
            <th>{bi("Usable / skip (yd)", "ব্যবহারযোগ্য / বাদ (গজ)")}</th><th>{bi("Status", "অবস্থা")}</th><th>{bi("Instructions", "নির্দেশনা")}</th></tr></thead>
          <tbody>{items.map(item => {
            const saving = pendingRolls.includes(item.inspection_id);
            return <tr key={item.inspection_id} className="border-t border-slate-300">
              <td className="py-3"><strong className="font-mono">{item.roll_code}</strong><p>{item.challan}</p></td>
              <td>{new Date(item.approved_at).toLocaleString(bi("en-GB", "bn-BD"))}</td>
              <td>{item.usable_yd.toFixed(3)} / {item.skipped_yd.toFixed(3)}</td>
              <td><Pill tone={item.status === "approved" ? "amber" : "teal"}>{item.status === "completed"
                ? bi("Work done", "কাজ শেষ") : item.status === "approved"
                ? bi("Awaiting receipt", "গ্রহণের অপেক্ষায়") : bi("Receipt acknowledged", "গ্রহণ নিশ্চিত")}</Pill>
                {item.completed_at && <p className="text-xs">{format.dateTime(new Date(item.completed_at), {
                  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka",
                })}</p>}
              </td>
              <td><div className="flex flex-wrap gap-2">
                <Link className={ghostBtn} href={`/inspections/${item.inspection_id}/cutting`}>{bi("Open instructions", "নির্দেশনা খুলুন")}</Link>
                {item.status === "acknowledged" && hasPerm(me, "cutting.acknowledge") &&
                  <button type="button" className={primaryBtn} disabled={saving} aria-busy={saving} onClick={() => finish.mutate(item)}>
                    {saving ? bi("Saving…", "সেভ হচ্ছে…") : bi("Mark work done", "কাজ শেষ করুন")}
                  </button>}
              </div></td>
            </tr>;
          })}</tbody>
        </table></div>}
    </Card>
  </div>;
}
