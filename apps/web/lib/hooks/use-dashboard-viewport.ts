"use client";

import { useEffect, useRef, useState } from "react";

export function useDashboardViewport(autoRefresh: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  const [target, setTarget] = useState(120);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const visibility = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    const size = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      setTarget(width < 480 ? 48 : width < 900 ? 100 : 180);
    });
    visibility.observe(element);
    size.observe(element);
    return () => { visibility.disconnect(); size.disconnect(); };
  }, []);
  return { ref, target, interval: autoRefresh && visible ? 30_000 as const : false as const };
}
