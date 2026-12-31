"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api";
import { telemetryKeys } from "@/lib/stats-query-keys";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function TelemetryBindingForm({ id }: { id: number }) {
  const t = useTranslations("telemetry");
  const cache = useQueryClient();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: telemetryKeys.binding(id),
    queryFn: ({ signal }) => api.getTelemetryBinding(id, signal),
  });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [credentials, setCredentials] = useState("");
  const binding = data?.binding;
  async function save(form: FormData) {
    const field = (name: string) => String(form.get(name) || "").trim();
    const split = (name: string) => field(name).split(",").map(s => s.trim()).filter(Boolean);
    const capacity = (name: string) => field(name) ? Number(field(name)) * 1e6 : undefined;
    setFailed(false);
    setBusy(true);
    try {
      if (binding) {
        await api.revokeTelemetry(id, binding.bindingRevision);
        setCredentials("");
        setConfirm(false);
      } else {
        const names = split("interfaces");
        const { binding: issued, token } = await api.bindTelemetry({
          backendId: id, agentId: field("agentId"), targets: split("targets"),
          location: form.has("router") ? "router" : "host",
          interfaces: names.map(name => ({
            name, downloadBps: capacity("down"), uploadBps: capacity("up"),
          })),
        });
        setCredentials(JSON.stringify({
          backendId: id, agentId: issued.agentId, bindingRevision: issued.bindingRevision,
          interfaces: names, token, targets: [],
        }, null, 2));
      }
      await cache.invalidateQueries({ queryKey: telemetryKeys.all(id) });
    } catch {
      setFailed(true);
      await refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded-xl border px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium">{t("binding")}</summary>
      {isLoading ? <p>{t("loading")}</p> : isError ?
        <Button variant="ghost" onClick={() => refetch()}>{t("retry")}</Button> :
        <form className="mt-4 space-y-3" onSubmit={event => {
          event.preventDefault();
          if (binding && !confirm) { setConfirm(true); return; }
          void save(new FormData(event.currentTarget));
        }}>
          {binding ? (
            <p className="break-all">{binding.agentId} · {t(binding.location)} · {binding.interfaces.map(i => i.name).join(", ")}</p>
          ) : (
            <>
              <p className="text-muted-foreground">{t("bindHint")}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label>{t("agent")}<Input required pattern="[a-zA-Z0-9_.\-]{1,64}" name="agentId" /></label>
                <label>{t("interfaces")}<Input required name="interfaces" /></label>
                <label>{t("downMbps")}<Input type="number" min="0.001" step="0.001" name="down" /></label>
                <label>{t("upMbps")}<Input type="number" min="0.001" step="0.001" name="up" /></label>
                <label>{t("targets")}<Input name="targets" /></label>
              </div>
              <label className="flex items-start gap-2"><input className="mt-1" type="checkbox" name="router" />{t("confirmRouter")}</label>
            </>
          )}
          <Button disabled={busy} size="sm" variant={binding ? "destructive" : "default"}>
            {binding ? t(confirm ? "confirmRevoke" : "revoke") : t("create")}
          </Button>
          {confirm && <Button type="button" size="sm" variant="ghost" onClick={() => setConfirm(false)}>{t("cancel")}</Button>}
        </form>}
      {failed && <p className="text-destructive" role="alert">{t("saveError")}</p>}
      {credentials && (
        <div className="mt-3 space-y-2">
          <p>{t("secret")}</p>
          <textarea aria-label={t("binding")} className="w-full rounded border bg-muted p-2 font-mono text-xs" rows={9}
            readOnly value={credentials} onFocus={e => e.currentTarget.select()} />
          <Button variant="outline" onClick={() => setCredentials("")}>{t("dismiss")}</Button>
        </div>
      )}
    </details>
  );
}
