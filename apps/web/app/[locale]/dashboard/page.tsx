"use client";

import { BackendConfigDialog } from "@/components/features/backend";
import { AboutDialog } from "@/components/common";
import { useDashboard } from "./hooks/use-dashboard";
import { Header } from "./components/header";
import { Sidebar } from "./components/sidebar";
import { Content } from "./components/content";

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
    activeBackendId,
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
    handleSwitchBackend,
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
          backendStatus={backendStatus}
          backendStatusHint={backendStatusHint}
          activeTab={activeTab}
          timeRange={timeRange}
          onTimeRangeChange={handleTimeRangeChange}
          autoRefresh={autoRefresh}
          autoRefreshTick={autoRefreshTick}
          onAutoRefreshToggle={() => setAutoRefresh((prev) => !prev)}
          onSwitchBackend={handleSwitchBackend}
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
          {(activeBackend?.type === "dae" || activeBackend?.type === "honk") && (
            <p className="mb-4 rounded-md border border-border px-3 py-2 text-sm text-muted-foreground">
              {backendT(activeBackend.type === "honk" ? "honkCoverage" : "daeCoverage")}
            </p>
          )}
          <Content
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
            activeBackendId={activeBackendId}
            activeBackendName={activeBackend?.name ?? ""}
            backendStatus={backendStatus}
            onNavigate={navigateTo}
            onTimeRangeChange={handleTimeRangeChange}
            flowView={flowView}
            onFlowViewChange={setFlowView}
            routingView={routingView}
            onRoutingViewChange={setRoutingView}
            gatewayView={gatewayView}
            onGatewayViewChange={setGatewayView}
          />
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
