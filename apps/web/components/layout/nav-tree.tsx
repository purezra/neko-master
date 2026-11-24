"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Activity,
  ChevronDown,
  Download,
  GitCompareArrows,
  Globe,
  HeartPulse,
  LayoutDashboard,
  Map,
  Network,
  Route,
  Search,
  Server,
  ShieldAlert,
  Smartphone,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  NAV_GROUPS,
  isLeafActive,
  type NavLeafId,
} from "@/lib/nav-catalog";
import type { TabTarget } from "@/lib/tab-routing";

const LEAF_ICONS = {
  overview: LayoutDashboard,
  domains: Globe,
  devices: Smartphone,
  rules: Route,
  errors: ShieldAlert,
  ip: Network,
  regions: Map,
  comparison: GitCompareArrows,
  proxies: Server,
  health: HeartPulse,
  diagnostics: Activity,
  export: Download,
} as const;

interface NavTreeProps {
  active: TabTarget;
  onNavigate: (id: string) => void;
  onSearch: () => void;
}

export function NavTree({ active, onNavigate, onSearch }: NavTreeProps) {
  const t = useTranslations("nav");
  const [openGroups, setOpenGroups] = useState<Set<string>>(
    () => new Set(NAV_GROUPS.map((group) => group.id)),
  );

  useEffect(() => {
    setOpenGroups((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const group of NAV_GROUPS) {
        if (!next.has(group.id) && group.leaves.some((id) => isLeafActive(id, active))) {
          next.add(group.id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [active]);

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={onSearch}
        className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm text-muted-foreground hover:bg-secondary hover:text-foreground">
        <Search className="w-4 h-4" />
        <span className="flex-1 text-left">{t("search.shortcut")}</span>
        <kbd className="hidden lg:inline text-[10px] font-medium text-muted-foreground/70 border border-border/60 rounded px-1.5 py-0.5">
          Ctrl K
        </kbd>
      </button>
      {NAV_GROUPS.map((group) => {
        const open = openGroups.has(group.id);
        return (
          <div key={group.id}>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => {
                setOpenGroups((prev) => {
                  const next = new Set(prev);
                  if (next.has(group.id)) next.delete(group.id);
                  else next.add(group.id);
                  return next;
                });
              }}
              className="w-full flex items-center gap-2 px-4 py-2 text-xs font-medium text-muted-foreground/80 hover:text-foreground">
              <ChevronDown className={cn("w-3.5 h-3.5 transition-transform", !open && "-rotate-90")} />
              {t(`groups.${group.id}`)}
            </button>
            {open && (
              <div className="space-y-0.5">
                {group.leaves.map((id) => {
                  const leafId = id as NavLeafId;
                  const Icon = LEAF_ICONS[leafId];
                  const selected = isLeafActive(leafId, active);
                  return (
                    <button
                      key={`${group.id}-${leafId}`}
                      type="button"
                      onClick={() => onNavigate(leafId)}
                      className={cn(
                        "w-full flex items-center gap-3 pl-8 pr-4 py-2 rounded-xl text-sm font-medium transition-all",
                        selected
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                      )}>
                      <Icon className="w-4 h-4" />
                      {t(`leaves.${leafId}`)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
