"use client";

import { Navigation } from "@/components/layout";
import type { BackendStatus } from "@/lib/types/dashboard";

interface SidebarProps {
  activeTab: string;
  onTabChange: (tab: string) => void;
  onOpenSettings: () => void;
  onOpenAbout: () => void;
  backendStatus: BackendStatus;
}

export function Sidebar({
  activeTab,
  onTabChange,
  onOpenSettings,
  onOpenAbout,
  backendStatus,
}: SidebarProps) {
  return (
    <Navigation
      activeTab={activeTab}
      onTabChange={onTabChange}
      onOpenSettings={onOpenSettings}
      onOpenAbout={onOpenAbout}
      backendStatus={backendStatus}
    />
  );
}
