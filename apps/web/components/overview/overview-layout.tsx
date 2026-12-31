"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, GripVertical, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";

const defaults = ["history", "leaders", "egress", "quota", "quality", "sources"] as const;
export type ModuleId = typeof defaults[number];
interface Layout { classic?: boolean; order: ModuleId[]; hidden: ModuleId[] }
const reset = (): Layout => ({ order: [...defaults], hidden: [] });

export function useOverviewLayout() {
  const [layout, setLayout] = useState(reset);
  const [storage, setStorage] = useState("");
  useEffect(() => {
    const screen = window.matchMedia("(min-width: 768px)");
    const load = () => {
      const key = `flowlens.overview.v1.${screen.matches ? "desktop" : "mobile"}`;
      setStorage(key);
      try {
        const raw = JSON.parse(localStorage.getItem(key) ?? "null");
        if (!Array.isArray(raw?.order) || !Array.isArray(raw?.hidden)) return setLayout(reset());
        const valid = (id: ModuleId) => defaults.includes(id);
        setLayout({ classic: raw.classic === true, order: [...new Set<ModuleId>([...raw.order.filter(valid), ...defaults])], hidden: raw.hidden.filter(valid) });
      } catch { setLayout(reset()); }
    };
    load();
    screen.addEventListener("change", load);
    return () => screen.removeEventListener("change", load);
  }, []);
  function update(next: Layout) {
    setLayout(next);
    try { localStorage.setItem(storage, JSON.stringify(next)); } catch { /* Session-only in private mode. */ }
  }
  return { layout, update, visible: layout.order.filter(id => !layout.hidden.includes(id)) };
}

export function LayoutSettings({ layout, update }: Pick<ReturnType<typeof useOverviewLayout>, "layout" | "update">) {
  const t = useTranslations("observations");
  const { order, hidden } = layout;
  function move(index: number, to: number) {
    if (index === to || index < 0 || to < 0 || to >= order.length) return;
    const next = [...order];
    next.splice(to, 0, ...next.splice(index, 1));
    update({ ...layout, order: next });
  }
  return <Dialog>
    <DialogTrigger asChild><Button variant="outline" size="sm"><SlidersHorizontal />{t("layout")}</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>{t("layout")}</DialogTitle><DialogDescription>{t("layoutHint")}</DialogDescription></DialogHeader>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span>{t("classic")}</span>
        <Switch aria-label={t("classic")} checked={!!layout.classic} onCheckedChange={classic => update({ ...layout, classic })} />
      </div>
      {!layout.classic && order.map((id, index) => <div key={id} className="flex items-center gap-1" draggable
        onDragStart={e => e.dataTransfer.setData("text/plain", id)} onDragOver={e => e.preventDefault()}
        onDrop={e => { e.preventDefault(); move(order.indexOf(e.dataTransfer.getData("text/plain") as ModuleId), index); }}>
        <GripVertical className="size-4 cursor-grab text-muted-foreground" />
        <span className="mr-auto text-sm">{t(id)}</span>
        <Button variant="ghost" size="icon" disabled={!index} aria-label={t("up", { name: t(id) })} onClick={() => move(index, index - 1)}><ArrowUp /></Button>
        <Button variant="ghost" size="icon" disabled={index === order.length - 1} aria-label={t("down", { name: t(id) })} onClick={() => move(index, index + 1)}><ArrowDown /></Button>
        <Switch aria-label={t(id)} checked={!hidden.includes(id)} onCheckedChange={checked =>
          update({ ...layout, hidden: checked ? hidden.filter(x => x !== id) : [...hidden, id] })} />
      </div>)}
      <Button variant="outline" onClick={() => update(reset())}>{t("restore")}</Button>
    </DialogContent>
  </Dialog>;
}
