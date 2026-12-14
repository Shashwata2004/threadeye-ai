"use client";

import { RequestError } from "@/components/RequestError";

import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Button, Field, inputClass } from "@/components/form";
import { ApiError, api, hasPerm, idempotencyKey, type InspectionListItem } from "@/lib/api/client";
import { errorDetail, useInspections, useLotRolls, useLots, useMachines, useMe } from "@/lib/api/hooks";
import { useBi } from "@/components/screenKit";
import styles from "./inspect.module.css";

const decisionColors = {
  ACCEPT: "te-lot-verdict--accept",
  ACCEPT_WITH_REJECTS: "te-lot-verdict--review",
  REJECT: "te-lot-verdict--reject",
  INSPECT_ALL: "te-lot-verdict--hold",
};

const subscribeSelectSupport = () => () => {};
const supportsRichSelect = () => CSS.supports("appearance", "base-select") && CSS.supports("selector(::picker(select))");
const renderNativeSelect = () => false;

function escapeSelectText(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

const verdictTones = { ACCEPT: "positive", ACCEPT_WITH_CLAIM: "caution", REJECT: "negative" } as const;
const cuttingTones = { draft: "caution", approved: "positive", acknowledged: "positive", completed: "positive",
  not_ready: "neutral", not_issued: "neutral" } as const;
const receiptTones = { ...cuttingTones, draft: "neutral", approved: "caution" } as const;

function InspectionList({ items, title, canRun, abortingId, disabled, onAbort, pending, error, retry }: {
  items: InspectionListItem[]; title: string; canRun: boolean; abortingId: string | null;
  disabled: boolean; onAbort: (item: InspectionListItem) => Promise<void>; pending: boolean; error: Error | null; retry: () => unknown;
}) {
  const t = useTranslations();
  const bi = useBi();
  return (
    <section aria-label={title} className={styles.panel}>
      <h2>{title}</h2>
      {error ? (
        <RequestError error={error} retry={retry} />
      ) : pending ? (
        <p role="status" className={styles.message}>{t("inspect.listLoading")}</p>
      ) : !items.length ? (
        <p className={styles.message}>{t("inspect.none")}</p>
      ) : (
        <ul className={styles.rows}>
          {items.map((i) => {
            const live = ["created", "running", "paused", "interrupted"].includes(i.status);
            const cuttingDone = i.cutting_status === "completed";
            const receiptAcknowledged = cuttingDone || i.cutting_status === "acknowledged";
            return (
              <li key={i.id} className={styles.row}>
                <div className={styles.details}>
                  <div className={styles.identity}>
                    <span className="font-mono font-semibold">{i.roll_code}</span> · {t(`istatus.${i.status}`)}
                    {i.system_verdict && ` · ${bi("System: ", "সিস্টেম: ")}${t(`verdicts.${i.system_verdict}`)}`}
                    {i.inspector && <span className="text-slate-500"> · {i.inspector}</span>}
                    {live && i.model_outdated && <span className="text-amber-700"> · {t("inspect.oldModel")}</span>}
                  </div>
                  {i.status === "completed" && <div className="flex flex-wrap gap-2 pt-1 text-xs" data-testid={`inspection-progress-${i.id}`}>
                    <span className={styles.capsule}
                      data-tone={i.final_verdict ? verdictTones[i.final_verdict] : "caution"}>
                      {bi("QC decision: ", "QC সিদ্ধান্ত: ")}{i.final_verdict ? t(`verdicts.${i.final_verdict}`) : bi("Pending", "অপেক্ষমাণ")}
                    </span>
                    <span className={styles.capsule}
                      data-tone={cuttingTones[i.cutting_status]}>
                      {bi("Cutting instructions: ", "কাটিং নির্দেশনা: ")}{i.cutting_status === "approved" || receiptAcknowledged ?
                        bi("Approved", "অনুমোদিত") : i.cutting_status === "not_ready" ? bi("Inspection not finalized", "পরিদর্শন চূড়ান্ত হয়নি") :
                        i.cutting_status === "draft" ? bi("Draft, awaiting approval", "খসড়া, অনুমোদন হয়নি") :
                        bi("Not issued", "দেওয়া হয়নি")}
                    </span>
                    <span className={styles.capsule}
                      data-tone={receiptTones[i.cutting_status]}>
                      {bi("Cutting master receipt: ", "কাটিং মাস্টারের গ্রহণ: ")}{receiptAcknowledged ?
                        bi("Acknowledged", "নিশ্চিত করেছেন") : i.cutting_status === "approved" ? bi("Awaiting receipt", "অপেক্ষমাণ") :
                        bi("Instructions not yet approved", "নির্দেশনা এখনও অনুমোদিত নয়")}
                    </span>
                    {cuttingDone && <span className={styles.capsule} data-tone="completed">
                      {bi("Cutting work done", "কাটিং কাজ শেষ")}
                    </span>}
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
  const bi = useBi();
  const [term, setTerm] = useState("");
  const t = useTranslations();
  const router = useRouter();
  const queryClient = useQueryClient();
  const rollCodeInput = useRef<HTMLInputElement>(null);
  const { data: me } = useMe();
  const richSelect = useSyncExternalStore(subscribeSelectSupport, supportsRichSelect, renderNativeSelect);
  const canRun = hasPerm(me, "inspections.run");
  const { data: machines, error: machineError, refetch: retryMachines } = useMachines(canRun);
  const open = useInspections({ open_only: true });
  const recent = useInspections({ limit: 10 });

  const [rollCode, setRollCode] = useState("");
  const [lotId, setLotId] = useState("");
  const { data: lots, error: lotsError, refetch: refreshLots } = useLots(canRun, term.trim());
  const { data: lotRolls, error: rollsError, refetch: retryRolls } = useLotRolls(lotId);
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
  const emptyChallan = t(lotsError ? "inspect.challansUnavailable" : !lots ? "inspect.loadingRoll" :
    lots.length ? "inspect.chooseChallan" : "inspect.noChallans");
  const challanOptions = lots?.map(lot => ({
    id: lot.id,
    label: `${lot.challan_no} · ${lot.supplier.name} · `,
    decision: lot.decision ? t(`lotVerdict.decisions.${lot.decision}`) : t("inspect.challanDecisionPending"),
    decisionClass: lot.decision ? decisionColors[lot.decision] : "",
  })) ?? [];
  // React's nesting validation still treats select options as text-only. Render the
  // browser's richer option markup after hydration, with every data value escaped.
  const challanMarkup = richSelect ? {
    __html: '<button type="button"><selectedcontent></selectedcontent></button>' +
      `<option value="">${escapeSelectText(emptyChallan)}</option>` +
      challanOptions.map(({id, label, decision, decisionClass}) =>
        `<option value="${escapeSelectText(id)}">${escapeSelectText(label)}` +
        `<span class="${styles.decision} ${decisionClass}">${escapeSelectText(decision)}</span></option>`,
      ).join(""),
  } : undefined;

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
    <div className={styles.page}>
      <div className={styles.heading}>
        <h1>{t("inspect.title")}</h1>
        <p className="text-slate-600">{t("inspect.subtitle")}</p>
      </div>

      {canRun ? (
        <form onSubmit={load} className={styles.form}>
          {machineError && <RequestError error={machineError} retry={retryMachines} />}
          {(term || (lots?.length ?? 0) >= 200) && <Field label={bi("Search all challans", "সব চালানে খুঁজুন")}>
            <input type="search" className={inputClass} maxLength={128} value={term} disabled={busy || !!abortingId}
              onChange={e => { setTerm(e.target.value); setLotId(""); setRollCode(""); }} />
          </Field>}
          <Field label={t("inspect.challan")}>
            <select
              value={lotId}
              disabled={busy || !!abortingId || !lots?.length}
              onFocus={() => void refreshLots()}
              onChange={(e) => {
                setLotId(e.target.value);
                setRollCode("");
                setError(null);
              }}
              className={`${inputClass}${richSelect ? ` ${styles.challan}` : ""}`}
              data-testid="inspection-challan"
              dangerouslySetInnerHTML={challanMarkup}
            >
              {richSelect ? undefined : <>
                <option value="">{emptyChallan}</option>
                {challanOptions.map(({id, label, decision}) => (
                  <option key={id} value={id}>{label + decision}</option>
                ))}
              </>}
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
          {selectionError && !(selectionError instanceof ApiError && selectionError.status === 403) &&
            <RequestError error={selectionError} retry={lotsError ? refreshLots : retryRolls} />}
          {selectionError instanceof ApiError && selectionError.status === 403 && (
            <p role="alert" className="col-span-full text-sm text-red-700">{t("inspect.selectionDenied")}</p>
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
            <p role="alert" className="col-span-full text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="col-span-full">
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

      <div className={styles.lists}>
        <InspectionList items={open.data ?? []} pending={open.isPending} error={open.error} retry={open.refetch} title={t("inspect.open")} canRun={canRun}
          abortingId={abortingId} disabled={busy || !!abortingId} onAbort={abortInspection}/>
        <InspectionList items={recent.data ?? []} pending={recent.isPending} error={recent.error} retry={recent.refetch} title={t("inspect.recent")} canRun={canRun}
          abortingId={abortingId} disabled={busy || !!abortingId} onAbort={abortInspection}/>
      </div>
    </div>
  );
}
