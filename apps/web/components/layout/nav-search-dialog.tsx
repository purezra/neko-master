"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Clock, Search } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { leafGroupId, type NavLeafId } from "@/lib/nav-catalog";
import { filterNavLeaves, readNavHistory, rememberNavLeaf } from "@/lib/nav-search";

interface NavSearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate: (id: string) => void;
}

export function NavSearchDialog({ open, onOpenChange, onNavigate }: NavSearchDialogProps) {
  const t = useTranslations("nav");
  const [query, setQuery] = useState("");
  const [history, setHistory] = useState<NavLeafId[]>([]);
  const [cursor, setCursor] = useState(0);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setCursor(0);
    setHistory(readNavHistory());
  }, [open]);

  const results = useMemo(() => filterNavLeaves(query), [query]);
  const items = query.trim() ? results : history;

  useEffect(() => {
    setCursor(0);
  }, [query]);

  const choose = (id: string) => {
    setHistory(rememberNavLeaf(id));
    onNavigate(id);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-3 p-4 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("search.title")}</DialogTitle>
          <DialogDescription>{t("search.description")}</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            autoFocus
            value={query}
            placeholder={t("search.placeholder")}
            className="pl-9"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setCursor((index) => (items.length === 0 ? 0 : (index + 1) % items.length));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setCursor((index) => (items.length === 0 ? 0 : (index - 1 + items.length) % items.length));
              } else if (event.key === "Enter" && items[cursor]) {
                event.preventDefault();
                choose(items[cursor]);
              }
            }}
          />
        </div>
        <div className="max-h-72 overflow-y-auto">
          {items.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">
              {query.trim() ? t("search.empty") : t("search.noHistory")}
            </p>
          ) : (
            <ul className="space-y-0.5">
              {!query.trim() && (
                <li className="px-2 py-1 text-xs text-muted-foreground flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  {t("search.recent")}
                </li>
              )}
              {items.map((id, index) => (
                <li key={id}>
                  <button
                    type="button"
                    onMouseEnter={() => setCursor(index)}
                    onClick={() => choose(id)}
                    className={cn(
                      "w-full flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm text-left",
                      index === cursor ? "bg-secondary text-foreground" : "text-muted-foreground hover:bg-secondary/70",
                    )}>
                    <span className="font-medium">{t(`leaves.${id}`)}</span>
                    <span className="text-xs text-muted-foreground">{t(`groups.${leafGroupId(id)}`)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
