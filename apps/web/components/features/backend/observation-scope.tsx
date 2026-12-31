"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { observationBoundary, type ObservationScope, type QuotaBinding, type QuotaForecast } from "@neko-master/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, type Backend } from "@/lib/api";
import { ApiError } from "@/lib/api-error";
import { observationKeys } from "@/lib/stats-query-keys";

export function ObservationSettings({ scopes, backends, forecasts, selectedIds, close }: {
  scopes: ObservationScope[]; backends: Backend[]; forecasts: QuotaForecast[]; selectedIds: number[]; close: () => void;
}) {
  const t = useTranslations("observations");
  const client = useQueryClient();
  const [draft, setDraft] = useState(() => scopes.map(scope => {
    const bindings = [...scope.bindings];
    for (const row of forecasts) {
      if (row.backendId === scope.backendId && !bindings.some(b => b.kind === row.kind && b.localId === row.localId)) {
        bindings.push({ kind: row.kind, localId: row.localId, account: "", resetDay: null, timeZone: "Asia/Shanghai" });
      }
    }
    return { ...scope, bindings };
  }));
  const [dirty, setDirty] = useState<number[]>([]);
  const patch = (id: number, change: Partial<ObservationScope>) => {
    setDirty(ids => ids.includes(id) ? ids : [...ids, id]);
    setDraft(items => items.map(s => s.backendId === id ? { ...s, ...change } : s));
  };
  const save = useMutation({
    mutationFn: () => api.saveObservations(draft.filter(s => dirty.includes(s.backendId)).map(({ backendId, bindings, revision, parentId, role }) =>
      ({ backendId, bindings, revision, parentId, role }))),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: observationKeys.all });
      close();
    },
    onError: error => {
      if (error instanceof ApiError && error.status === 409) void client.invalidateQueries({ queryKey: observationKeys.all });
    },
  });
  const preview = observationBoundary(selectedIds, draft);
  const name = (id: number) => backends.find(b => b.id === id)?.name ?? String(id);
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("settings")}</DialogTitle>
          <DialogDescription>{t("settingsHint")}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); save.mutate(); }}>
          {draft.map(scope => {
            const id = scope.backendId;
            return <fieldset key={id} className="min-w-0 space-y-3 rounded-xl border p-3" disabled={save.isPending}>
              <legend className="max-w-full truncate px-1 text-sm font-semibold">{name(id)}</legend>
              <div className="flex flex-wrap gap-2">
                <Select value={scope.role} onValueChange={role => patch(id, { role: role as ObservationScope["role"], parentId: null })}>
                  <SelectTrigger aria-label={t("role")}><SelectValue /></SelectTrigger>
                  <SelectContent>{(["unknown", "independent", "reference"] as const).map(role =>
                    <SelectItem key={role} value={role}>{t(`role_${role}`)}</SelectItem>)}</SelectContent>
                </Select>
                {scope.role === "reference" && <Select value={scope.parentId?.toString() ?? ""} onValueChange={value => patch(id, { parentId: Number(value) })}>
                  <SelectTrigger aria-label={t("parent")} className="max-w-full"><SelectValue placeholder={t("parent")} /></SelectTrigger>
                  <SelectContent>{draft.filter(s => s.role === "independent").map(s =>
                    <SelectItem key={s.backendId} value={String(s.backendId)}>{name(s.backendId)}</SelectItem>)}</SelectContent>
                </Select>}
              </div>
              {scope.bindings.map((binding, index) => {
                const update = (changes: Partial<QuotaBinding>) => patch(id, {
                  bindings: scope.bindings.map((b, i) => index === i ? { ...b, ...changes } : b),
                });
                const row = forecasts.find(q => q.backendId === id && q.kind === binding.kind && q.localId === binding.localId);
                return <div key={JSON.stringify([binding.kind, binding.localId])} className="grid min-w-0 gap-2 text-xs sm:grid-cols-[1fr_1fr_6rem_1fr] sm:items-end">
                  <span className="break-all py-1.5 font-medium">{row?.name ?? binding.localId}
                    {row && row.name !== binding.localId && <small className="block text-muted-foreground">{binding.localId}</small>}
                  </span>
                  <label className="min-w-0 space-y-1">{t("alias")}<Input maxLength={128} value={binding.account} onChange={e => update({ account: e.target.value })} /></label>
                  <label className="min-w-0 space-y-1">{t("resetDay")}<Input type="number" min={1} max={31} value={binding.resetDay ?? ""}
                    onChange={e => update({ resetDay: e.target.value ? Number(e.target.value) : null })} /></label>
                  <label className="min-w-0 space-y-1">{t("zone")}<Input required maxLength={80} value={binding.timeZone} onChange={e => update({ timeZone: e.target.value })} /></label>
                </div>;
              })}
            </fieldset>;
          })}
          <p className="text-sm">{t("preview", { names: preview.ids.map(name).join(" + ") })}</p>
          {preview.unverified && <p className="text-xs text-muted-foreground">{t("overlap")}</p>}
          {save.isError && <p role="alert" className="text-sm text-destructive">{t(save.error instanceof ApiError && save.error.status === 409 ? "conflict" : "invalid")}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>{t("cancel")}</Button>
            <Button type="submit" disabled={save.isPending || !dirty.length}>{t("save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
