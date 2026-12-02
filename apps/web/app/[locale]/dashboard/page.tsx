"use client";

import { useState } from "react";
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
    isLoading,
    countriesLoading,
    isTransitioning,

    // Actions
    navigateTo,
    setFlowView,
    setRoutingView,
    setGatewayView,
    setAutoRefresh,
    setShowBackendDialog,
    setShowAboutDialog,
    handleTimeRangeChange,
    setBackendSelection,
    handleBackendChange,
    refreshNow,

    // Theme
    theme,
    setTheme,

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
  const showCombinedTraffic = isCombined && (activeTab === "overview" || activeTab === "flow" ||
    activeTab === "routing" || activeTab === "devices");
  const detailBackend = activeBackend ??
    selectedBackends.find(backend => backend.id === detailBackendId) ?? selectedBackends[0];
  const coverageTypes = new Set(selectedBackends.map(backend => backend.type));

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
          theme={theme}
          onThemeChange={setTheme}
          locale={locale}
          pathname={pathname}
          onNavigate={(path) => router.push(path)}
          isLoading={isManualRefreshing}
          isTransitioning={isTransitioning}
          backendT={backendT}
          dashboardT={dashboardT}
        />

        <div className="p-4 lg:p-6 pb-24 lg:pb-6 max-w-7xl mx-auto">
          {(["honk", "dae"] as const).filter(type => coverageTypes.has(type)).map(type => (
            <p key={type} className="mb-4 rounded-md border border-border px-3 py-2 text-sm text-muted-foreground">
              {backendT(type === "honk" ? "honkCoverage" : "daeCoverage")}
            </p>
          ))}
          {showCombinedTraffic ? (
            <CombinedTrafficView
              backends={selectedBackends}
              tab={activeTab}
              flow={flowView}
              routing={routingView}
              onFlowChange={setFlowView}
              onRoutingChange={setRoutingView}
              onSelectBackend={id => setBackendSelection([id])}
              timeRange={timeRange}
              timePreset={timePreset}
              autoRefresh={autoRefresh}
            />
          ) : (
            <>
              {isCombined && (
                <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label={backendT("detailBackend")}>
                  <span className="mr-1 text-sm text-muted-foreground">{backendT("detailBackend")}</span>
                  {selectedBackends.map(backend => (
                    <Button
                      key={backend.id}
                      size="sm"
                      variant={backend.id === detailBackend?.id ? "secondary" : "outline"}
                      aria-pressed={backend.id === detailBackend?.id}
                      onClick={() => setDetailBackendId(backend.id)}
                    >
                      {backend.name}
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
                timeRange={timeRange}
                timePreset={timePreset}
                isLoading={isLoading}
                countriesLoading={countriesLoading}
                isTransitioning={isTransitioning}
                autoRefresh={autoRefresh}
                activeBackendId={detailBackend?.id}
                activeBackendName={detailBackend?.name ?? ""}
                backendStatus={isCombined && detailBackend
                  ? detailBackend.health?.status ?? (detailBackend.listening ? "healthy" : "unhealthy")
                  : backendStatus}
                onNavigate={navigateTo}
                onTimeRangeChange={handleTimeRangeChange}
                flowView={flowView}
                onFlowViewChange={setFlowView}
                routingView={routingView}
                onRoutingViewChange={setRoutingView}
                gatewayView={gatewayView}
                onGatewayViewChange={setGatewayView}
              />
            </>
          )}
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
