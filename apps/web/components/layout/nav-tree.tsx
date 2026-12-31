"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  Activity,
  AppWindow,
  BellRing,
  Cpu,
  Gauge,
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
  activeLeaf,
  leafGroupId,
} from "@/lib/nav-catalog";
import type { TabTarget } from "@/lib/tab-routing";

export const LEAF_ICONS = {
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
  services: AppWindow,
  events: BellRing,
  quality: Gauge,
  system: Cpu,
  export: Download,
} as const;

interface NavTreeProps {
  active: TabTarget;
  onNavigate: (id: string) => void;
  onSearch: () => void;
  compact?: boolean;
}

export function NavTree({ active, onNavigate, onSearch, compact = false }: NavTreeProps) {
  const t = useTranslations("nav");
  const leaf = activeLeaf(active);
  const activeGroup = leafGroupId(leaf);
  const [openGroups, setOpenGroups] = useState<Set<string>>(
    () => new Set(compact ? [activeGroup] : NAV_GROUPS.map(group => group.id)),
  );
  const [previousLeaf, setPreviousLeaf] = useState(leaf);
  if (previousLeaf !== leaf) {
    setPreviousLeaf(leaf);
    if (!openGroups.has(activeGroup)) setOpenGroups(new Set(openGroups).add(activeGroup));
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={onSearch}
        aria-label={t("search.title")}
        className="w-full flex items-center gap-2 px-3 py-2 rounded-lg border bg-card text-sm text-muted-foreground hover:bg-secondary hover:text-foreground">
        <Search className="w-4 h-4 shrink-0" />
        <span className="flex-1 text-left">{t("search.shortcut")}</span>
        <kbd className="hidden lg:inline text-xs font-medium text-muted-foreground border border-border/60 rounded px-1.5 py-0.5">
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
              className="w-full flex items-center gap-2 px-2 py-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground">
              <ChevronDown className={cn("w-3.5 h-3.5 transition-transform", !open && "-rotate-90")} />
              {t(`groups.${group.id}`)}
            </button>
            {open && (
              <div className="space-y-0.5">
                {group.leaves.map((leafId) => {
                  const Icon = LEAF_ICONS[leafId];
                  const selected = isLeafActive(leafId, active);
                  return (
                    <button
                      key={`${group.id}-${leafId}`}
                      type="button"
                      aria-current={selected ? "page" : undefined}
                      onClick={() => onNavigate(leafId)}
                      className={cn(
                        "w-full flex items-center gap-3 px-3 min-h-11 lg:min-h-9 lg:py-1.5 rounded-lg text-sm font-medium transition-colors text-left",
                        selected
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                      )}>
                      <Icon className="w-4 h-4 shrink-0" />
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
