"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Fragment, useState } from "react";
import { SampleBadge } from "@/components/badges";
import { Button, inputClass } from "@/components/form";
import { ClaimPackButton } from "@/components/ClaimPackButton";
import { EditRollForm, RollFieldSuggestions, RollRegistration } from "@/components/RollRegistration";
import { api, hasPerm, type LotVerdict } from "@/lib/api/client";
import { errorDetail, useInspections, useLot, useLotRolls, useLotVerdict, useMe, useSampling } from "@/lib/api/hooks";
import styles from "./lot.module.css";

const DECISION_STYLE: Record<string, string> = {
  ACCEPT: "te-lot-verdict--accept",
  ACCEPT_WITH_CLAIM: "te-lot-verdict--review",
  REJECT: "te-lot-verdict--reject",
};

const VERDICT_STYLE: Record<string, string> = {
  PENDING_SAMPLE: "te-lot-verdict--pending",
  ACCEPT: "te-lot-verdict--accept",
  ACCEPT_WITH_REJECTS: "te-lot-verdict--review",
  HOLD_INSPECT_ALL: "te-lot-verdict--hold",
  REJECT: "te-lot-verdict--reject",
};
const LOT_DECISIONS = ["ACCEPT", "ACCEPT_WITH_REJECTS", "REJECT", "INSPECT_ALL"] as const;
const isAcceptance = (decision: string) => decision === "ACCEPT" || decision === "ACCEPT_WITH_REJECTS";

/** The lot verdict from the rolls inspected so far, and the supervisor's decision on the delivery. */
function LotVerdictCard({ lotId, verdict: v, canDecide, canClaim }: {
  lotId: string; verdict?: LotVerdict; canDecide: boolean; canClaim: boolean;
}) {
  const t = useTranslations("lotVerdict");
  const format = useFormatter();
  const queryClient = useQueryClient();
  const [decision, setDecision] = useState<(typeof LOT_DECISIONS)[number] | "">("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!v) return null;
  const d = v.decision;
  const inspectionRequested = d?.decision === "INSPECT_ALL";
  const canRecord = canDecide && (!d || inspectionRequested);
  const allDecided = v.rolls.length >= v.total_rolls && v.rolls.every((roll) => !!roll.final_verdict);

  async function record() {
    if (busy || !canRecord || !decision || (isAcceptance(decision) && !allDecided)) return;
    setBusy(true);
    setError(null);
    try {
      const { data, error: err, response } = await api.POST("/api/v1/lots/{lot_id}/decision", {
        params: { path: { lot_id: lotId } },
        body: { decision, reason: reason.trim() },
      });
      if (!data) {
        setError(errorDetail(err, response.status));
        if (response.status === 409) await queryClient.invalidateQueries({ queryKey: ["lot-verdict", lotId] });
        return;
      }
      queryClient.setQueryData(["lot-verdict", lotId], data);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["lot", lotId] }),
        queryClient.invalidateQueries({ queryKey: ["lots"] }),
        queryClient.invalidateQueries({ queryKey: ["scorecards"] }),
      ]);
      setDecision("");
      setReason("");
    } catch {
      setError(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  const displayedStatus = d
    ? d.decision === "INSPECT_ALL" ? "HOLD_INSPECT_ALL" : d.decision
    : "PENDING_SAMPLE";
  const displayedLabel = d
    ? t("recordedDecision", { decision: t(`decisions.${d.decision}`) })
    : t("awaitingDecision");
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
      {!d && <p className="text-sm" data-testid="lot-system-recommendation">
        {t("systemRecommendation", { recommendation: t(`status.${v.status}`) })}
      </p>}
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
        <p className="text-sm text-(--te-ink-soft)">{t("finalDecisionHint")}</p>
        {d ? (
          <p className="text-sm" data-testid="lot-decision">
            <span className="font-semibold">{t(`decisions.${d.decision}`)}</span>
            {" — "}
            {d.decided_by ?? ""}
            {d.decided_at && `, ${format.dateTime(new Date(d.decided_at), { dateStyle: "medium", timeStyle: "short" })}`}
            {d.lot_verdict && ` · ${t("decidedOn", { verdict: t(`status.${d.lot_verdict}`) })}`}
            {d.reason && <span className="block text-(--te-ink-soft)">“{d.reason}”</span>}
            {!inspectionRequested && <span className="block text-(--te-ink-soft)">{t("decisionFinal")}</span>}
          </p>
        ) : (
          <p className="text-sm text-(--te-ink-soft)">{v.status === "PENDING_SAMPLE" ? t("waitSample") : t("noDecision")}</p>
        )}
        {canRecord && !allDecided && <p className="text-sm text-(--te-ink-soft)">{t("waitRollDecisions")}</p>}
        {d && isAcceptance(d.decision) && !allDecided && (
          <p className="text-sm text-(--te-ink-soft)">{t("acceptedWithPendingRolls")}</p>
        )}
        {canRecord && v.status !== "PENDING_SAMPLE" && (
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <select
              value={decision}
              onChange={(e) => setDecision(e.target.value as typeof decision)}
              className={inputClass}
              aria-label={t("decisionTitle")}
              data-testid="lot-decision-choice"
            >
              <option value="">—</option>
              {LOT_DECISIONS.filter((x) => !inspectionRequested || x !== "INSPECT_ALL").map((x) => (
                <option key={x} value={x} disabled={isAcceptance(x) && !allDecided}>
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
              maxLength={1000}
            />
            <Button onClick={() => void record()} disabled={busy || !decision || reason.trim().length < 3 || (isAcceptance(decision) && !allDecided)}>
              {t("record")}
            </Button>
          </div>
        )}
        {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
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
  const { data: verdict } = useLotVerdict(id);
  const { data: inspections } = useInspections({ limit: 500 });
  const [editing, setEditing] = useState<string | null>(null);
  // Latest inspection per roll (the list is newest first).
  const latest = new Map<string, NonNullable<typeof inspections>[number]>();
  for (const i of inspections ?? []) if (!latest.has(i.roll_id)) latest.set(i.roll_id, i);
  const finalizedRolls = new Map(verdict?.rolls.map((roll) => [roll.roll_id, roll]));

  const refresh = () =>
    Promise.all(
      [["lot", id], ["lot-rolls", id], ["lot-sampling", id], ["lot-verdict", id], ["lots"], ["registration-suggestions"]].map((queryKey) =>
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
  const canDecide = hasPerm(me, "verdict.decide");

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

      <LotVerdictCard lotId={lot.id} verdict={verdict} canDecide={canDecide} canClaim={hasPerm(me, "claims.write")} />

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
                <th className="px-3 py-2">{t("lots.lengthYd")}</th>
                <th className="px-3 py-2">{t("lots.widthIn")}</th>
                <th className="px-3 py-2">{t("lots.dyeLot")}</th>
                <th className="px-3 py-2">{t("lots.status")}</th>
                <th className="px-3 py-2">{t("lots.label")}</th>
                <th className="px-3 py-2">{t("lots.inspection")}</th>
                <th scope="col" className="px-3 py-2">{t("lots.supervisorDecision")}</th>
                {canWriteRolls && <th scope="col" className="px-3 py-2">{t("lots.actions")}</th>}
              </tr>
            </thead>
            <tbody>
              {rolls.map((r) => (
                <Fragment key={r.id}>
                  <tr className="border-t border-slate-100">
                    <td className="break-all px-3 py-2 font-mono font-semibold">{r.roll_code}</td>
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
                    <td className="px-3 py-2">
                      {(() => {
                        const finalized = finalizedRolls.get(r.id);
                        const decision = finalized ? finalized.final_verdict : r.supervisor_decision;
                        if (decision) return (
                          <span className={`${styles.decision} ${DECISION_STYLE[decision] ?? ""}`}>
                            {t(`verdicts.${decision}`)}
                          </span>
                        );
                        if (!finalized?.inspection_id) return t("common.dash");
                        return (
                          <>
                            <span className={`${styles.decision} te-lot-verdict--review`}>{t("verdict.pendingDecision")}</span>
                            {canDecide && (
                              <Link href={`/inspections/${finalized.inspection_id}#roll-decision`}
                                className="block text-brand-blue hover:underline">
                                {t("verdict.decide")}
                              </Link>
                            )}
                          </>
                        );
                      })()}
                    </td>
                    {canWriteRolls && <td className="px-3 py-2">
                      <Button variant="secondary" onClick={() => setEditing(r.id)}>{t("lots.editRoll")}</Button>
                    </td>}
                  </tr>
                  {canWriteRolls && editing === r.id && <tr className="border-t border-slate-100 bg-slate-50">
                    <td colSpan={9} className="px-3 py-3">
                      <EditRollForm roll={r} onSaved={refresh} onCancel={() => setEditing(null)} />
                    </td>
                  </tr>}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {canWriteRolls && <RollFieldSuggestions />}
      {canWriteRolls && !isAcceptance(verdict?.decision?.decision ?? "") && (
        <RollRegistration lotId={lot.id} declared={lot.declared_rolls} registered={lot.rolls_registered}
          registeredNumbers={rolls?.map(roll => roll.mill_roll_no) ?? []}
          allowVideos={process.env.NEXT_PUBLIC_ROLL_VIDEO_UPLOADS !== "false"} onSaved={refresh} />
      )}
    </div>
  );
}
