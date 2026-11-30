"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ClipboardEvent, type FormEvent } from "react";
import { SampleBadge } from "@/components/badges";
import { Button, inputClass } from "@/components/form";
import { ClaimPackButton } from "@/components/ClaimPackButton";
import { useBi } from "@/components/screenKit";
import { api, hasPerm } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { errorDetail, useInspections, useLot, useLotRolls, useLotVerdict, useMe, useSampling } from "@/lib/api/hooks";

type Row = { mill_roll_no: string; declared_length_yd: string; declared_width_in: string; dye_lot: string };
const blank = (): Row => ({ mill_roll_no: "", declared_length_yd: "", declared_width_in: "", dye_lot: "" });

function AddRollVideo({lotId, onSaved}: {lotId: string; onSaved: () => void}) {
  const bi = useBi();
  const t = useTranslations("lots");
  const [preview, setPreview] = useState<components["schemas"]["RollVideoPreview"] | null>(null);
  const [details, setDetails] = useState(blank);
  const [simulated, setSimulated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedCode, setSavedCode] = useState("");
  const [fileKey, setFileKey] = useState(0);
  const hasCalibration = preview?.declared_length_yd != null && preview?.declared_width_in != null;

  async function upload(file: File) {
    setPreview(null);
    setSavedCode("");
    setError("");
    if (file.name.toLowerCase() === "inspection-playback.mp4") {
      setError(bi("Choose the original camera video (roll_video.mp4).",
        "মূল ক্যামেরার ভিডিও (roll_video.mp4) সিলেক্ট করুন।"));
      return;
    }
    if (file.size > 100 * 1024 * 1024) {
      setError(bi("Choose an MP4 of 100 MB or less.", "১০০ এমবির মধ্যে একটি MP4 বাছুন।"));
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/lots/${lotId}/roll-video`, {
        method: "POST", headers: {"Content-Type": "video/mp4"}, body: file,
      });
      if (!response.ok) throw new Error(errorDetail(await response.json().catch(() => null), response.status));
      const video: components["schemas"]["RollVideoPreview"] = await response.json();
      setDetails({
        mill_roll_no: video.mill_roll_no ?? "",
        declared_length_yd: video.declared_length_yd?.toString() ?? "",
        declared_width_in: video.declared_width_in?.toString() ?? "",
        dye_lot: video.dye_lot ?? "",
      });
      setSimulated(video.simulated);
      setPreview(video);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview || busy) return;
    setBusy(true);
    setError("");
    try {
      const {data, error: err, response} = await api.POST("/api/v1/lots/{lot_id}/roll-video/{upload_id}", {
        params: {path: {lot_id: lotId, upload_id: preview.upload_id}},
        body: {
          mill_roll_no: details.mill_roll_no.trim() || null,
          declared_length_yd: Number(details.declared_length_yd),
          declared_width_in: Number(details.declared_width_in),
          dye_lot: details.dye_lot.trim() || null,
          simulated,
        },
      });
      if (!data) throw new Error(errorDetail(err, response.status));
      setSavedCode(data.roll_code);
      setPreview(null);
      setFileKey(value => value + 1);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
    <h2 className="font-semibold">{bi("Add a roll from video", "ভিডিও থেকে রোল যোগ করুন")}</h2>
    <label className="block max-w-xl space-y-1 text-sm">
      <span>{bi("Roll video (H.264 MP4, up to 100 MB)", "রোলের ভিডিও (H.264 MP4, সর্বোচ্চ ১০০ এমবি)")}</span>
      <input key={fileKey} className={inputClass} type="file" accept="video/mp4,.mp4" disabled={busy}
        onChange={event => {const file = event.target.files?.[0]; if (file) void upload(file);}}/>
    </label>
    <p className="text-xs text-slate-500">{bi("On the shared workspace, Save roll and video makes the recording available to your team.", "শেয়ার করা ওয়ার্কস্পেসে রোল ও ভিডিও সংরক্ষণ করলে টিমের অন্যরাও ভিডিওটি খুলতে পারবেন।")}</p>
    {busy && <p role="status" className="text-sm">{bi("Processing…", "প্রক্রিয়া চলছে…")}</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {savedCode && <p role="status" className="text-sm font-semibold">
      {bi(`Roll saved: ${savedCode}`, `রোল সংরক্ষিত হয়েছে: ${savedCode}`)}
    </p>}
    {preview && <form className="space-y-3" onSubmit={save}>
      <p className="text-sm">{preview.width_px} × {preview.height_px} px · {preview.seconds.toFixed(1)} {bi("seconds", "সেকেন্ড")}</p>
      <p className="text-sm text-slate-500">{hasCalibration ? bi(
        "Using the registered camera calibration and roll dimensions.",
        "মূল ভিডিওর জন্য সংরক্ষিত ক্যামেরার ক্যালিব্রেশন ও রোলের মাপ ব্যবহার করা হবে।",
      ) : bi(
        "Enter the roll's physical length and width manually. Defect positions assume the fabric fills the frame width and moves at a steady speed.",
        "রোলের আসল দৈর্ঘ্য ও প্রস্থ হাতে লিখুন। ত্রুটির অবস্থান ধরার সময় কাপড় পুরো ফ্রেমের প্রস্থ জুড়ে সমান গতিতে চলছে বলে ধরে নেওয়া হয়।",
      )}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {([
          ["mill_roll_no", t("millRollNo")],
          ["declared_length_yd", t("lengthYd")],
          ["declared_width_in", t("widthIn")],
          ["dye_lot", t("dyeLot")],
        ] as const).map(([field, label]) => {
          const dimension = field === "declared_length_yd" || field === "declared_width_in";
          return <label key={field} className="space-y-1 text-sm">
            <span>{label}</span>
            <input className={inputClass} value={details[field]} disabled={busy} readOnly={dimension && hasCalibration}
              type={dimension ? "number" : "text"} required={dimension} step={dimension ? "any" : undefined}
              min={dimension ? 0.0001 : undefined} max={field === "declared_length_yd" ? 2000 : dimension ? 200 : undefined}
              maxLength={dimension ? undefined : 64}
              placeholder={field === "mill_roll_no" ? bi("Generated on save", "সেভ করলে তৈরি হবে") : undefined}
              onChange={event => setDetails({...details, [field]: event.target.value})}/>
          </label>;
        })}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={simulated} disabled={busy || hasCalibration} onChange={event => setSimulated(event.target.checked)}/>
        {bi("This is simulated footage", "এটি সিমুলেটেড ভিডিও")}
      </label>
      <Button type="submit" disabled={busy}>{bi("Save roll and video", "রোল ও ভিডিও সংরক্ষণ করুন")}</Button>
    </form>}
  </section>;
}

function AddRolls({ lotId, onSaved }: { lotId: string; onSaved: () => void }) {
  const t = useTranslations("lots");
  const [rows, setRows] = useState<Row[]>([blank(), blank(), blank()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const update = (i: number, k: keyof Row, v: string) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));

  // Paste from Excel/Sheets: tab-separated columns, one roll per line.
  function onPaste(e: ClipboardEvent<HTMLInputElement>, start: number) {
    const text = e.clipboardData.getData("text");
    if (!text.includes("\t") && !text.includes("\n")) return;
    e.preventDefault();
    const parsed = text
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split("\t"))
      .map(([no = "", yd = "", w = "", dl = ""]) => ({
        mill_roll_no: no.trim(),
        declared_length_yd: yd.trim(),
        declared_width_in: w.trim(),
        dye_lot: dl.trim(),
      }));
    setRows((rs) => [...rs.slice(0, start), ...parsed, ...rs.slice(start + parsed.length)]);
  }

  async function save() {
    const filled = rows.filter((r) => r.mill_roll_no.trim());
    if (!filled.length) return;
    setBusy(true);
    setError(null);
    const { data, error: err } = await api.POST("/api/v1/lots/{lot_id}/rolls", {
      params: { path: { lot_id: lotId } },
      body: {
        rolls: filled.map((r) => ({
          mill_roll_no: r.mill_roll_no.trim(),
          declared_length_yd: Number(r.declared_length_yd),
          declared_width_in: Number(r.declared_width_in),
          dye_lot: r.dye_lot.trim() || null,
        })),
      },
    });
    setBusy(false);
    if (!data) {
      setError(t("errorGeneric", { detail: errorDetail(err) }));
      return;
    }
    setRows([blank(), blank(), blank()]);
    onSaved();
  }

  return (
    <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="font-semibold">{t("addRolls")}</h2>
      <p className="text-xs text-slate-500">{t("pasteHint")}</p>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="text-left text-slate-600">
            <tr>
              <th className="pr-2">{t("millRollNo")}</th>
              <th className="pr-2">{t("lengthYd")}</th>
              <th className="pr-2">{t("widthIn")}</th>
              <th className="pr-2">{t("dyeLot")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="pr-2">
                  <input
                    value={r.mill_roll_no}
                    onChange={(e) => update(i, "mill_roll_no", e.target.value)}
                    onPaste={(e) => onPaste(e, i)}
                    className={inputClass}
                  />
                </td>
                <td className="pr-2">
                  <input
                    type="number"
                    min={0.01}
                    step="0.01"
                    required={!!r.mill_roll_no}
                    value={r.declared_length_yd}
                    onChange={(e) => update(i, "declared_length_yd", e.target.value)}
                    className={inputClass}
                  />
                </td>
                <td className="pr-2">
                  <input
                    type="number"
                    min={0.01}
                    step="0.01"
                    required={!!r.mill_roll_no}
                    value={r.declared_width_in}
                    onChange={(e) => update(i, "declared_width_in", e.target.value)}
                    className={inputClass}
                  />
                </td>
                <td className="pr-2">
                  <input
                    value={r.dye_lot}
                    onChange={(e) => update(i, "dye_lot", e.target.value)}
                    className={inputClass}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                    className="text-xs text-slate-500 hover:text-red-700"
                  >
                    {t("removeRow")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="flex gap-3">
        <Button variant="secondary" onClick={() => setRows((rs) => [...rs, blank()])}>
          {t("addRow")}
        </Button>
        <Button onClick={save} disabled={busy}>
          {busy ? t("saving") : t("saveRolls")}
        </Button>
      </div>
    </section>
  );
}

const VERDICT_STYLE: Record<string, string> = {
  PENDING_SAMPLE: "te-lot-verdict--pending",
  ACCEPT: "te-lot-verdict--accept",
  ACCEPT_WITH_REJECTS: "te-lot-verdict--review",
  HOLD_INSPECT_ALL: "te-lot-verdict--hold",
  REJECT: "te-lot-verdict--reject",
};
const LOT_DECISIONS = ["ACCEPT", "ACCEPT_WITH_REJECTS", "REJECT", "INSPECT_ALL"] as const;

/** The lot verdict from the rolls inspected so far, and the supervisor's decision on the delivery. */
function LotVerdictCard({ lotId, canDecide, canClaim }: { lotId: string; canDecide: boolean; canClaim: boolean }) {
  const t = useTranslations("lotVerdict");
  const bi = useBi();
  const format = useFormatter();
  const queryClient = useQueryClient();
  const { data: v } = useLotVerdict(lotId);
  const [decision, setDecision] = useState<(typeof LOT_DECISIONS)[number] | "">("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!v) return null;

  async function record() {
    if (!decision) return;
    setBusy(true);
    setError(null);
    const { data, error: err, response } = await api.POST("/api/v1/lots/{lot_id}/decision", {
      params: { path: { lot_id: lotId } },
      body: { decision, reason: reason.trim() },
    });
    setBusy(false);
    if (!data) {
      setError(errorDetail(err, response.status));
      return;
    }
    queryClient.setQueryData(["lot-verdict", lotId], data);
    await queryClient.invalidateQueries({queryKey: ["scorecards"]});
    setDecision("");
    setReason("");
  }

  const d = v.decision;
  const displayedStatus = d
    ? d.decision === "INSPECT_ALL" ? "HOLD_INSPECT_ALL" : d.decision
    : v.status;
  const displayedLabel = d ? t(`decisions.${d.decision}`) : t(`status.${v.status}`);
  return (
    <section className={`te-lot-verdict space-y-4 rounded-lg border p-4 sm:p-5 ${VERDICT_STYLE[displayedStatus] ?? ""}`} data-testid="lot-verdict">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">{t("title")}</h2>
        <span className="te-lot-verdict-status rounded-full px-3 py-1 text-sm font-semibold" data-testid="lot-verdict-status">
          {displayedLabel}
        </span>
      </div>
      <p className="text-sm">
        {t("summary", {
          inspected: v.inspected,
          total: v.total_rolls,
          required: v.required_sample,
          failed: v.failed,
          pct: v.fail_pct,
        })}
      </p>
      <p className="text-sm text-(--te-ink-soft)">
        {t("rules", { hold: v.rules.hold_if_fail_pct_over, reject: v.rules.reject_if_fail_pct_over })}
      </p>
      {canClaim && (
        <div className="flex flex-wrap items-center gap-2">
          <ClaimPackButton lotId={lotId} disabled={!v.claim_eligible} testId="lot-claim-pack"/>
          <span className="text-xs opacity-80">{t("claimPackHint")}</span>
        </div>
      )}
      <div id="lot-decision" className="te-lot-decision scroll-mt-6 space-y-2 rounded-md border p-4">
        <h3 className="text-sm font-semibold">{t("decisionTitle")}</h3>
        <p className="text-sm text-(--te-ink-soft)">{bi(
          "This decision applies to the whole delivery. Accepting individual rolls does not record it. A QC supervisor or admin records it below.",
          "এটি পুরো চালানের সিদ্ধান্ত। আলাদা রোল গ্রহণ করলে এই সিদ্ধান্ত দেওয়া হয় না। QC সুপারভাইজার বা অ্যাডমিন নিচে সিদ্ধান্ত রেকর্ড করেন।")}</p>
        {d ? (
          <p className="text-sm" data-testid="lot-decision">
            <span className="font-semibold">{t(`decisions.${d.decision}`)}</span>
            {" — "}
            {d.decided_by ?? ""}
            {d.decided_at && `, ${format.dateTime(new Date(d.decided_at), { dateStyle: "medium", timeStyle: "short" })}`}
            {d.lot_verdict && ` · ${t("decidedOn", { verdict: t(`status.${d.lot_verdict}`) })}`}
            {d.reason && <span className="block text-(--te-ink-soft)">“{d.reason}”</span>}
            <span className="block text-(--te-ink-soft)">{t("decisionFinal")}</span>
          </p>
        ) : (
          <p className="text-sm text-(--te-ink-soft)">{v.status === "PENDING_SAMPLE" ? t("waitSample") : t("noDecision")}</p>
        )}
        {canDecide && !d && v.status !== "PENDING_SAMPLE" && (
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <select
              value={decision}
              onChange={(e) => setDecision(e.target.value as typeof decision)}
              className={inputClass}
              aria-label={t("decisionTitle")}
              data-testid="lot-decision-choice"
            >
              <option value="">—</option>
              {LOT_DECISIONS.map((x) => (
                <option key={x} value={x}>
                  {t(`decisions.${x}`)}
                </option>
              ))}
            </select>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("reasonHint")}
              aria-label={t("reason")}
              className={`${inputClass} min-w-64 flex-1`}
              data-testid="lot-decision-reason"
            />
            <Button onClick={() => void record()} disabled={busy || !decision || reason.trim().length < 3}>
              {t("record")}
            </Button>
          </div>
        )}
        {error && <p className="mt-1 text-sm text-red-700">{error}</p>}
      </div>
    </section>
  );
}

export default function LotDetailPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations();
  const format = useFormatter();
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const { data: lot, isLoading } = useLot(id);
  const { data: rolls } = useLotRolls(id);
  const { data: sampling } = useSampling(id);
  const { data: inspections } = useInspections({ limit: 500 });
  // Latest inspection per roll (the list is newest first).
  const latest = new Map<string, NonNullable<typeof inspections>[number]>();
  for (const i of inspections ?? []) if (!latest.has(i.roll_id)) latest.set(i.roll_id, i);

  const refresh = () =>
    Promise.all(
      [["lot", id], ["lot-rolls", id], ["lot-sampling", id], ["lot-verdict", id], ["lots"]].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );

  function openPdf(url: string) {
    window.open(url, "_blank", "noopener");
    setTimeout(refresh, 1500); // label_printed_at is set when the PDF is generated
  }

  if (isLoading) return <p className="text-slate-500">{t("common.loading")}</p>;
  if (!lot) return <p className="text-red-700">{t("common.error")}</p>;

  const canWriteRolls = hasPerm(me, "rolls.write");
  const canPrint = hasPerm(me, "labels.print");

  return (
    <div className="space-y-5">
      <Link href="/lots" className="text-sm text-brand-blue hover:underline">
        {t("lots.back")}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-brand-navy">
            {lot.challan_no} {lot.is_sample_data && <SampleBadge />}
          </h1>
          <p className="text-slate-600">
            {lot.supplier.name} → {lot.buyer.name} · {lot.fabric_type}
            {lot.colour ? ` · ${lot.colour}` : ""}
          </p>
          <p className="text-sm text-slate-500">
            {format.dateTime(new Date(lot.received_at), { dateStyle: "long" })} ·{" "}
            {t("lots.registeredOf", { count: lot.rolls_registered, declared: lot.declared_rolls })}
            {lot.rule_profile &&
              ` · ${t("lots.thresholdShort", { name: lot.rule_profile.name, threshold: lot.rule_profile.threshold_per_100 })}`}
          </p>
        </div>
        {canPrint && (rolls?.length ?? 0) > 0 && (
          <Button onClick={() => openPdf(`/api/v1/lots/${lot.id}/labels.pdf`)}>{t("lots.printAll")}</Button>
        )}
      </div>

      <LotVerdictCard lotId={lot.id} canDecide={hasPerm(me, "verdict.decide")} canClaim={hasPerm(me, "claims.write")} />

      {sampling && (
        <section className="rounded-lg border border-teal-200 bg-teal-50 p-4" data-testid="sampling">
          <h2 className="font-semibold text-teal-900">{t("lots.sampling")}</h2>
          <p className="text-teal-900">
            {t("lots.samplingText", {
              count: sampling.suggested_count,
              total: sampling.total_rolls,
              pct: sampling.sampling_pct,
            })}
          </p>
          <p className="text-xs text-teal-800">{t("lots.millHistory", { count: sampling.mill_recent_rolls })}</p>
        </section>
      )}

      <section className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        {!rolls?.length ? (
          <p className="p-4 text-slate-500">{t("lots.noRolls")}</p>
        ) : (
          <table className="min-w-full text-sm" data-testid="rolls-table">
            <thead className="bg-slate-100 text-left text-slate-700">
              <tr>
                <th className="px-3 py-2">{t("lots.rollCode")}</th>
                <th className="px-3 py-2">{t("lots.millRollNo")}</th>
                <th className="px-3 py-2">{t("lots.lengthYd")}</th>
                <th className="px-3 py-2">{t("lots.widthIn")}</th>
                <th className="px-3 py-2">{t("lots.dyeLot")}</th>
                <th className="px-3 py-2">{t("lots.status")}</th>
                <th className="px-3 py-2">{t("lots.label")}</th>
                <th className="px-3 py-2">{t("lots.inspection")}</th>
              </tr>
            </thead>
            <tbody>
              {rolls.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 font-mono font-semibold">{r.roll_code}</td>
                  <td className="px-3 py-2">{r.mill_roll_no}</td>
                  <td className="px-3 py-2 font-mono">{r.declared_length_yd}</td>
                  <td className="px-3 py-2 font-mono">{r.declared_width_in}</td>
                  <td className="px-3 py-2">{r.dye_lot ?? t("common.dash")}</td>
                  <td className="px-3 py-2">{t(`status.${r.status}`)}</td>
                  <td className="px-3 py-2">
                    {canPrint ? (
                      <button
                        type="button"
                        onClick={() => openPdf(`/api/v1/rolls/${r.id}/label.pdf`)}
                        className="text-brand-blue hover:underline"
                      >
                        {t("lots.labelPrint")}
                      </button>
                    ) : null}
                    {r.label_printed_at && <span className="ml-2 text-xs text-teal-700">✓ {t("lots.labelPrinted")}</span>}
                  </td>
                  <td className="px-3 py-2">
                    {(() => {
                      const i = latest.get(r.id);
                      if (!i) return t("common.dash");
                      const open = ["created", "running", "paused", "interrupted"].includes(i.status);
                      return (
                        <Link
                          href={open ? `/inspect/${i.id}` : `/inspections/${i.id}`}
                          className="text-brand-blue hover:underline"
                        >
                          {i.system_verdict ? t(`verdicts.${i.system_verdict}`) : t(`istatus.${i.status}`)}
                          {i.points_per_100 !== null && i.points_per_100 !== undefined && ` · ${i.points_per_100.toFixed(2)}`}
                        </Link>
                      );
                    })()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {canWriteRolls && (process.env.NEXT_PUBLIC_ROLL_VIDEO_UPLOADS === "false"
        ? <AddRolls lotId={lot.id} onSaved={refresh} />
        : <AddRollVideo lotId={lot.id} onSaved={refresh} />)}
    </div>
  );
}
