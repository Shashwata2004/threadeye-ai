"use client";

import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { Button, Field, inputClass } from "@/components/form";
import { ApiError, api, hasPerm, idempotencyKey, type InspectionListItem } from "@/lib/api/client";
import { errorDetail, useInspections, useLotRolls, useLots, useMachines, useMe } from "@/lib/api/hooks";
import { useBi } from "@/components/screenKit";
import styles from "./inspect.module.css";

const verdictTones = { ACCEPT: "positive", ACCEPT_WITH_CLAIM: "caution", REJECT: "negative" } as const;
const cuttingTones = { draft: "caution", approved: "positive", acknowledged: "positive",
  not_ready: "neutral", not_issued: "neutral" } as const;
const receiptTones = { ...cuttingTones, draft: "neutral", approved: "caution" } as const;

function InspectionList({ items, title, canRun, abortingId, disabled, onAbort, recent = false }: {
  items: InspectionListItem[]; title: string; canRun: boolean; abortingId: string | null;
  disabled: boolean; onAbort: (item: InspectionListItem) => Promise<void>; recent?: boolean;
}) {
  const t = useTranslations();
  const bi = useBi();
  return (
    <section aria-label={title} className={recent ? "overflow-hidden rounded-xl border border-(--te-line) bg-(--te-linen-card)" : "rounded-lg border border-slate-200 bg-white"}>
      <h2 className={recent ? "border-b border-(--te-line) bg-(--te-head) px-5 py-3 font-semibold text-(--te-ink)" : "border-b border-slate-100 px-4 py-2 font-semibold"}>{title}</h2>
      {!items.length ? (
        <p className="p-4 text-sm text-slate-500">{t("inspect.none")}</p>
      ) : (
        <ul className={recent ? "divide-y divide-(--te-line)" : "divide-y divide-slate-100"}>
          {items.map((i) => {
            const live = ["created", "running", "paused", "interrupted"].includes(i.status);
            return (
              <li key={i.id} className={`flex flex-wrap justify-between text-sm ${recent ? "items-start gap-x-4 gap-y-3 px-5 py-4 odd:bg-(--te-header) hover:bg-(--te-head)" : "items-center gap-2 px-4 py-2"}`}>
                <div className={recent ? "min-w-0 flex-1 space-y-2" : "min-w-0 space-y-1"}>
                <div className={recent ? styles.identity : undefined}>
                  <span className="font-mono font-semibold">{i.roll_code}</span> · {t(`istatus.${i.status}`)}
                  {i.system_verdict && ` · ${bi("System: ", "সিস্টেম: ")}${t(`verdicts.${i.system_verdict}`)}`}
                  {i.inspector && <span className="text-slate-500"> · {i.inspector}</span>}
                  {live && i.model_outdated && <span className="text-amber-700"> · {t("inspect.oldModel")}</span>}
                </div>
                {i.status === "completed" && <div className={`flex flex-wrap gap-2 text-xs ${recent ? "pt-1" : ""}`} data-testid={`inspection-progress-${i.id}`}>
                  <span className={recent ? styles.capsule : "rounded border border-slate-400/40 px-2 py-1"}
                    data-tone={recent ? (i.final_verdict ? verdictTones[i.final_verdict] : "caution") : undefined}>
                    {bi("QC decision: ", "QC সিদ্ধান্ত: ")}{i.final_verdict ? t(`verdicts.${i.final_verdict}`) : bi("Pending", "অপেক্ষমাণ")}
                  </span>
                  <span className={recent ? styles.capsule : "rounded border border-slate-400/40 px-2 py-1"}
                    data-tone={recent ? cuttingTones[i.cutting_status] : undefined}>
                    {bi("Cutting instructions: ", "কাটিং নির্দেশনা: ")}{i.cutting_status === "approved" || i.cutting_status === "acknowledged" ?
                      bi("Approved", "অনুমোদিত") : i.cutting_status === "not_ready" ? bi("Inspection not finalized", "পরিদর্শন চূড়ান্ত হয়নি") :
                      i.cutting_status === "draft" ? bi("Draft, awaiting approval", "খসড়া, অনুমোদন হয়নি") :
                      bi("Not issued", "দেওয়া হয়নি")}
                  </span>
                  <span className={recent ? styles.capsule : "rounded border border-slate-400/40 px-2 py-1"}
                    data-tone={recent ? receiptTones[i.cutting_status] : undefined}>
                    {bi("Cutting master receipt: ", "কাটিং মাস্টারের গ্রহণ: ")}{i.cutting_status === "acknowledged" ?
                      bi("Acknowledged", "নিশ্চিত করেছেন") : i.cutting_status === "approved" ? bi("Awaiting receipt", "অপেক্ষমাণ") :
                      bi("Instructions not yet approved", "নির্দেশনা এখনও অনুমোদিত নয়")}
                  </span>
                </div>}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    href={live ? `/inspect/${i.id}` : `/inspections/${i.id}`}
                    aria-disabled={abortingId === i.id || undefined}
                    onClick={(event) => { if (abortingId === i.id) event.preventDefault(); }}
                    className={`font-semibold text-brand-blue hover:underline ${abortingId === i.id ? "opacity-50" : ""}`}
                  >
                    {live ? t(i.model_outdated ? "inspect.restartNewModel" : "inspect.continue") : t("inspect.view")}
                  </Link>
                  {live && canRun && <button type="button" disabled={disabled}
                    onClick={() => void onAbort(i)}
                    className="rounded border border-red-500/40 px-2 py-1 font-semibold text-red-700 hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-50">
                    {t(abortingId === i.id ? "inspect.aborting" : "live.abort")}
                  </button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function InspectPage() {
  const t = useTranslations();
  const router = useRouter();
  const queryClient = useQueryClient();
  const rollCodeInput = useRef<HTMLInputElement>(null);
  const { data: me } = useMe();
  const canRun = hasPerm(me, "inspections.run");
  const { data: machines } = useMachines();
  const { data: open } = useInspections({ open_only: true });
  const { data: recent } = useInspections({ limit: 10 });

  const [rollCode, setRollCode] = useState("");
  const [lotId, setLotId] = useState("");
  const { data: lots, error: lotsError } = useLots(canRun);
  const { data: lotRolls, error: rollsError } = useLotRolls(lotId);
  const [machineChoice, setMachineId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [abortingId, setAbortingId] = useState<string | null>(null);
  const [abortError, setAbortError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function abortInspection(item: InspectionListItem) {
    if (!canRun || busy || abortingId || !window.confirm(t("inspect.abortConfirm", {roll: item.roll_code}))) return;
    setAbortingId(item.id);
    setAbortError(null);
    setNotice(null);
    try {
      const {error: err, response} = await api.POST("/api/v1/inspections/{inspection_id}/abort", {
        params: {path: {inspection_id: item.id}}, headers: {"Idempotency-Key": idempotencyKey()},
      });
      if (!response.ok) {
        setAbortError(t("inspect.abortError", {detail: errorDetail(err, response.status)}));
        return;
      }
      setError(null);
      setLotId("");
      setRollCode(item.roll_code);
      setNotice(t("inspect.abortedNotice", {roll: item.roll_code}));
      await Promise.all([
        queryClient.invalidateQueries({queryKey: ["inspections"]}),
        queryClient.invalidateQueries({queryKey: ["inspection", item.id]}),
        queryClient.invalidateQueries({queryKey: ["lot-rolls"]}),
        queryClient.invalidateQueries({queryKey: ["dashboard"]}),
      ]);
      rollCodeInput.current?.focus();
      rollCodeInput.current?.select();
    } catch {
      setAbortError(t("inspect.abortNetworkError"));
    } finally {
      setAbortingId(null);
    }
  }

  const machineId = machineChoice || machines?.[0]?.id || "";
  const chosenRollCode = lotId ? lotRolls?.find((roll) => roll.roll_code === rollCode)?.roll_code : rollCode.trim();
  const selectionError = lotsError ?? rollsError;

  async function load(e: FormEvent) {
    e.preventDefault();
    if (!canRun || busy || abortingId || !chosenRollCode || !machineId) return;
    setBusy(true);
    setError(null);
    const { data, error: err, response } = await api.POST("/api/v1/inspections", {
      body: {
        roll_code: chosenRollCode.toUpperCase(),
        machine_id: machineId,
        require_trained_detector: true,
      },
    });
    setBusy(false);
    if (data) {
      router.push(`/inspect/${data.id}`);
      return;
    }
    const detail = (err as { detail?: { inspection_id?: string; code?: string } } | undefined)?.detail;
    if (response.status === 409 && detail && typeof detail === "object" && detail.inspection_id) {
      router.push(`/inspect/${detail.inspection_id}`);
      return;
    }
    if (detail?.code === "roll_video_unassigned") {
      setError(t("inspect.videoUnassigned"));
    } else if (detail?.code === "trained_detector_required") {
      setError(t("inspect.trainedDetectorRequired"));
    } else if (detail?.code === "simulated_inspection_open") {
      setError(t("inspect.simulatedInspectionOpen"));
    } else if (detail?.code === "roll_video_unavailable") {
      setError(t("inspect.videoUnavailable"));
    } else {
      setError(t("inspect.error", { detail: errorDetail(err, response.status) }));
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-brand-navy">{t("inspect.title")}</h1>
        <p className="text-slate-600">{t("inspect.subtitle")}</p>
      </div>

      {canRun ? (
        <form onSubmit={load} className="grid max-w-3xl gap-4 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-2">
          <Field label={t("inspect.challan")}>
            <select
              value={lotId}
              disabled={busy || !!abortingId || !lots?.length}
              onChange={(e) => {
                setLotId(e.target.value);
                setRollCode("");
                setError(null);
              }}
              className={inputClass}
              data-testid="inspection-challan"
            >
              <option value="">{t(lotsError ? "inspect.challansUnavailable" : !lots ? "inspect.loadingRoll" :
                lots.length ? "inspect.chooseChallan" : "inspect.noChallans")}</option>
              {lots?.map((lot) => (
                <option key={lot.id} value={lot.id}>{lot.challan_no} · {lot.supplier.name}</option>
              ))}
            </select>
          </Field>
          {lotId && (
            <Field label={t("inspect.rollCode")}>
              <select
                value={rollCode}
                disabled={busy || !!abortingId || !lotRolls?.length}
                onChange={(e) => {
                  setRollCode(e.target.value);
                  setError(null);
                }}
                className={inputClass}
                data-testid="inspection-roll"
              >
                <option value="">{t(rollsError ? "inspect.rollsUnavailable" : !lotRolls ? "inspect.loadingRoll" :
                  lotRolls.length ? "inspect.chooseRoll" : "inspect.noChallanRolls")}</option>
                {lotRolls?.map((roll) => (
                  <option key={roll.id} value={roll.roll_code}>
                    {roll.roll_code}{roll.supervisor_decision ? ` · ${t(`verdicts.${roll.supervisor_decision}`)}` : ""}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {selectionError instanceof ApiError && [401, 403].includes(selectionError.status) && (
            <p role="alert" className="text-sm text-red-700 sm:col-span-2">{t("inspect.selectionDenied")}</p>
          )}
          <Field label={t("inspect.manualRollCode")} wide>
            <input
              ref={rollCodeInput}
              readOnly={busy || !!abortingId}
              value={lotId ? "" : rollCode}
              onChange={(e) => {
                setLotId("");
                setRollCode(e.target.value);
                setError(null);
              }}
              placeholder="TE-000001"
              className={`${inputClass} font-mono text-lg uppercase`}
              data-testid="roll-code"
            />
          </Field>
          <Field label={t("inspect.machine")}>
            <select required value={machineId} onChange={(e) => setMachineId(e.target.value)} className={inputClass}>
              {machines?.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.code} · {m.name}
                </option>
              ))}
            </select>
          </Field>
          {error && (
            <p role="alert" className="text-sm text-red-700 sm:col-span-2">
              {error}
            </p>
          )}
          <div className="sm:col-span-2">
            <Button type="submit" disabled={busy || !!abortingId || !chosenRollCode || !machineId} data-testid="load-roll">
              {busy ? t("inspect.loadingRoll") : t("inspect.load")}
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-sm text-slate-600">{t("inspect.readOnly")}</p>
      )}

      {abortError && <p role="alert" className="rounded border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-700">{abortError}</p>}
      {notice && <p role="status" className="rounded border border-teal-500/40 bg-teal-500/10 p-3 text-sm text-teal-700">{notice}</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        <InspectionList items={open ?? []} title={t("inspect.open")} canRun={canRun}
          abortingId={abortingId} disabled={busy || !!abortingId} onAbort={abortInspection}/>
        <InspectionList items={recent ?? []} title={t("inspect.recent")} canRun={canRun} recent
          abortingId={abortingId} disabled={busy || !!abortingId} onAbort={abortInspection}/>
      </div>
    </div>
  );
}
