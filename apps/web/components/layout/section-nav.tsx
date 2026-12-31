"use client";

import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { NAV_GROUPS, activeLeaf, leafGroupId } from "@/lib/nav-catalog";
import type { TabTarget } from "@/lib/tab-routing";
import type { DeviceViewId } from "@/lib/types/dashboard";
import { cn } from "@/lib/utils";
import { LEAF_ICONS } from "./nav-tree";

interface SectionNavProps {
  active: TabTarget;
  onNavigate: (id: string) => void;
  onDeviceChange: (view: DeviceViewId) => void;
}

/** Same path and sibling controls for single-backend and combined views. */
export function SectionNav({ active, onNavigate, onDeviceChange }: SectionNavProps) {
  const t = useTranslations("nav");
  const devices = useTranslations("deviceDetails");
  const leaf = activeLeaf(active);
  const group = leafGroupId(leaf);
  const Icon = LEAF_ICONS[leaf];
  const siblings = NAV_GROUPS.find(item => item.id === group)!.leaves;
  const views = leaf === "devices"
    ? (["overview", "details"] as const).map(id => ({
        id, label: devices(`${id}Tab`), selected: id === active.device, choose: () => onDeviceChange(id),
      }))
    : group === "workspace" ? [] : siblings.map(id => ({
        id, label: t(`leaves.${id}`), selected: id === leaf, choose: () => onNavigate(id),
      }));

  return (
    <nav aria-label={t("location")} className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 sm:mb-5">
      <div className="flex min-w-0 items-center gap-1.5">
        <DropdownMenu>
          <DropdownMenuTrigger className="flex min-h-9 shrink-0 items-center gap-1 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            {t(`groups.${group}`)} <ChevronDown className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-[min(70dvh,var(--radix-dropdown-menu-content-available-height))] min-w-56 overflow-y-auto">
            {NAV_GROUPS.map(item => (
              <DropdownMenuGroup key={item.id}>
                <DropdownMenuLabel className="text-xs text-muted-foreground">{t(`groups.${item.id}`)}</DropdownMenuLabel>
                {item.leaves.map(id => {
                  const LeafIcon = LEAF_ICONS[id];
                  return (
                    <DropdownMenuItem key={id} className="min-h-10" onSelect={() => onNavigate(id)}>
                      <LeafIcon className="size-4" />
                      {t(`leaves.${id}`)}
                      {id === leaf && <Check className="ml-auto size-4" />}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuGroup>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="flex min-w-0 items-center gap-2 text-lg font-semibold tracking-tight">
          <Icon className="size-5 shrink-0 text-primary" />
          {t(`leaves.${leaf}`)}
        </h2>
      </div>
      {views.length > 0 && (
        <div className="flex w-full min-w-0 flex-wrap items-stretch rounded-xl border bg-card p-1 shadow-xs sm:w-auto">
          {views.map(view => (
            <button key={view.id} type="button" aria-current={view.selected ? "page" : undefined}
              onClick={view.choose}
              className={cn(
                views.length > 4 && "basis-1/3 sm:basis-auto",
                "min-h-10 flex-auto rounded-lg px-2 py-1.5 text-sm font-medium leading-snug transition-colors focus-visible:ring-2 focus-visible:ring-ring sm:px-4 lg:min-h-8",
                view.selected ? "bg-primary text-primary-foreground shadow-xs" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
              )}>
              {view.label}
            </button>
          ))}
        </div>
      )}
    </nav>
  );
}
