"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

const PROVIDERS_KEY = "gatewayProviders";
const PROXIES_KEY = "gatewayProxies";

interface UseGatewayOptions {
  activeBackendId?: number;
  enabled?: boolean;
}

/**
 * 获取 Gateway Providers (带缓存)
 */
export function useGatewayProviders({
  activeBackendId,
  enabled = true,
}: UseGatewayOptions) {
  return useQuery({
    queryKey: [PROVIDERS_KEY, { backendId: activeBackendId }],
    queryFn: () => api.getGatewayProviders(activeBackendId),
    enabled: !!activeBackendId && enabled,
    staleTime: 5 * 60 * 1000, // 5 分钟
    placeholderData: (previous) => previous,
  });
}

/**
 * 获取 Gateway Proxies (带缓存)
 */
export function useGatewayProxies({
  activeBackendId,
  enabled = true,
}: UseGatewayOptions) {
  return useQuery({
    queryKey: [PROXIES_KEY, { backendId: activeBackendId }],
    queryFn: () => api.getGatewayProxies(activeBackendId),
    enabled: !!activeBackendId && enabled,
    staleTime: 5 * 60 * 1000, // 5 分钟
    placeholderData: (previous) => previous,
  });
}

/**
 * 获取 Gateway Rules (带缓存)
 * 注意: useGatewayRules 在 use-rules.ts 中已定义，这里导出以避免重复
 */
export { useGatewayRules as useGatewayRules } from "./use-rules";
