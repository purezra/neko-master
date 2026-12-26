import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export function StatsQueryError({ title, onRetry }: { title: string; onRetry: () => void }) {
  const t = useTranslations("common");
  const stats = useTranslations("stats");
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-card p-4" role="alert">
      <div className="min-w-0 text-sm">
        <h3 className="font-semibold">{title}</h3>
        <p className="text-muted-foreground">{stats("loadErrorTitle")}</p>
      </div>
      <Button variant="outline" size="sm" onClick={onRetry}>{t("retry")}</Button>
    </div>
  );
}
