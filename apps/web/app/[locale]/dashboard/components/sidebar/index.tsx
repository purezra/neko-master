"use client";

import { Navigation } from "@/components/layout";
import type { BackendStatus, FlowView, GatewayView, RoutingView, TabId } from "@/lib/types/dashboard";

interface SidebarProps {
  activeTab: TabId;
  flowView: FlowView;
  routingView: RoutingView;
  gatewayView: GatewayView;
  onTabChange: (tab: string) => void;
  onOpenSettings: () => void;
  onOpenAbout: () => void;
  backendStatus: BackendStatus;
}

export function Sidebar({
  activeTab,
  flowView,
  routingView,
  gatewayView,
  onTabChange,
  onOpenSettings,
  onOpenAbout,
  backendStatus,
}: SidebarProps) {
  return (
    <Navigation
      activeTab={activeTab}
      flowView={flowView}
      routingView={routingView}
      gatewayView={gatewayView}
      onTabChange={onTabChange}
      onOpenSettings={onOpenSettings}
      onOpenAbout={onOpenAbout}
      backendStatus={backendStatus}
    />
  );
}
