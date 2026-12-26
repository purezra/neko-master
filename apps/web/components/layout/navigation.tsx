"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import Image from "next/image";
import { LOGO_URL } from "@/lib/project-info";
import { Info, Menu, Settings, ShieldAlert, Smartphone, Globe, LayoutDashboard, Activity } from "lucide-react";
import { cn } from "@/lib/utils";
import { NavTree } from "./nav-tree";
import { NavSearchDialog } from "./nav-search-dialog";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import type { FlowView, GatewayView, RoutingView, TabId } from "@/lib/types/dashboard";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useVersionCheck } from "@/hooks/use-version-check";
import { usePWAInstall } from "@/hooks/use-pwa-install";
import { useAuthState } from "@/lib/auth-queries"; // Added

interface NavigationProps {
  activeTab: TabId;
  flowView?: FlowView;
  routingView?: RoutingView;
  gatewayView?: GatewayView;
  onTabChange: (tab: string) => void;
  /** Dialogs are owned by the dashboard page — only one mount per app. */
  onOpenSettings: () => void;
  onOpenAbout: () => void;
  backendStatus?: "healthy" | "unhealthy" | "unknown";
}

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || "0.0.0";

const MOBILE_PINS = [
  { id: "overview", icon: LayoutDashboard },
  { id: "flow", icon: Globe },
  { id: "devices", icon: Smartphone },
  { id: "gateway", icon: Activity },
] as const;

export function Navigation({
  activeTab,
  flowView,
  routingView,
  gatewayView,
  onTabChange,
  onOpenSettings,
  onOpenAbout,
  backendStatus = "unknown",
}: NavigationProps) {
  const t = useTranslations("nav");

  const { data: authState } = useAuthState(); // Added
  const isShowcase = authState?.showcaseMode ?? false; // Added

  const headerT = useTranslations("header");
  const backendT = useTranslations("backend");
  const aboutT = useTranslations("about");
  const dashboardT = useTranslations("dashboard");
  const { hasUpdate } =
    useVersionCheck(APP_VERSION);
  const { canInstall, promptInstall } = usePWAInstall();
  const pwaT = useTranslations("pwa");
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const active = useMemo(
    () => ({ tab: activeTab, flow: flowView, routing: routingView, gateway: gatewayView }),
    [activeTab, flowView, routingView, gatewayView],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const statusClass =
    backendStatus === "healthy"
      ? "bg-emerald-500"
      : backendStatus === "unhealthy"
        ? "bg-rose-500"
        : "bg-amber-500";

  const statusPingClass =
    backendStatus === "healthy"
      ? "bg-emerald-400/70"
      : backendStatus === "unhealthy"
        ? "bg-rose-400/70"
        : "bg-amber-400/70";

  const statusText =
    backendStatus === "healthy"
      ? dashboardT("backendHealthy")
      : backendStatus === "unhealthy"
        ? dashboardT("backendUnavailable")
        : dashboardT("backendStatusUnknown");
  const isBackendUnhealthy = backendStatus === "unhealthy";
  const statusDotSizeClass = isBackendUnhealthy ? "h-3 w-3" : "h-2.5 w-2.5";
  const statusPingAnimationClass = isBackendUnhealthy
    ? "animate-ping [animation-duration:700ms]"
    : "animate-ping [animation-duration:2s]";

  return (
    <>
      {/* Desktop Navigation - Sidebar */}
      <aside className="hidden lg:flex flex-col w-56 2xl:w-60 shrink-0 h-dvh sticky top-0 border-r border-border bg-sidebar">
        {/* Logo */}
        <div className="flex items-center gap-2.5 p-4 border-b border-border">
          <div className="w-10 h-10 rounded-xl shrink-0 flex items-center justify-center overflow-hidden hover:opacity-80">
            <Image
              src={LOGO_URL}
              alt={headerT("title")}
              width={40}
              height={40}
              loading="eager"
              className="w-full h-full object-cover"
            />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-bold text-lg leading-tight whitespace-nowrap">
                {headerT("title")}
              </h1>
              <TooltipProvider delayDuration={200}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      className={cn(
                        "relative inline-flex shrink-0",
                        statusDotSizeClass,
                      )}
                      aria-label={statusText}
                      role="status">
                      <span
                        className={cn(
                          "absolute inline-flex h-full w-full rounded-full",
                          statusPingClass,
                          statusPingAnimationClass,
                        )}
                      />
                      {isBackendUnhealthy && (
                        <span
                          className={cn(
                            "absolute inline-flex h-full w-full rounded-full animate-ping [animation-duration:700ms] [animation-delay:140ms]",
                            statusPingClass,
                          )}
                        />
                      )}
                      <span
                        className={cn(
                          "relative inline-flex rounded-full shadow-[0_0_0_3px_rgba(255,255,255,0.06)]",
                          statusClass,
                          statusDotSizeClass,
                        )}
                      />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">
                    <p>{statusText}</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
            <p className="text-xs leading-4 text-muted-foreground mt-0.5">
              {headerT("subtitle")}
            </p>
          </div>
        </div>

        {/* Showcase Mode Indicator */}
        {isShowcase && (
          <div className="px-4 pt-4 pb-2">
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/20 transition-all hover:bg-amber-500/15">
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                {t("showcaseMode")}
              </span>
            </div>
          </div>
        )}

        {/* Nav Items */}
        <nav className="flex-1 min-h-0 overflow-y-auto p-3">
          <NavTree
            active={active}
            onNavigate={onTabChange}
            onSearch={() => setSearchOpen(true)}
          />
        </nav>

        {/* PWA Install Prompt */}
        {canInstall && (
          <div className="px-4 pb-3">
            <TooltipProvider delayDuration={300}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    onClick={promptInstall}
                    className="group w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-medium transition-all bg-gradient-to-r from-primary/8 to-primary/4 hover:from-primary/14 hover:to-primary/8 border border-primary/15 hover:border-primary/30">
                    <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-primary/10 group-hover:bg-primary/15 transition-colors">
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 16 16"
                        fill="none"
                        className="text-primary">
                        <path
                          d="M8 1.5v8m0 0L5 6.5m3 3 3-3"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>
                    <span className="text-primary/90">
                      {pwaT("installApp")}
                    </span>
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" className="max-w-[200px]">
                  <p className="text-xs">{pwaT("tooltip")}</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        )}

        {/* Bottom Actions */}
        <div className="p-3 border-t border-border space-y-1">
          <button
            onClick={onOpenAbout}
            className={cn(
              "w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-all relative",
              "text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}>
            <Info className="w-5 h-5" />
            {aboutT("title")}
            {hasUpdate && (
              <span className="ml-auto flex items-center gap-1.5 text-xs font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 px-2 py-0.5 rounded-full">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500" />
                </span>
                {aboutT("newVersion")}
              </span>
            )}
          </button>
          <button
            onClick={onOpenSettings}
            className={cn(
              "w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-all",
              "text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}>
            <Settings className="w-5 h-5" />
            {backendT("title")}
          </button>
        </div>
      </aside>

      {/* Mobile Bottom Navigation */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-50 border-t border-border bg-popover pb-[env(safe-area-inset-bottom)]">
        <div className="h-16">
          <div className="flex items-center h-full w-full px-1">
            {MOBILE_PINS.map((item) => {
              const Icon = item.icon;
              const isActive = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => onTabChange(item.id)}
                  className={cn(
                    "flex-1 min-w-0 flex flex-col items-center justify-center gap-1 px-1 py-2 rounded-lg transition-all",
                    isActive ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground",
                  )}>
                  <Icon className="w-5 h-5 shrink-0" />
                  <span className="max-w-full truncate text-xs">
                    {t(item.id)}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-expanded={mobileMenuOpen}
              className={cn("flex-1 min-w-0 flex flex-col items-center justify-center gap-1 px-1 py-2 rounded-lg",
                MOBILE_PINS.some(item => item.id === activeTab) ? "text-muted-foreground" : "bg-primary/10 font-medium text-primary")}>
              <Menu className="w-5 h-5 shrink-0" />
              <span className="max-w-full truncate text-xs">{t("more")}</span>
            </button>
          </div>
        </div>
      </nav>

      <Drawer open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <DrawerContent className="max-h-[85dvh]">
          <DrawerHeader>
            <DrawerTitle>{t("more")}</DrawerTitle>
            <DrawerDescription className="sr-only">{t("more")}</DrawerDescription>
          </DrawerHeader>
          <div className="min-h-0 overflow-y-auto overscroll-contain px-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            <NavTree
              compact
              active={active}
              onNavigate={(id) => {
                setMobileMenuOpen(false);
                onTabChange(id);
              }}
              onSearch={() => {
                setMobileMenuOpen(false);
                setSearchOpen(true);
              }}
            />
            <div className="mt-3 grid grid-cols-2 border-t pt-2">
              <button className="flex min-h-11 items-center justify-center gap-2 text-sm" onClick={() => { setMobileMenuOpen(false); onOpenSettings(); }}>
                <Settings className="size-4" />{backendT("title")}
              </button>
              <button className="flex min-h-11 items-center justify-center gap-2 text-sm" onClick={() => { setMobileMenuOpen(false); onOpenAbout(); }}>
                <Info className="size-4" />{aboutT("title")}
              </button>
            </div>
          </div>
        </DrawerContent>
      </Drawer>

      <NavSearchDialog
        key={searchOpen ? "open" : "closed"}
        open={searchOpen}
        onOpenChange={setSearchOpen}
        onNavigate={onTabChange}
      />
    </>
  );
}
