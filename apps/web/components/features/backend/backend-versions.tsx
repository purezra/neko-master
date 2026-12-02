"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api";

export const backendVersionKey = (id: number) => ["backend-versions", id] as const;

export function BackendVersions({ id, updatedAt }: { id: number; updatedAt: string }) {
  const t = useTranslations("backend");
  const { data, isPending } = useQuery({
    queryKey: [...backendVersionKey(id), updatedAt],
    queryFn: () => api.getBackendVersions(id),
    staleTime: 30_000,
    retry: false,
  });
  const versions = data?.versions ?? [];

  if (versions.length === 0) {
    return <p className="mt-1 text-xs text-muted-foreground">{t(isPending ? "versionLoading" : "versionUnavailable")}</p>;
  }

  return (
    <ul aria-label={t("versions")} className="mt-2 flex flex-wrap gap-1.5">
      {versions.map(entry => (
        <li
          key={entry.component}
          className="rounded-md border border-border bg-background/60 px-1.5 py-0.5 text-xs text-muted-foreground"
          title={t(entry.source === "live" ? "versionLive" : "versionRecorded")}
        >
          <span>{entry.component}</span>{" "}
          <span className="break-all font-mono text-foreground">{entry.version}</span>
          {entry.source === "recorded" && <span className="ml-1">{t("versionRecordedBadge")}</span>}
        </li>
      ))}
    </ul>
  );
}
