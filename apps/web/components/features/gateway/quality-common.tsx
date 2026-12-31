"use client";

import { useCallback, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { TimeRange } from "@/lib/api";

export interface QualityProps {
  backendId?: number;
  timeRange: TimeRange;
  autoRefresh: boolean;
}

export function useQualityWindow(autoRefresh: boolean) {
  const [visible, setVisible] = useState(true);
  const ref = useCallback((node: HTMLDivElement | null) => {
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, refetchInterval: autoRefresh && visible ? 30_000 : false as const };
}

export function useQualityFormat() {
  const locale = useLocale();
  const t = useTranslations("quality");
  const dates = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const percentages = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  return {
    date: (at: string | null) => at ? dates.format(new Date(at)) : "—",
    percent: (value: number | null) => value === null ? "—" : percentages.format(value),
    ms: (value: number | null) => value === null ? "—" : t("ms", { value: Math.round(value * 10) / 10 }),
  };
}

export function QualityState({ retry, empty }: { retry?: () => void; empty?: string }) {
  const t = useTranslations("quality");
  return <Card className="items-center px-4 text-center text-sm text-muted-foreground" role="status">
    {retry ? <>{t("error")}<Button variant="outline" size="sm" onClick={retry}>{t("retry")}</Button></> :
      empty ?? <><span className="sr-only">{t("loading")}</span><div className="h-20 w-full rounded-lg bg-muted motion-safe:animate-pulse" /></>}
  </Card>;
}
