"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { RequestError } from "@/components/RequestError";
import { useBi } from "@/components/screenKit";
import { SampleBadge } from "@/components/badges";
import { Button, Field, inputClass } from "@/components/form";
import { api, hasPerm, type Lot } from "@/lib/api/client";
import { errorDetail, useLotPage, type LotFilters, useMasterData, useMe, useRegistrationSuggestions } from "@/lib/api/hooks";

const decisionStyles = {
  ACCEPT: "te-lot-verdict--accept",
  ACCEPT_WITH_REJECTS: "te-lot-verdict--review",
  REJECT: "te-lot-verdict--reject",
  INSPECT_ALL: "te-lot-verdict--hold",
} as const;

function today(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Dhaka" }).format(new Date());
}

function NewLotForm({ onDone, canAddMill }: { onDone: () => void; canAddMill: boolean }) {
  const t = useTranslations("lots");
  const bi = useBi();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { suppliers, buyers, profiles } = useMasterData();
  const missing = [suppliers, buyers, profiles].find(q => q.error);
  const { data: suggestions } = useRegistrationSuggestions();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    challan_no: "",
    supplier_id: "",
    supplier_name: "",
    buyer_id: "",
    order_ref: "",
    fabric_type: "",
    colour: "",
    received_at: today(),
    declared_rolls: "",
    declared_total_yd: "",
    rule_profile_id: "",
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!form.challan_no.trim() || !form.fabric_type.trim() || (form.supplier_id === "__new__" && !form.supplier_name.trim())) {
      setError(bi("Enter a challan number, mill and fabric type.", "চালান নম্বর, মিল ও কাপড়ের ধরন লিখুন।"));
      return;
    }
    setBusy(true);
    try {
      setError(null);
      const { data, error: err, response } = await api.POST("/api/v1/lots", {
        body: {
          challan_no: form.challan_no.trim(),
          supplier_id: form.supplier_id === "__new__" ? null : form.supplier_id,
          supplier_name: form.supplier_id === "__new__" ? form.supplier_name.trim() : null,
          buyer_id: form.buyer_id,
          order_ref: form.order_ref.trim() || null,
          fabric_type: form.fabric_type.trim(),
          colour: form.colour.trim() || null,
          received_at: form.received_at,
          declared_rolls: Number(form.declared_rolls),
          declared_total_yd: form.declared_total_yd ? Number(form.declared_total_yd) : null,
          rule_profile_id: form.rule_profile_id || null,
        },
      });
      if (!data) {
        setError(t("errorGeneric", { detail: errorDetail(err, response.status) }));
        return;
      }
      if (form.supplier_id === "__new__") {
        await queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["lots"] }),
        queryClient.invalidateQueries({ queryKey: ["registration-suggestions"] }),
      ]);
      onDone();
      router.push(`/lots/${data.id}`);
    } catch {
      setError(t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4 rounded-lg border border-slate-200 bg-white p-5 sm:grid-cols-2">
      <Field label={t("challan")}>
        <input required maxLength={64} list="lot-challan-suggestions" value={form.challan_no} onChange={set("challan_no")} className={inputClass} />
      </Field>
      <Field label={t("received")}>
        <input type="date" required value={form.received_at} onChange={set("received_at")} className={inputClass} />
      </Field>
      <Field label={t("mill")}>
        <select required value={form.supplier_id} onChange={set("supplier_id")} className={inputClass}>
          <option value="">{t("choose")}</option>
          {suppliers.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.country ? `${s.name} · ${s.country}` : s.name}
            </option>
          ))}
          {canAddMill && <option value="__new__">{t("newMill")}</option>}
        </select>
      </Field>
      {form.supplier_id === "__new__" && (
        <Field label={t("millName")}>
          <input
            required
            maxLength={128}
            list="lot-mill-suggestions" value={form.supplier_name}
            onChange={set("supplier_name")}
            className={inputClass}
          />
        </Field>
      )}
      <Field label={t("buyer")}>
        <select required value={form.buyer_id} onChange={set("buyer_id")} className={inputClass}>
          <option value="">{t("choose")}</option>
          {buyers.data?.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("fabric")}>
        <input required maxLength={128} list="lot-fabric-suggestions" value={form.fabric_type} onChange={set("fabric_type")} className={inputClass} />
      </Field>
      <Field label={t("colour")}>
        <input maxLength={64} list="lot-colour-suggestions" value={form.colour} onChange={set("colour")} className={inputClass} />
      </Field>
      <Field label={t("declaredRolls")}>
        <input
          type="number"
          required
          min={1}
          max={10000}
          value={form.declared_rolls}
          onChange={set("declared_rolls")}
          className={inputClass}
        />
      </Field>
      <Field label={t("declaredYd")}>
        <input
          type="number"
          min={0.01}
          step="0.01"
          value={form.declared_total_yd}
          onChange={set("declared_total_yd")}
          className={inputClass}
        />
      </Field>
      <Field label={t("orderRef")}>
        <input maxLength={64} list="lot-order-suggestions" value={form.order_ref} onChange={set("order_ref")} className={inputClass} />
      </Field>
      <Field label={t("profile")}>
        <select value={form.rule_profile_id} onChange={set("rule_profile_id")} className={inputClass}>
          <option value="">{t("profileAuto")}</option>
          {profiles.data?.map((p) => (
            <option key={p.id} value={p.id}>
              {t("thresholdShort", { name: p.name, threshold: p.threshold_per_100 })}
            </option>
          ))}
        </select>
      </Field>
      {missing && <div className="sm:col-span-2"><RequestError error={missing.error} retry={missing.refetch} /></div>}
      {error && (
        <p role="alert" className="text-sm text-red-700 sm:col-span-2">
          {error}
        </p>
      )}
      <div className="flex gap-3 sm:col-span-2">
        <Button type="submit" disabled={busy}>
          {busy ? t("saving") : t("save")}
        </Button>
        <Button variant="secondary" onClick={onDone}>
          {t("cancel")}
        </Button>
      </div>
      <datalist id="lot-challan-suggestions">{suggestions?.challan_no.map((v) => <option key={v} value={v} />)}</datalist>
      <datalist id="lot-fabric-suggestions">{suggestions?.fabric_type.map((v) => <option key={v} value={v} />)}</datalist>
      <datalist id="lot-colour-suggestions">{suggestions?.colour.map((v) => <option key={v} value={v} />)}</datalist>
      <datalist id="lot-order-suggestions">{suggestions?.order_ref.map((v) => <option key={v} value={v} />)}</datalist>
      <datalist id="lot-mill-suggestions">{suppliers.data?.map((mill) => <option key={mill.id} value={mill.name} />)}</datalist>
    </form>
  );
}

const PAGE_SIZE = 25;
const initial = { q: "", supplier_id: "", buyer_id: "", date_from: "", date_to: "", progress: "", sort: "newest" };
type Filters = typeof initial;

function FiltersForm({ apply }: { apply: (filters: LotFilters) => void }) {
  const bi = useBi();
  const t = useTranslations("lots");
  const [draft, setDraft] = useState(initial);
  const { suppliers, buyers } = useMasterData(true, false);
  const failed = [suppliers, buyers].find(query => query.error);
  const bind = (name: keyof Filters) => ({
    value: draft[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setDraft({ ...draft, [name]: e.target.value }),
  });
  const all = bi("All", "সব");
  return (
    <form data-testid="lot-filters" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
      onSubmit={e => {
        e.preventDefault();
        apply(Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)));
      }}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={bi("Search", "খুঁজুন")} wide>
          <input type="search" className={inputClass} maxLength={128} placeholder={bi("Challan or roll number", "চালান বা রোল নম্বর")} {...bind("q")} />
        </Field>
        <Field label={t("mill")}>
          <select className={inputClass} {...bind("supplier_id")}>
            <option value="">{all}</option>
            {suppliers.data?.map(mill => <option key={mill.id} value={mill.id}>{mill.name}</option>)}
          </select>
        </Field>
        <Field label={t("buyer")}>
          <select className={inputClass} {...bind("buyer_id")}>
            <option value="">{all}</option>
            {buyers.data?.map(buyer => <option key={buyer.id} value={buyer.id}>{buyer.name}</option>)}
          </select>
        </Field>
        <Field label={bi("Received from", "প্রাপ্তির শুরুর তারিখ")}>
          <input type="date" className={inputClass} max={draft.date_to} {...bind("date_from")} />
        </Field>
        <Field label={bi("Received through", "প্রাপ্তির শেষ তারিখ")}>
          <input type="date" className={inputClass} min={draft.date_from} {...bind("date_to")} />
        </Field>
        <Field label={bi("Roll progress", "রোলের অগ্রগতি")}>
          <select className={inputClass} {...bind("progress")}>
            <option value="">{all}</option>
            <option value="pending">{bi("Inspection pending", "পরীক্ষা বাকি")}</option>
            <option value="complete">{bi("All inspected", "সব রোল পরীক্ষিত")}</option>
            <option value="awaiting_qc">{bi("Awaiting QC", "QC সিদ্ধান্ত বাকি")}</option>
            <option value="decided">{bi("All QC decisions recorded", "সব রোলের সিদ্ধান্ত হয়েছে")}</option>
          </select>
        </Field>
        <Field label={bi("Sort by", "সাজান")}>
          <select className={inputClass} {...bind("sort")}>
            <option value="newest">{bi("Newest first", "নতুন আগে")}</option>
            <option value="oldest">{bi("Oldest first", "পুরোনো আগে")}</option>
            <option value="challan">{bi("Challan number", "চালান নম্বর")}</option>
            <option value="received">{bi("Recently received", "সম্প্রতি প্রাপ্ত")}</option>
          </select>
        </Field>
      </div>
      {failed && <RequestError error={failed.error} retry={failed.refetch} />}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => { setDraft(initial); apply({}); }}>{bi("Reset", "ফিল্টার সরান")}</Button>
        <Button type="submit">{bi("Apply filters", "ফিল্টার করুন")}</Button>
      </div>
    </form>
  );
}

export default function LotsPage() {
  const t = useTranslations();
  const format = useFormatter();
  const client = useQueryClient();
  const { data: me } = useMe();
  const bi = useBi();
  const [filters, setFilters] = useState<LotFilters>({});
  const [offset, setOffset] = useState(0);
  const { data: page, isLoading, error, refetch } = useLotPage({ ...filters, offset, limit: PAGE_SIZE });
  const lots = page?.rows;
  const total = page?.total ?? 0;
  const [creating, setCreating] = useState(false);
  const canWrite = hasPerm(me, "lots.write");
  const canAddMill = hasPerm(me, "master_data.write");

  const canDelete = hasPerm(me, "lots.delete");
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<Lot | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  async function deleteChallan() {
    if (!selected || deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const { response, error } = await api.DELETE("/api/v1/lots/{lot_id}", {
        params: { path: { lot_id: selected.id } },
      });
      if (!response.ok) {
        setDeleteError(t("lots.deleteFailed", { detail: errorDetail(error, response.status) }));
        return;
      }
      client.setQueryData<Lot[]>(["lots"], (current) => current?.filter((lot) => lot.id !== selected.id));
      if (offset && lots?.length === 1) setOffset(offset - PAGE_SIZE);
      dialog.current?.close();
      await Promise.all([
        client.invalidateQueries({ queryKey: ["lots"] }),
        client.invalidateQueries({ queryKey: ["registration-suggestions"] }),
      ]);
    } catch {
      setDeleteError(t("lots.requestFailed"));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-brand-navy">{t("lots.title")}</h1>
          <p className="text-sm text-slate-600">{t("lots.subtitle")}</p>
        </div>
        {canWrite && !creating && <Button onClick={() => setCreating(true)}>{t("lots.new")}</Button>}
      </div>
      {!canWrite && me && <p className="text-sm text-slate-500">{t("lots.readOnly")}</p>}
      {creating && <NewLotForm canAddMill={canAddMill} onDone={() => setCreating(false)} />}

      <FiltersForm apply={next => { setOffset(0); setFilters(next); }} />
      {!error && page && <nav className="flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="lot-pagination">
        <span aria-live="polite">{bi("Challans", "চালান")} · {format.number(page.rows.length ? offset + 1 : 0)}–{format.number(offset + page.rows.length)} / {format.number(total)}</span>
        {(offset > 0 || total > PAGE_SIZE) && <div className="flex gap-2">
          <Button variant="secondary" disabled={!offset} onClick={() => setOffset(offset - PAGE_SIZE)}>{bi("Previous", "আগের পাতা")}</Button>
          <Button variant="secondary" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>{bi("Next", "পরের পাতা")}</Button>
        </div>}
      </nav>}
      {error ? <RequestError error={error} retry={refetch} /> : isLoading ? (
        <p className="text-slate-500">{t("common.loading")}</p>
      ) : !lots?.length ? (
        <p className="text-slate-500">{Object.keys(filters).length ? bi("No matching challans.", "এই ফিল্টারে কোনো চালান পাওয়া যায়নি।") : t("lots.empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-100 text-left text-slate-700">
              <tr>
                <th className="px-3 py-2">{t("lots.challan")}</th>
                <th className="px-3 py-2">{t("lots.mill")}</th>
                <th className="px-3 py-2">{t("lots.buyer")}</th>
                <th className="px-3 py-2">{t("lots.fabric")}</th>
                <th className="px-3 py-2">{t("lots.rolls")}</th>
                <th className="px-3 py-2">{bi("Inspected · QC signed", "পরীক্ষিত · QC সিদ্ধান্ত")}</th>
                <th className="px-3 py-2">{t("lots.received")}</th>
                <th className="px-3 py-2">{t("lots.status")}</th>
                <th scope="col" className="px-3 py-2">{bi("Challan decision", "চালানের সিদ্ধান্ত")}</th>
                {canDelete && <th scope="col" className="px-3 py-2">{t("lots.actions")}</th>}
              </tr>
            </thead>
            <tbody>
              {lots.map((lot) => (
                <tr key={lot.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-3 py-2">
                    <Link href={`/lots/${lot.id}`} className="font-semibold text-brand-blue hover:underline">
                      {lot.challan_no}
                    </Link>{" "}
                    {lot.is_sample_data && <SampleBadge />}
                  </td>
                  <td className="px-3 py-2">{lot.supplier.name}</td>
                  <td className="px-3 py-2">{lot.buyer.name}</td>
                  <td className="px-3 py-2">{lot.fabric_type}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {lot.rolls_registered}/{lot.declared_rolls}
                  </td>
                  <td className="px-3 py-2 tabular-nums">
                    {lot.rolls_inspected ?? 0}/{lot.declared_rolls} · {lot.rolls_decided ?? 0}/{lot.declared_rolls}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {format.dateTime(new Date(lot.received_at), { dateStyle: "medium" })}
                  </td>
                  <td className="px-3 py-2">{t(`status.${lot.status}`)}</td>
                  <td className="px-3 py-2">
                    {lot.decision ? (
                      <span className={`te-lot-verdict-status inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${decisionStyles[lot.decision]}`}>
                        {t(`lotVerdict.decisions.${lot.decision}`)}
                      </span>
                    ) : t("inspect.challanDecisionPending")}
                  </td>
                  {canDelete && <td className="px-3 py-2">
                    <Button variant="secondary" className="text-red-700" onClick={() => {
                      setSelected(lot);
                      setDeleteError("");
                      dialog.current?.showModal();
                    }}>
                      {t("lots.delete")}
                    </Button>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canDelete && <dialog
        ref={dialog}
        aria-labelledby="delete-challan-title"
        aria-describedby="delete-challan-detail"
        onCancel={(e) => { if (deleting) e.preventDefault(); }}
        onClose={() => setSelected(null)}
        className="m-auto w-[min(92vw,28rem)] rounded-lg border border-slate-300 bg-white p-6 shadow-lg backdrop:bg-slate-950/50"
      >
        <h2 id="delete-challan-title" className="text-lg font-semibold">{t("lots.deleteTitle")}</h2>
        <p id="delete-challan-detail" className="mt-2 text-sm text-slate-600">
          {t("lots.deleteDetail", { challan: selected?.challan_no ?? "" })}
        </p>
        {deleteError && <p role="alert" className="mt-3 text-sm text-red-700">{deleteError}</p>}
        <div className="mt-5 flex justify-end gap-3">
          <Button variant="secondary" disabled={deleting} onClick={() => dialog.current?.close()}>{t("lots.cancel")}</Button>
          <Button disabled={deleting} onClick={deleteChallan} className="te-operation-danger bg-red-700">
            {t(deleting ? "lots.deleting" : "lots.confirmDelete")}
          </Button>
        </div>
      </dialog>}
    </div>
  );
}
