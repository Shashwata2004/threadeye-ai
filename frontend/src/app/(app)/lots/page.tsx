"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { Autocomplete, type AutocompleteOption } from "@/components/Autocomplete";
import { SampleBadge } from "@/components/badges";
import { Button, Field, inputClass } from "@/components/form";
import { ApiError, api, hasPerm } from "@/lib/api/client";
import { errorDetail, useLots, useMasterData, useMe, useReceivingSuggestions } from "@/lib/api/hooks";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function NewLotForm({ onDone, canAddMill, canAddBuyer }: { onDone: () => void; canAddMill: boolean; canAddBuyer: boolean }) {
  const t = useTranslations("lots");
  const router = useRouter();
  const queryClient = useQueryClient();
  const { suppliers, buyers, profiles } = useMasterData();
  const suggestions = useReceivingSuggestions();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    challan_no: "",
    supplier_id: "",
    supplier_name: "",
    buyer_name: "",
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

  /** Previously used values, offered as suggestions but never forced on the user. */
  const challanOptions = useMemo<AutocompleteOption[]>(
    () => (suggestions.data?.challan_no ?? []).map((v) => ({ value: v, group: t("suggestionHistory") })),
    [suggestions.data, t],
  );
  const orderRefOptions = useMemo<AutocompleteOption[]>(
    () => (suggestions.data?.order_ref ?? []).map((v) => ({ value: v, group: t("suggestionHistory") })),
    [suggestions.data, t],
  );
  const fabricOptions = useMemo<AutocompleteOption[]>(
    () => (suggestions.data?.fabric_type ?? []).map((v) => ({ value: v, group: t("suggestionHistory") })),
    [suggestions.data, t],
  );
  const colourOptions = useMemo<AutocompleteOption[]>(
    () => (suggestions.data?.colour ?? []).map((v) => ({ value: v, group: t("suggestionHistory") })),
    [suggestions.data, t],
  );

  /** Buyers: the seeded directory, split into international brands and sample records. */
  const buyerOptions = useMemo<AutocompleteOption[]>(() => {
    const list = buyers.data ?? [];
    const international = list
      .filter((b) => !b.is_sample_data)
      .map((b) => ({ value: b.name, group: t("suggestionInternational") }));
    const sample = list.filter((b) => b.is_sample_data).map((b) => ({ value: b.name, group: t("suggestionSample") }));
    return [...international, ...sample];
  }, [buyers.data, t]);

  /** Mill names, so the new-mill box can suggest a name that already exists. */
  const millOptions = useMemo<AutocompleteOption[]>(
    () =>
      (suppliers.data ?? []).map((s) => ({
        value: s.name,
        hint: s.country ?? undefined,
        group: s.is_sample_data ? t("suggestionSample") : t("suggestionMills"),
      })),
    [suppliers.data, t],
  );

  /** Resolve a typed buyer name to its id; unmatched names are created as a new buyer. */
  async function resolveBuyerId(): Promise<string | null> {
    const name = form.buyer_name.trim();
    if (!name) return null;
    const existing = (buyers.data ?? []).find((b) => b.name.toLowerCase() === name.toLowerCase());
    if (existing) return existing.id;
    if (!canAddBuyer) return null;
    const { data, error: err } = await api.POST("/api/v1/buyers", { body: { name } });
    if (!data) {
      setError(t("errorGeneric", { detail: errorDetail(err) }));
      return null;
    }
    await queryClient.invalidateQueries({ queryKey: ["buyers"] });
    return data.id;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const buyerId = await resolveBuyerId();
    if (!buyerId) {
      setBusy(false);
      if (!error) setError(t("errorBuyerRequired"));
      return;
    }
    const { data, error: err } = await api.POST("/api/v1/lots", {
      body: {
        challan_no: form.challan_no,
        supplier_id: form.supplier_id === "__new__" ? null : form.supplier_id,
        supplier_name: form.supplier_id === "__new__" ? form.supplier_name.trim() : null,
        buyer_id: buyerId,
        order_ref: form.order_ref || null,
        fabric_type: form.fabric_type,
        colour: form.colour || null,
        received_at: form.received_at,
        declared_rolls: Number(form.declared_rolls),
        declared_total_yd: form.declared_total_yd ? Number(form.declared_total_yd) : null,
        rule_profile_id: form.rule_profile_id || null,
      },
    });
    setBusy(false);
    if (!data) {
      setError(t("errorGeneric", { detail: errorDetail(err) }));
      return;
    }
    if (form.supplier_id === "__new__") {
      await queryClient.invalidateQueries({ queryKey: ["suppliers"] });
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["lots"] }),
      queryClient.invalidateQueries({ queryKey: ["receiving-suggestions"] }),
    ]);
    onDone();
    router.push(`/lots/${data.id}`);
  }

  return (
    <form onSubmit={submit} className="grid gap-4 rounded-lg border border-slate-200 bg-white p-5 sm:grid-cols-2">
      <Field label={t("challan")}>
        <Autocomplete
          required
          maxLength={64}
          value={form.challan_no}
          onChange={(v) => setForm((f) => ({ ...f, challan_no: v }))}
          options={challanOptions}
          className={inputClass}
          emptyLabel={t("suggestionEmpty")}
        />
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
          <Autocomplete
            required
            maxLength={128}
            value={form.supplier_name}
            onChange={(v) => setForm((f) => ({ ...f, supplier_name: v }))}
            options={millOptions}
            className={inputClass}
            emptyLabel={t("suggestionEmpty")}
          />
        </Field>
      )}
      <Field label={t("buyer")}>
        <Autocomplete
          required
          maxLength={128}
          value={form.buyer_name}
          onChange={(v) => setForm((f) => ({ ...f, buyer_name: v, buyer_id: "" }))}
          options={buyerOptions}
          className={inputClass}
          emptyLabel={canAddBuyer ? t("suggestionNewBuyer") : t("suggestionEmpty")}
        />
      </Field>
      <Field label={t("fabric")}>
        <Autocomplete
          required
          maxLength={128}
          value={form.fabric_type}
          onChange={(v) => setForm((f) => ({ ...f, fabric_type: v }))}
          options={fabricOptions}
          className={inputClass}
          emptyLabel={t("suggestionEmpty")}
        />
      </Field>
      <Field label={t("colour")}>
        <Autocomplete
          maxLength={64}
          value={form.colour}
          onChange={(v) => setForm((f) => ({ ...f, colour: v }))}
          options={colourOptions}
          className={inputClass}
          emptyLabel={t("suggestionEmpty")}
        />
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
          min={0}
          step="0.01"
          value={form.declared_total_yd}
          onChange={set("declared_total_yd")}
          className={inputClass}
        />
      </Field>
      <Field label={t("orderRef")}>
        <Autocomplete
          maxLength={64}
          value={form.order_ref}
          onChange={(v) => setForm((f) => ({ ...f, order_ref: v }))}
          options={orderRefOptions}
          className={inputClass}
          emptyLabel={t("suggestionEmpty")}
        />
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
    </form>
  );
}

export default function LotsPage() {
  const t = useTranslations();
  const format = useFormatter();
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const { data: lots, error, isLoading } = useLots(true, { live: true });
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; challan: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const canWrite = hasPerm(me, "lots.write");
  const canAddMill = hasPerm(me, "master_data.write");
  const canAddBuyer = hasPerm(me, "master_data.write");

  async function deleteDelivery() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    const { error: err } = await api.DELETE("/api/v1/lots/{lot_id}", {
      params: { path: { lot_id: deleteTarget.id } },
    });
    setDeleting(false);
    if (err) {
      setDeleteError(t("lots.deleteFailed", { detail: errorDetail(err) }));
      return;
    }
    deleteDialog.current?.close();
    setDeleteTarget(null);
    await queryClient.invalidateQueries({ queryKey: ["lots"] });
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
      {creating && <NewLotForm canAddMill={canAddMill} canAddBuyer={canAddBuyer} onDone={() => setCreating(false)} />}

      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {t(error instanceof ApiError && [401, 403].includes(error.status) ? "lots.forbidden" : "lots.loadError")}
        </p>
      ) : isLoading ? (
        <p className="text-slate-500">{t("common.loading")}</p>
      ) : !lots?.length ? (
        <p className="text-slate-500">{t("lots.empty")}</p>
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
                <th className="px-3 py-2">{t("lots.received")}</th>
                <th className="px-3 py-2">{t("lots.status")}</th>
                <th scope="col" className="px-3 py-2">{t("lots.decision")}</th>
                <th scope="col" className="px-3 py-2 text-right">{t("lots.actions")}</th>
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
                  <td className="px-3 py-2 whitespace-nowrap">
                    {format.dateTime(new Date(lot.received_at), { dateStyle: "medium" })}
                  </td>
                  <td className="px-3 py-2">{t(`status.${lot.status}`)}</td>
                  <td className="px-3 py-2">
                    <span className="te-lot-decision-text font-medium" data-lot-decision={lot.decision ?? undefined}>
                      {t(`lots.decisionState.${lot.decision === null ? "pending" : lot.decision ?? "unavailable"}`)}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTarget({ id: lot.id, challan: lot.challan_no });
                          setDeleteError(null);
                          deleteDialog.current?.showModal();
                        }}
                        disabled={deleting}
                        aria-label={t("lots.delete")}
                        title={t("lots.deleteTitle")}
                        className="rounded-md border border-red-300 bg-white px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        {t("lots.delete")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <dialog
        ref={deleteDialog}
        aria-labelledby="delete-challan-title"
        aria-describedby="delete-challan-description"
        onClose={() => setDeleteTarget(null)}
        onCancel={(event) => {
          if (deleting) event.preventDefault();
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border border-slate-300 bg-white p-5 text-slate-900 shadow-xl backdrop:bg-black/50"
      >
        <h2 id="delete-challan-title" className="font-semibold">{t("lots.confirmDeleteTitle")}</h2>
        <p id="delete-challan-description" className="my-3 text-sm text-slate-700">
          {t("lots.confirmDeleteMessage", { challan: deleteTarget?.challan ?? "" })}
        </p>
        <p className="mb-4 text-sm font-medium text-red-700">{t("lots.deleteHistoryWarning")}</p>
        {deleteError && <p role="alert" className="mb-4 text-sm text-red-700">{deleteError}</p>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => deleteDialog.current?.close()}
            disabled={deleting}
            className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {t("lots.cancelDelete")}
          </button>
          <button
            type="button"
            onClick={() => void deleteDelivery()}
            disabled={deleting}
            className="rounded-md bg-red-700 px-3 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
          >
            {deleting ? t("lots.deleting") : t("lots.delete")}
          </button>
        </div>
      </dialog>
    </div>
  );
}
