"use client";

import { useState } from "react";
import { controlStatus } from "@/lib/gateway-health";
import { DashboardOverview } from "@/components/overview/dashboard-overview";
import { SectionNav } from "@/components/layout/section-nav";
import { Button } from "@/components/ui/button";
import { BackendConfigDialog } from "@/components/features/backend";
import { AboutDialog } from "@/components/common";
import { useDashboard } from "./hooks/use-dashboard";
import { Header } from "./components/header";
import { Sidebar } from "./components/sidebar";
import { Content } from "./components/content";
import { CombinedTrafficView } from "./components/content/combined-traffic-view";

export default function DashboardPage() {
  const {
    // State
    activeTab,
    deviceView,
    flowView,
    routingView,
    gatewayView,
    timeRange,
    timePreset,
    autoRefresh,
    isManualRefreshing,
    showBackendDialog,
    showAboutDialog,
    isFirstTime,
    autoRefreshTick,

    // Data
    data,
    countryData,
    backends,
    activeBackend,
    listeningBackends,
    selectedBackends,
    backendStatus,
    backendStatusHint,
    queryError,
    retryCountries,
    isLoading,
    countriesLoading,
    isTransitioning,

    // Actions
    navigateTo,
    setDeviceView,
    setAutoRefresh,
    setShowBackendDialog,
    setShowAboutDialog,
    handleTimeRangeChange,
    setBackendSelection,
    handleBackendChange,
    refreshNow,

    // Locale/Router
    locale,
    router,
    pathname,

    // Translations
    backendT,
    dashboardT,
  } = useDashboard();
  const [detailBackendId, setDetailBackendId] = useState<number>();
  const isCombined = selectedBackends.length > 1;
  const showCombinedTraffic = isCombined && (activeTab === "overview" || (activeTab === "flow" && flowView !== "services") ||
    activeTab === "routing" || (activeTab === "devices" && deviceView === "overview"));
  const detailBackend = activeBackend ??
    selectedBackends.find(backend => backend.id === detailBackendId) ?? selectedBackends[0];
  const showDetailBackendSwitch = isCombined && (activeTab !== "gateway" || (gatewayView !== "health" && gatewayView !== "diagnostics"));

  const panel = showCombinedTraffic ? (
    <CombinedTrafficView
      backends={selectedBackends}
      tab={activeTab}
      flow={flowView === "services" ? "domains" : flowView}
      routing={routingView}
      onSelectBackend={id => setBackendSelection([id])}
      timeRange={timeRange}
      timePreset={timePreset}
      autoRefresh={autoRefresh}
    />
  ) : (
    <>
      {showDetailBackendSwitch && (
        <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label={backendT("detailBackend")}>
          <span className="mr-1 text-sm text-muted-foreground">{backendT("detailBackend")}</span>
          {selectedBackends.map(backend => (
            <Button
              key={backend.id}
              size="sm"
              className="max-w-full"
              variant={backend.id === detailBackend?.id ? "secondary" : "outline"}
              aria-pressed={backend.id === detailBackend?.id}
              onClick={() => setDetailBackendId(backend.id)}
            >
              <span className="truncate">{backend.name}</span>
            </Button>
          ))}
        </div>
      )}
      <Content
        key={detailBackend?.id}
        activeTab={activeTab}
        data={data}
        countryData={countryData}
        error={queryError}
        onRetryCountries={retryCountries}
        timeRange={timeRange}
        timePreset={timePreset}
        isLoading={isLoading}
        countriesLoading={countriesLoading}
        isTransitioning={isTransitioning}
        autoRefresh={autoRefresh}
        activeBackendId={detailBackend?.id}
        activeBackendName={detailBackend?.name ?? ""}
        selectedBackends={selectedBackends}
        backendStatus={isCombined && detailBackend
          ? controlStatus([detailBackend])
          : backendStatus}
        onNavigate={navigateTo}
        onTimeRangeChange={handleTimeRangeChange}
        deviceView={deviceView}
        flowView={flowView}
        routingView={routingView}
        gatewayView={gatewayView}
      />
    </>
  );

  return (
    <div className="flex min-h-screen bg-background">
      <Sidebar
        activeTab={activeTab}
        flowView={flowView}
        routingView={routingView}
        gatewayView={gatewayView}
        onTabChange={(tab) => navigateTo(tab)}
        onOpenSettings={() => setShowBackendDialog(true)}
        onOpenAbout={() => setShowAboutDialog(true)}
        backendStatus={backendStatus}
      />

      <main className="flex-1 min-w-0 lg:ml-0">
        <Header
          backends={backends}
          activeBackend={activeBackend}
          listeningBackends={listeningBackends}
          selectedBackends={selectedBackends}
          backendStatus={backendStatus}
          backendStatusHint={backendStatusHint}
          activeTab={activeTab}
          timeRange={timeRange}
          onTimeRangeChange={handleTimeRangeChange}
          autoRefresh={autoRefresh}
          autoRefreshTick={autoRefreshTick}
          onAutoRefreshToggle={() => setAutoRefresh((prev) => !prev)}
          onBackendSelectionChange={setBackendSelection}
          onOpenBackendDialog={() => setShowBackendDialog(true)}
          onRefresh={() => refreshNow(true)}
          onOpenAboutDialog={() => setShowAboutDialog(true)}
          locale={locale}
          pathname={pathname}
          onNavigate={(path) => router.push(path)}
          isLoading={isManualRefreshing}
          isTransitioning={isTransitioning}
          backendT={backendT}
          dashboardT={dashboardT}
        />

        <div className="mx-auto max-w-[100rem] px-3 pt-3 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:px-5 sm:pt-5 lg:pb-6 xl:px-6 2xl:px-8">
          <SectionNav
            active={{ tab: activeTab, flow: flowView, routing: routingView, gateway: gatewayView, device: deviceView }}
            onNavigate={navigateTo}
            onDeviceChange={setDeviceView}
          />
          {activeTab === "overview" ? (
            <DashboardOverview
              backends={backends} selected={selectedBackends} timeRange={timeRange}
              historical={timePreset === "custom"} autoRefresh={autoRefresh}
              onNavigate={(tab, id) => {
                if (id !== undefined) setDetailBackendId(id);
                navigateTo(tab);
              }}
            >
              {panel}
            </DashboardOverview>
          ) : panel}
        </div>
      </main>

      {/* Backend Configuration Dialog */}
      <BackendConfigDialog
        open={showBackendDialog}
        onOpenChange={setShowBackendDialog}
        isFirstTime={isFirstTime}
        onConfigComplete={() => {
          setShowBackendDialog(false);
          handleBackendChange();
        }}
        onBackendChange={handleBackendChange}
      />

      {/* About Dialog */}
      <AboutDialog open={showAboutDialog} onOpenChange={setShowAboutDialog} />
    </div>
  );
}
