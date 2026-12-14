"use client";

import { useTranslations } from "next-intl";
import { useId, useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import { Button, Field, inputClass } from "@/components/form";
import { api, idempotencyKey } from "@/lib/api/client";
import { useBi } from "@/components/screenKit";
import type { components } from "@/lib/api/schema";
import { errorDetail, useRegistrationSuggestions } from "@/lib/api/hooks";

const FIELDS = [
  { name: "mill_roll_no", label: "millRollNo" },
  { name: "declared_length_yd", label: "lengthYd", max: 2000 },
  { name: "declared_width_in", label: "widthIn", max: 200 },
  { name: "dye_lot", label: "dyeLot" },
] as const;
type RollField = (typeof FIELDS)[number];
type Draft = Record<RollField["name"], string>;
type VideoPreview = components["schemas"]["RollVideoPreview"] & { filename: string };
type DraftRow = { id: string; draft: Draft; video?: VideoPreview };
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const calibrated = (video?: VideoPreview) => video?.declared_length_yd != null && video.declared_width_in != null;
const emptyDraft = (): Draft => ({ mill_roll_no: "", declared_length_yd: "", declared_width_in: "", dye_lot: "" });
const emptyRow = (): DraftRow => ({ id: idempotencyKey(), draft: emptyDraft() });
const hasDetails = (row: DraftRow) => Object.values(row.draft).some((value) => value.trim());

function invalidField(draft: Draft, field: RollField): boolean {
  if ("max" in field) {
    const n = Number(draft[field.name]);
    return !Number.isFinite(n) || n <= 0 || n > field.max;
  }
  return field.name === "mill_roll_no" && !draft.mill_roll_no.trim();
}

function rollBody(draft: Draft) {
  return {
    mill_roll_no: draft.mill_roll_no.trim(),
    declared_length_yd: Number(draft.declared_length_yd),
    declared_width_in: Number(draft.declared_width_in),
    dye_lot: draft.dye_lot.trim() || null,
  };
}

function previewRollCode(template: string, millRollNo: string) {
  const token = millRollNo.normalize("NFC").toUpperCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  const rollNumber = Array.from(token).slice(0, 64).join("").replace(/-$/, "");
  return template.replace("{roll_number}", () => rollNumber || (millRollNo.trim() ? "ROLL" : ""));
}

function suggestedRollNumber(video: VideoPreview, used: Set<string>, fallback: number) {
  const filename = video.filename.replace(/\.mp4$/i, "").trim();
  const fromFilename = filename.match(/^([a-z]{0,8}\d+)(?=[\s._-]|$)/i)?.[1];
  if (video.mill_roll_no?.trim()) return video.mill_roll_no.trim();
  if (fromFilename && !used.has(fromFilename.toUpperCase())) return fromFilename;
  let number: string;
  do { number = `R${String(fallback++).padStart(2, "0")}`; }
  while (used.has(number));
  return number;
}

export function RollFieldSuggestions() {
  const { data } = useRegistrationSuggestions();
  return FIELDS.map(({ name }) => (
    <datalist key={name} id={`roll-suggestions-${name}`}>
      {data?.[name].map((value) => <option key={value} value={value} />)}
    </datalist>
  ));
}

function RollInput({ field, draft, change, validate, compact = false, readOnly, onPaste, template }: {
  field: RollField; draft: Draft; change: (value: string) => void; validate: boolean;
  compact?: boolean; readOnly?: boolean; onPaste?: (event: ClipboardEvent<HTMLInputElement>) => void;
  template?: string;
}) {
  const t = useTranslations("lots");
  const id = useId();
  const invalid = validate && invalidField(draft, field);
  const max = "max" in field ? field.max : undefined;
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [prefix, suffix] = template?.split("{roll_number}") ?? ["", ""];
  const value = template ? editingCode ?? previewRollCode(template, draft[field.name]) : draft[field.name];
  return (
    <div>
      <label htmlFor={id} className={compact ? "sr-only" : "text-sm text-slate-700"}>{t(template ? "rollCode" : field.label)}</label>
      <input
        id={id}
        type={max ? "number" : "text"}
        required={field.name !== "dye_lot"}
        readOnly={readOnly}
        step={max ? "any" : undefined}
        max={max}
        maxLength={max ? undefined : prefix.length + suffix.length + 64}
        list={`roll-suggestions-${field.name}`}
        value={value}
        onBlur={template ? () => setEditingCode(null) : undefined}
        onChange={(event) => {
          const next = event.target.value;
          if (!template) {
            change(next);
            return;
          }
          setEditingCode(next);
          const start = next.startsWith(prefix) ? prefix.length : 0;
          const end = next.endsWith(suffix) ? next.length - suffix.length : undefined;
          change(next.slice(start, end).slice(0, 64));
        }}
        onPaste={onPaste && ((event) => {
          onPaste(event);
          if (event.defaultPrevented) setEditingCode(null);
        })}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
        className={`${inputClass} ${template ? "font-mono" : ""} ${invalid ? "border-red-600" : ""}`}
      />
      {invalid && <p id={`${id}-error`} className="mt-1 text-xs text-red-700">
        {max ? t("rollDimensionRequired", { max }) : t("rollNumberRequired")}
      </p>}
    </div>
  );
}

async function uploadVideo(lotId: string, file: File): Promise<VideoPreview> {
  const response = await fetch(`/api/v1/lots/${lotId}/roll-video`, {
    method: "POST", headers: { "Content-Type": "video/mp4" }, body: file,
  });
  if (!response.ok) throw new Error(errorDetail(await response.json().catch(() => null), response.status));
  const preview: components["schemas"]["RollVideoPreview"] = await response.json();
  return { ...preview, filename: file.name };
}

export function RollRegistration({ lotId, declared, registered, registeredNumbers, allowVideos, onSaved }: {
  lotId: string; declared: number; registered: number; registeredNumbers: string[];
  allowVideos: boolean; onSaved: () => Promise<unknown>;
}) {
  const t = useTranslations("lots");
  const bi = useBi();
  const fileInput = useRef<HTMLInputElement>(null);
  const [selectedCount, setSelectedCount] = useState(0);
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [videoRows, setVideoRows] = useState<DraftRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");
  const remaining = Math.max(0, declared - registered);
  const withVideos = videoRows.length > 0;
  const overLimit = selectedCount > remaining;
  const activeRows = withVideos ? videoRows : rows;
  const setActiveRows = withVideos ? setVideoRows : setRows;

  async function selectVideos(files: File[]) {
    setSelectedCount(files.length);
    setVideoRows([]);
    setSubmitted(false);
    setError("");
    if (!files.length || files.length > remaining) return;
    if (files.some((file) => file.name.toLowerCase() === "inspection-playback.mp4")) {
      setError(bi("Choose the original camera video (roll_video.mp4).", "মূল ক্যামেরার ভিডিও (roll_video.mp4) সিলেক্ট করুন।"));
      return;
    }
    const tooLarge = files.find((file) => file.size === 0 || file.size > MAX_VIDEO_BYTES);
    if (tooLarge) {
      setError(t("videoSize", { file: tooLarge.name }));
      return;
    }
    setBusy(true);
    try {
      const uploaded: DraftRow[] = [];
      const used = new Set(registeredNumbers.map(number => number.toUpperCase()));
      for (const file of files) {
        setProgress(uploaded.length + 1);
        const video = await uploadVideo(lotId, file);
        const rollNumber = suggestedRollNumber(video, used, registered + uploaded.length + 1);
        used.add(rollNumber.toUpperCase());
        uploaded.push({
          id: video.upload_id, video,
          draft: {
            mill_roll_no: rollNumber,
            declared_length_yd: video.declared_length_yd?.toString() ?? "",
            declared_width_in: video.declared_width_in?.toString() ?? "",
            dye_lot: video.dye_lot ?? "",
          },
        });
      }
      setVideoRows(uploaded);
    } catch (failure) {
      setError(failure instanceof Error ? t("errorGeneric", { detail: failure.message }) : t("requestFailed"));
    } finally {
      setProgress(0);
      setBusy(false);
    }
  }

  function clearVideos() {
    if (fileInput.current) fileInput.current.value = "";
    setSelectedCount(0);
    setVideoRows([]);
    setSubmitted(false);
    setError("");
  }

  function paste(event: ClipboardEvent<HTMLInputElement>, start: number) {
    const value = event.clipboardData.getData("text").trim();
    if (!value.includes("\t") && !value.includes("\n")) return;
    event.preventDefault();
    const pasted = value.split(/\r?\n/).map((line) => {
      const [mill_roll_no = "", declared_length_yd = "", declared_width_in = "", dye_lot = ""] =
        line.split("\t").map((part) => part.trim());
      return { mill_roll_no, declared_length_yd, declared_width_in, dye_lot };
    });
    if (start + pasted.length > (withVideos ? activeRows.length : remaining)) {
      setError(t("rollLimit", { remaining }));
      return;
    }
    setError("");
    setActiveRows((current) => [
      ...current.slice(0, start),
      ...pasted.map((draft, index) => {
        const row = current[start + index] ?? emptyRow();
        if (calibrated(row.video)) {
          draft.declared_length_yd = row.draft.declared_length_yd;
          draft.declared_width_in = row.draft.declared_width_in;
        }
        return { ...row, draft };
      }),
      ...current.slice(start + pasted.length),
    ]);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || overLimit) return;
    setSubmitted(true);
    setError("");
    const included = withVideos ? activeRows : activeRows.filter(hasDetails);
    if (!included.length || included.some(({ draft }) => FIELDS.some((field) => invalidField(draft, field)))) {
      setError(t("rollFieldsRequired"));
      return;
    }
    if (included.length > remaining) {
      setError(t("rollLimit", { remaining }));
      return;
    }
    setBusy(true);
    try {
      const path = { lot_id: lotId };
      const { data, error: failure, response } = withVideos
        ? await api.POST("/api/v1/lots/{lot_id}/roll-videos", {
          params: { path },
          body: { rolls: included.map(({ draft, video }) => ({
            ...rollBody(draft), upload_id: video!.upload_id, simulated: video!.simulated,
          })) },
        })
        : await api.POST("/api/v1/lots/{lot_id}/rolls", {
          params: { path },
          body: { rolls: included.map(({ draft }) => rollBody(draft)) },
        });
      if (!data) {
        setError(t("errorGeneric", { detail: errorDetail(failure, response.status) }));
        return;
      }
      clearVideos();
      setRows([]);
      await onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? t("errorGeneric", { detail: failure.message }) : t("requestFailed"));
    } finally {
      setProgress(0);
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="font-semibold">{t("addRolls")}</h2>
      <div className="flex flex-wrap items-end gap-3">
        {allowVideos && <Field label={t("rollVideos")}>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept="video/mp4,.mp4"
            disabled={busy}
            className={inputClass}
            onChange={(e) => void selectVideos(Array.from(e.target.files ?? []))}
          />
        </Field>}
        {selectedCount > 0 && <Button variant="secondary" disabled={busy} onClick={clearVideos}>{t("clearVideos")}</Button>}
        {selectedCount === 0 && !rows.length && remaining > 0 && (
          <Button variant="secondary" onClick={() => setRows([emptyRow()])}>{t("manualRolls")}</Button>
        )}
      </div>
      {allowVideos && <p className="text-xs text-slate-500">{bi("H.264 MP4, up to 100 MB per file.", "H.264 MP4, প্রতি ফাইল সর্বোচ্চ ১০০ এমবি।")}</p>}
      {progress > 0 && <p role="status" className="text-sm">{t("uploadProgress", { current: progress, total: selectedCount })}</p>}
      {error && (activeRows.length === 0 || (selectedCount > 0 && !withVideos)) && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {overLimit ? (
        <p role="alert" className="rounded border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900">
          {t("videoLimit", { uploaded: selectedCount, declared, remaining })}
        </p>
      ) : activeRows.length > 0 && (selectedCount === 0 || withVideos) && (
        <form noValidate onSubmit={save} className="space-y-3" aria-label={t("rollDetails")}>
          {withVideos && <p className="text-xs text-slate-500">{bi(
            "Calibrated videos use their registered dimensions. For other videos, enter the physical dimensions. Defect positions assume the fabric fills the frame and moves at a steady speed.",
            "ক্যালিব্রেট করা ভিডিওর সংরক্ষিত মাপ ব্যবহার করা হয়। অন্য ভিডিওর জন্য রোলের আসল মাপ লিখুন। ত্রুটির অবস্থান নির্ণয়ে ধরা হয় কাপড় ফ্রেমজুড়ে সমান গতিতে চলছে।",
          )}</p>}
          <p className="text-xs text-slate-500">{t("pasteHint")}</p>
          <fieldset disabled={busy} className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="text-left text-slate-600">
                <tr>
                  {withVideos && <th scope="col" className="pr-3">{t("video")}</th>}
                  {FIELDS.map((field) => (
                    <th key={field.name} scope="col" className="pr-2">
                      {t(withVideos && field.name === "mill_roll_no" ? "rollCode" : field.label)}
                    </th>
                  ))}
                  {!withVideos && <th scope="col" className="sr-only">{t("actions")}</th>}
                </tr>
              </thead>
              <tbody>
                {activeRows.map((row, index) => (
                  <tr key={row.id} className="align-top" data-testid="roll-information-row">
                    {row.video && <td className="max-w-48 break-words py-2 pr-3">
                      <div>{row.video.filename}</div>
                      <div className="text-xs text-slate-600">{row.video.width_px} × {row.video.height_px} px</div>
                      <label className="mt-1 flex gap-2 text-xs">
                        <input type="checkbox" checked={row.video.simulated} disabled={calibrated(row.video)}
                          onChange={(e) => {
                            const simulated = e.target.checked;
                            setVideoRows((current) => current.map((entry) => entry.id === row.id && entry.video
                              ? { ...entry, video: { ...entry.video, simulated } } : entry));
                          }} />
                        {bi("Simulated footage", "সিমুলেটেড ভিডিও")}
                      </label>
                    </td>}
                    {FIELDS.map((field) => (
                      <td key={field.name} className={row.video && field.name === "mill_roll_no" ? "min-w-64 pr-2" : "min-w-28 pr-2"}>
                        <RollInput
                          field={field}
                          draft={row.draft}
                          compact
                          template={field.name === "mill_roll_no" ? row.video?.roll_code_template : undefined}
                          readOnly={calibrated(row.video) && "max" in field}
                          validate={submitted && (withVideos || hasDetails(row) || activeRows.length === 1)}
                          change={(value) => setActiveRows((current) => current.map((entry) => entry.id === row.id
                            ? { ...entry, draft: { ...entry.draft, [field.name]: value } } : entry))}
                          onPaste={field.name === "mill_roll_no" ? (event) => paste(event, index) : undefined}
                        />
                      </td>
                    ))}
                    {!withVideos && <td className="py-2">
                      <button type="button" className="text-xs text-slate-500 hover:text-red-700"
                        onClick={() => setRows((current) => current.filter((entry) => entry.id !== row.id))}>
                        {t("removeRow")}
                      </button>
                    </td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </fieldset>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <div className="flex gap-3">
            {!withVideos && <Button variant="secondary" disabled={busy || rows.length >= remaining}
              onClick={() => setRows((current) => [...current, emptyRow()])}>{t("addRow")}</Button>}
            <Button type="submit" disabled={busy}>{t(busy ? "saving" : "saveRolls")}</Button>
          </div>
        </form>
      )}
    </section>
  );
}

export function EditRollForm({ roll, onSaved, onCancel }: {
  roll: components["schemas"]["RollListItem"]; onSaved: () => Promise<unknown>; onCancel: () => void;
}) {
  const bi = useBi();
  const [reason, setReason] = useState("");
  const t = useTranslations("lots");
  const [draft, setDraft] = useState<Draft>({
    mill_roll_no: roll.mill_roll_no,
    declared_length_yd: String(roll.declared_length_yd),
    declared_width_in: String(roll.declared_width_in),
    dye_lot: roll.dye_lot ?? "",
  });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || (roll.edit_locked && reason.trim().length < 3)) return;
    setSubmitted(true);
    setError("");
    if (FIELDS.some((field) => invalidField(draft, field))) return;
    setBusy(true);
    try {
      const params = { path: { roll_id: roll.id } };
      const { data, error: failure, response } = roll.edit_locked
        ? await api.POST("/api/v1/rolls/{roll_id}/corrections", { params, body: { ...rollBody(draft), reason: reason.trim() } })
        : await api.PATCH("/api/v1/rolls/{roll_id}", { params, body: rollBody(draft) });
      if (!data) {
        setError(t("errorGeneric", { detail: errorDetail(failure, response.status) }));
        return;
      }
      await onSaved();
      onCancel();
    } catch {
      setError(t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form data-testid="roll-change" noValidate onSubmit={save} className="space-y-3 p-2" aria-label={t("editRollDetails", { code: roll.roll_code })}>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="mb-2 font-semibold">{t("editRollDetails", { code: roll.roll_code })}</legend>
        {FIELDS.map((field) => <RollInput key={field.name} field={field} draft={draft} validate={submitted}
          change={(value) => setDraft((current) => ({ ...current, [field.name]: value }))} />)}
      </fieldset>
      {roll.edit_locked && <>
        <Field label={bi("Reason for correction", "সংশোধনের কারণ")}>
          <input className={inputClass} maxLength={500} required disabled={busy} value={reason}
            onChange={event => setReason(event.target.value)} />
        </Field>
        <p className="text-sm">{bi("QC approval creates a new revision and requires reinspection. Earlier records stay unchanged.",
          "QC অনুমোদন দিলে নতুন সংস্করণ তৈরি হবে। রোলটি আবার পরীক্ষা করতে হবে। আগের রেকর্ড অপরিবর্তিত থাকবে।")}</p>
      </>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-3">
        <Button type="submit" disabled={busy || (roll.edit_locked && reason.trim().length < 3)}>
          {busy ? t("saving") : roll.edit_locked ? bi("Send to QC", "QC-তে পাঠান") : t("saveChanges")}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>{t("cancel")}</Button>
      </div>
    </form>
  );
}

export function CorrectionReview({ rollId, correction, canDecide, onSaved }: {
  rollId: string; correction: components["schemas"]["CorrectionOut"];
  canDecide: boolean; onSaved: () => Promise<unknown>;
}) {
  const bi = useBi();
  const t = useTranslations("lots");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function review(approve: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { response, error } = await api.POST("/api/v1/rolls/{roll_id}/corrections/review", {
        params: { path: { roll_id: rollId } }, body: { request_id: correction.id, approve },
      });
      if (!response.ok) setError(errorDetail(error, response.status));
      if (response.ok || response.status === 409) await onSaved();
    } catch {
      setError(t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4" data-testid="correction-review">
      <h3 className="font-semibold">{bi("Correction awaiting QC review", "সংশোধনের অনুরোধ QC যাচাইয়ের অপেক্ষায়")}</h3>
      <ul className="flex flex-wrap gap-x-6 gap-y-2">
        {FIELDS.filter(({name}) => correction.before[name] !== correction.proposed[name]).map(({name, label}) => (
          <li key={name}>{t(label)} · <del>{correction.before[name] || "—"}</del> → <strong>{correction.proposed[name] || "—"}</strong></li>
        ))}
      </ul>
      <p className="max-w-2xl wrap-anywhere">{bi("Reason", "কারণ")} · {correction.reason}</p>
      {canDecide && <>
        <p>{bi("Approval requires a new inspection. Existing records stay unchanged.",
          "অনুমোদনের পর আবার রোলটি পরীক্ষা করতে হবে। আগের রেকর্ড অপরিবর্তিত থাকবে।")}</p>
        <div className="flex gap-3">
          <Button disabled={busy} onClick={() => void review(true)}>{bi("Approve correction", "সংশোধন অনুমোদন করুন")}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => void review(false)}>{bi("Decline", "প্রত্যাখ্যান করুন")}</Button>
        </div>
      </>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
    </section>
  );
}
