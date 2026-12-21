"use client";

import React from "react";
import {
  Server,
  Radio,
  RefreshCw,
  ChevronDown,
  AlertTriangle,
  Settings,
  Globe,
  Moon,
  Sun,
  Monitor,
  Palette,
  MoreVertical,
  Info,
  LogOut,
  ShieldAlert,
} from "lucide-react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Switch } from "@/components/ui/switch";
import { TimeRangePicker, LanguageSwitcher, ThemeToggle, ClientOnly } from "@/components/common";
import { cn } from "@/lib/utils";
import {
  getThemePaletteLabelKey,
  THEME_PALETTES,
} from "@/lib/theme-palettes";
import { LOGO_URL } from "@/lib/project-info";
import type { TimeRange } from "@/lib/api";
import type { BackendSelection } from "@/lib/backend-selection";
import type { BackendStatus, TabId, TimePreset } from "@/lib/types/dashboard";

interface BackendHealth {
  status: 'healthy' | 'unhealthy' | 'unknown';
  lastChecked: number;
  message?: string;
  latency?: number;
}

interface Backend {
  id: number;
  name: string;
  is_active: boolean;
  listening: boolean;
  health?: BackendHealth;
}

import { useAuth } from "@/lib/auth";
import { useAuthState } from "@/lib/auth-queries"; // Added
import { useTranslations } from "next-intl"; // Added

interface HeaderProps {
  // Backend data
  backends: Backend[];
  activeBackend: Backend | null;
  listeningBackends: Backend[];
  selectedBackends: Backend[];
  backendStatus: BackendStatus;
  backendStatusHint: string | null;

  // Time range
  timeRange: TimeRange;
  onTimeRangeChange: (range: TimeRange, preset: TimePreset) => void;

  // Auto refresh
  autoRefresh: boolean;
  autoRefreshTick: number;
  onAutoRefreshToggle: () => void;

  // Actions
  onBackendSelectionChange: (selection: BackendSelection) => void;
  onOpenBackendDialog: () => void;
  onRefresh: () => void;
  onOpenAboutDialog: () => void;

  // Theme
  theme: string | undefined;
  onThemeChange: (theme: string) => void;

  // Locale/Router
  locale: string;
  pathname: string;
  onNavigate: (path: string) => void;

  // Active tab (to conditionally show time picker)
  activeTab?: TabId;

  // Loading states
  isLoading: boolean;
  isTransitioning?: boolean;

  // Translations
  backendT: (key: string) => string;
  dashboardT: (key: string) => string;
}

export function Header({
  backends,
  activeBackend,
  listeningBackends,
  selectedBackends,
  backendStatus,
  backendStatusHint,
  timeRange,
  onTimeRangeChange,
  autoRefresh,
  autoRefreshTick,
  onAutoRefreshToggle,
  onBackendSelectionChange,
  onOpenBackendDialog,
  onRefresh,
  onOpenAboutDialog,
  theme,
  onThemeChange,
  locale,
  pathname,
  onNavigate,
  isLoading,
  isTransitioning,
  backendT,
  dashboardT,
}: HeaderProps) {
  const showTimeRangePicker = true; // All tabs use the global time range picker
  const { logout, authState } = useAuth();
  const { data: authQueryState } = useAuthState(); // Added
  const isShowcase = authQueryState?.showcaseMode ?? false; // Added
  const navT = useTranslations("nav"); // Added
  const settingsT = useTranslations("settings");
  const themeT = useTranslations("theme");
  const aboutT = useTranslations("about");
  const selectedIds = selectedBackends.map(backend => backend.id);
  const stoppedBackends = backends.filter(backend => !backend.listening);
  const selectableBackends = [...listeningBackends, ...stoppedBackends];
  const selectedLiveCount = listeningBackends.filter(backend => selectedIds.includes(backend.id)).length;
  const allSelected = listeningBackends.length > 0 && selectedLiveCount === listeningBackends.length && selectedLiveCount === selectedIds.length;

  const [progressTail, setProgressTail] = React.useState(false);
  const showProgress = !!isTransitioning || progressTail;
  const [previousTransition, setPreviousTransition] = React.useState(isTransitioning);
  if (previousTransition !== isTransitioning) {
    setPreviousTransition(isTransitioning);
    if (isTransitioning) setProgressTail(true);
  }

  React.useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;
    if (!isTransitioning) {
      // Add a small delay before hiding to let the animation play out a bit
      // and prevent it from flashing too quickly
      timeout = setTimeout(() => {
        setProgressTail(false);
      }, 800);
    }
    return () => clearTimeout(timeout);
  }, [isTransitioning]);

  return (
    <header className="sticky top-0 z-40 border-b border-border/40 bg-background/80 backdrop-blur-md">
      <div className="flex items-center justify-between h-14 px-4 lg:px-6">
        <div className="flex items-center gap-3">
          {/* Mobile: Logo */}
          <div className="flex items-center gap-2">
            <div className="lg:hidden w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center overflow-hidden">
              <Image
                src={LOGO_URL}
                alt={aboutT("projectName")}
                width={32}
                height={32}
                loading="eager"
                className="w-full h-full object-cover"
              />
            </div>
          </div>

          {/* Backend Selector */}
          {selectableBackends.length > 0 && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="gap-1 px-2 sm:px-3"
                >
                  <Server className="w-4 h-4" />
                  <span className="max-w-[100px] sm:max-w-[180px] truncate">
                    {selectedBackends.length > 1 ? backendT("combinedView") : activeBackend?.name || backendT("selectBackend")}
                  </span>
                  {selectedBackends.length > 1 && <span className="tabular-nums text-muted-foreground">{selectedBackends.length}</span>}
                  <ChevronDown className="w-3 h-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                <DropdownMenuLabel>{backendT("viewBackends")}</DropdownMenuLabel>
                {listeningBackends.length > 1 && (
                  <DropdownMenuCheckboxItem
                    checked={allSelected}
                    onSelect={event => event.preventDefault()}
                    onCheckedChange={checked => {
                      if (checked) onBackendSelectionChange("all");
                      else if (listeningBackends[0]) onBackendSelectionChange([listeningBackends[0].id]);
                    }}
                  >
                    {backendT("selectAllListening")}
                  </DropdownMenuCheckboxItem>
                )}
                {listeningBackends.length > 0 && (
                  <>
                    <DropdownMenuSeparator />
                    {listeningBackends.map(backend => (
                      <DropdownMenuCheckboxItem
                        key={backend.id}
                        checked={selectedIds.includes(backend.id)}
                        onSelect={event => event.preventDefault()}
                        onCheckedChange={checked => {
                          const next = checked ? [...selectedIds, backend.id] : selectedIds.filter(id => id !== backend.id);
                          if (next.length) onBackendSelectionChange(next);
                        }}
                      >
                        <span className="flex-1 truncate">{backend.name}</span>
                        {backend.health?.status === "unhealthy" && (
                          <AlertTriangle className="size-3 text-destructive" aria-label={backendT("unhealthy")} />
                        )}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </>
                )}
                {stoppedBackends.length > 0 && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
                      {backendT("notCollecting")}
                    </DropdownMenuLabel>
                    {stoppedBackends.map(backend => (
                      <DropdownMenuCheckboxItem
                        key={backend.id}
                        checked={selectedIds.includes(backend.id)}
                        onSelect={event => event.preventDefault()}
                        onCheckedChange={checked => {
                          const next = checked ? [...selectedIds, backend.id] : selectedIds.filter(id => id !== backend.id);
                          if (next.length) onBackendSelectionChange(next);
                        }}
                        className="text-muted-foreground"
                      >
                        <span className="flex-1 truncate">{backend.name}</span>
                      </DropdownMenuCheckboxItem>
                    ))}
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onOpenBackendDialog}>
                  <Settings className="w-4 h-4 mr-2" />
                  {backendT("manageBackends")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {/* Interactive Listening Router Pills */}
          {listeningBackends.length > 0 && (
            <TooltipProvider delayDuration={150}>
            <div className="hidden md:flex items-center gap-1.5">
              {listeningBackends.length > 1 && (
                <button
                  type="button"
                  onClick={() => onBackendSelectionChange("all")}
                  aria-pressed={allSelected}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 h-6 text-[11px] font-medium transition-colors cursor-pointer",
                    allSelected
                      ? "border-primary/40 bg-primary/10 text-primary dark:bg-primary/20"
                      : "border-border text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  {backendT("combinedView")}
                  <span className="tabular-nums opacity-75">({listeningBackends.length})</span>
                </button>
              )}
              {listeningBackends.slice(0, 4).map((backend) => {
                const healthStatus = backend.health?.status;
                const status = healthStatus || "unknown";
                const isSelected = selectedIds.includes(backend.id);
                const isSolo = isSelected && selectedIds.length === 1;
                const dotClasses = {
                  healthy: "text-emerald-500 dark:text-emerald-400",
                  unhealthy: "text-red-500 dark:text-red-400",
                  unknown: "text-muted-foreground",
                };
                const tooltipText = backend.health?.message ||
                  (status === "healthy" ? "Connected" : status === "unhealthy" ? "Connection failed" : "Checking...");

                return (
                  <Tooltip key={backend.id}>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={() => {
                          if (isSolo && listeningBackends.length > 1) {
                            onBackendSelectionChange("all");
                          } else {
                            onBackendSelectionChange([backend.id]);
                          }
                        }}
                        aria-pressed={isSelected}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-2.5 h-6 text-[11px] transition-colors cursor-pointer",
                          isSolo
                            ? "border-emerald-500/50 bg-emerald-500/15 font-medium text-emerald-700 dark:text-emerald-300"
                            : isSelected
                              ? "border-emerald-500/30 bg-emerald-50/70 text-emerald-700 hover:bg-emerald-500/15 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25"
                              : "border-border bg-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                        )}
                      >
                        <Radio className={cn("w-2.5 h-2.5 shrink-0", dotClasses[status])} />
                        <span className="max-w-[140px] truncate">{backend.name}</span>
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="text-xs">
                      <div className="flex flex-col gap-0.5">
                        <span className="font-medium">{backend.name}</span>
                        <span className={cn(
                          "text-[10px]",
                          status === "healthy" ? "text-emerald-500" :
                          status === "unhealthy" ? "text-red-500" : "text-muted-foreground"
                        )}>
                          {tooltipText}
                          {backend.health?.latency ? ` (${backend.health.latency}ms)` : ""}
                        </span>
                      </div>
                    </TooltipContent>
                  </Tooltip>
                );
              })}
              {listeningBackends.length > 4 && (
                <Badge variant="outline" className="text-[10px] h-5 px-1.5">
                  +{listeningBackends.length - 4}
                </Badge>
              )}
            </div>
            </TooltipProvider>
          )}
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          {/* Desktop: Compact auto-refresh toggle */}
          <div className="hidden sm:flex items-center mr-1">
            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={onAutoRefreshToggle}
                    aria-label={
                      autoRefresh
                        ? dashboardT("autoRefresh")
                        : dashboardT("paused")
                    }
                    className={cn(
                      "h-9 w-9 rounded-full transition-colors",
                      autoRefresh
                        ? "text-emerald-600 hover:bg-emerald-500/10"
                        : "text-muted-foreground hover:bg-muted"
                    )}
                  >
                    <RefreshCw
                      className={cn(
                        "w-4 h-4",
                        autoRefresh && "text-emerald-500"
                      )}
                      style={
                        autoRefresh
                          ? {
                              transform: `rotate(${autoRefreshTick * 360}deg)`,
                              transition: "transform 650ms linear",
                            }
                          : undefined
                      }
                    />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  <p className="font-medium">
                    {autoRefresh
                      ? dashboardT("autoRefresh")
                      : dashboardT("paused")}
                  </p>
                  <p className="opacity-80">
                    {autoRefresh
                      ? dashboardT("clickToPause")
                      : dashboardT("clickToResume")}
                  </p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>

          {/* Desktop: Language & Theme */}
          <div className="hidden sm:flex items-center gap-1">
            {showTimeRangePicker && (
              <ClientOnly fallback={<div className="h-9 w-[152px] bg-secondary/45 rounded-xl" />}>
                <TimeRangePicker
                  value={timeRange}
                  onChange={onTimeRangeChange}
                  showcaseMode={isShowcase}
                />
              </ClientOnly>
            )}
            <LanguageSwitcher />

            <ThemeToggle />
            {authState?.enabled && (
              <Button
                variant="ghost"
                size="icon"
                onClick={logout}
                title={dashboardT("logout")}
                className="h-9 w-9 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
              >
                <LogOut className="w-4 h-4" />
              </Button>
            )}
          </div>

          {/* Mobile: Time range picker */}
          {showTimeRangePicker && (
            <div className="sm:hidden">
              <ClientOnly fallback={<div className="h-9 w-[122px] bg-secondary/45 rounded-xl" />}>
                <TimeRangePicker
                  value={timeRange}
                  onChange={onTimeRangeChange}
                  className="w-[122px]"
                  showcaseMode={isShowcase}
                />
              </ClientOnly>
            </div>
          )}



          {/* Mobile: More Options Dropdown */}
          <div className="sm:hidden">
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-9 w-9 relative">
                  {backendStatus === "unhealthy" && (
                    <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-rose-500 animate-ping [animation-duration:900ms]" />
                  )}
                  <MoreVertical className="w-5 h-5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {/* Backend Warning - show when unhealthy */}
                {backendStatus === "unhealthy" && (
                  <>
                    <DropdownMenuLabel className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
                      <AlertTriangle className="w-4 h-4" />
                      {dashboardT("backendUnavailable")}
                    </DropdownMenuLabel>
                    <div className="px-2 py-1.5">
                      <p className="text-xs text-muted-foreground">
                        {backendStatusHint || dashboardT("backendUnavailableHint")}
                      </p>
                    </div>
                    <DropdownMenuSeparator />
                  </>
                )}

                {/* Showcase Mode Indicator */}
                {isShowcase && (
                  <>
                    <DropdownMenuLabel className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
                      <ShieldAlert className="w-4 h-4" />
                      {navT("showcaseMode")}
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                  </>
                )}
                {/* Auto Refresh Toggle */}
                <DropdownMenuLabel className="flex items-center gap-2">
                  <RefreshCw className="w-4 h-4" />
                  {dashboardT("refresh")}
                </DropdownMenuLabel>
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.preventDefault();
                    onAutoRefreshToggle();
                  }}
                >
                  <div className="flex items-center justify-between w-full">
                    <span>
                      {autoRefresh
                        ? dashboardT("autoRefresh")
                        : dashboardT("paused")}
                    </span>
                    <Switch
                      checked={autoRefresh}
                      onCheckedChange={onAutoRefreshToggle}
                      onClick={(event) => event.stopPropagation()}
                      className="data-[state=checked]:bg-emerald-500 ml-2"
                    />
                  </div>
                </DropdownMenuItem>
                <DropdownMenuSeparator />

                {/* Manual Refresh */}
                <DropdownMenuItem onClick={onRefresh} disabled={isLoading}>
                  <RefreshCw className={cn("w-4 h-4 mr-2", isLoading && "animate-spin")} />
                  {dashboardT("refresh")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {/* Theme Selection */}
                <DropdownMenuLabel className="flex items-center gap-2">
                  {theme === "dark" ? (
                    <Moon className="w-4 h-4" />
                  ) : (
                    <Sun className="w-4 h-4" />
                  )}
                  {settingsT("theme")}
                </DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={() => onThemeChange("light")}
                  className={theme === "light" ? "bg-muted" : ""}
                >
                  <Sun className="w-4 h-4 mr-2 text-amber-500" />
                  {themeT("light")} {theme === "light" && "✓"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onThemeChange("dark")}
                  className={theme === "dark" ? "bg-muted" : ""}
                >
                  <Moon className="w-4 h-4 mr-2 text-indigo-500" />
                  {themeT("dark")} {theme === "dark" && "✓"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onThemeChange("system")}
                  className={theme === "system" ? "bg-muted" : ""}
                >
                  <Monitor className="w-4 h-4 mr-2 text-slate-500" />
                  {themeT("system")} {theme === "system" && "✓"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />

                {/* Color Palettes */}
                <DropdownMenuLabel className="flex items-center gap-2">
                  <Palette className="w-4 h-4" />
                  {themeT("palettes.title")}
                </DropdownMenuLabel>
                {THEME_PALETTES.map((item) => (
                  <DropdownMenuItem
                    key={item.id}
                    onClick={() => onThemeChange(item.id)}
                    className={theme === item.id ? "bg-muted" : ""}
                  >
                    <span className="flex shrink-0 -space-x-1 mr-2">
                      <span
                        className="h-3.5 w-3.5 rounded-full border border-black/10 dark:border-white/20"
                        style={{ backgroundColor: item.colors.base }}
                      />
                      <span
                        className="h-3.5 w-3.5 rounded-full border border-black/10 dark:border-white/20"
                        style={{ backgroundColor: item.colors[item.accent] }}
                      />
                    </span>
                    {themeT(getThemePaletteLabelKey(item.id))}
                    <span className="ml-auto text-[10px] uppercase text-muted-foreground">
                      {item.mode === "dark"
                        ? themeT("modeDark")
                        : themeT("modeLight")}
                    </span>
                    {theme === item.id && "✓"}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />

                {/* Language Selection */}
                <DropdownMenuLabel className="flex items-center gap-2">
                  <Globe className="w-4 h-4" />
                  {settingsT("language")}
                </DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={() => {
                    if (locale === "en") return;
                    const localePrefix = new RegExp(`^/${locale}(?=/|$)`);
                    const newPathname = localePrefix.test(pathname)
                      ? pathname.replace(localePrefix, "/en")
                      : `/en${pathname.startsWith("/") ? pathname : `/${pathname}`}`;
                    const search = typeof window !== "undefined" ? window.location.search : "";
                    onNavigate(`${newPathname}${search}`);
                  }}
                  className={locale === "en" ? "bg-muted" : ""}
                >
                  English {locale === "en" && "✓"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    if (locale === "zh") return;
                    const localePrefix = new RegExp(`^/${locale}(?=/|$)`);
                    const newPathname = localePrefix.test(pathname)
                      ? pathname.replace(localePrefix, "/zh")
                      : `/zh${pathname.startsWith("/") ? pathname : `/${pathname}`}`;
                    const search = typeof window !== "undefined" ? window.location.search : "";
                    onNavigate(`${newPathname}${search}`);
                  }}
                  className={locale === "zh" ? "bg-muted" : ""}
                >
                  中文 {locale === "zh" && "✓"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />

                {/* Settings */}
                <DropdownMenuItem onClick={onOpenBackendDialog}>
                  <Settings className="w-4 h-4 mr-2" />
                  {backendT("manageBackends")}
                </DropdownMenuItem>

                {/* About */}
                <DropdownMenuItem onClick={onOpenAboutDialog}>
                  <Info className="w-4 h-4 mr-2 text-primary" />
                  {aboutT("title")}
                </DropdownMenuItem>
                {authState?.enabled && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={logout} className="text-destructive focus:text-destructive focus:bg-destructive/10">
                      <LogOut className="w-4 h-4 mr-2" />
                      {dashboardT("logout")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* Refresh Button - show when auto refresh is off or backend is unhealthy (desktop only) */}
          {(!autoRefresh || backendStatus === "unhealthy") && (
            <Button
              variant="outline"
              size="icon"
              onClick={onRefresh}
              disabled={isLoading}
              className="h-9 w-9 hidden sm:flex"
            >
              <RefreshCw
                className={cn("w-4 h-4", isLoading && "animate-spin")}
              />
            </Button>
          )}

        </div>
      </div>
      {/* Transition progress bar - sits at the bottom edge of the header */}
      {showProgress && (
        <div className="absolute bottom-0 left-0 right-0 h-0.5 overflow-hidden">
          <div className="h-full w-1/3 bg-primary/60 rounded-full animate-progress-indeterminate" />
        </div>
      )}
    </header>
  );
}
