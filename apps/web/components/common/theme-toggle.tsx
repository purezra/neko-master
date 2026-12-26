"use client";

import { useTheme } from "next-themes";
import { useTranslations } from "next-intl";
import { Check, Monitor, Moon, Palette, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useThemePalette } from "@/lib/hooks/use-theme-palette";
import {
  getThemePalette,
  getThemePaletteLabelKey,
  THEME_FAMILIES,
  themeSelection,
  themeValue,
} from "@/lib/theme-palettes";
import { cn } from "@/lib/utils";

const MODES = [
  { id: "light", icon: Sun },
  { id: "dark", icon: Moon },
  { id: "system", icon: Monitor },
] as const;

export function ThemeMenuItems() {
  const { theme, setTheme } = useTheme();
  const { family, mode } = themeSelection(theme);
  const { isDark } = useThemePalette();
  const t = useTranslations("theme");

  return (
    <>
      <DropdownMenuLabel className="flex items-center gap-2 text-sm">
        <Palette className="size-4" />{t("palettes.title")}
      </DropdownMenuLabel>
      <div className="mx-1 flex rounded-lg bg-muted p-1">
        {MODES.map(({ id, icon: Icon }) => (
          <DropdownMenuItem
            key={id}
            role="menuitemradio"
            aria-checked={mode === id}
            onSelect={event => {
              event.preventDefault();
              setTheme(themeValue(family, id));
            }}
            className={cn("min-h-9 flex-1 justify-center gap-1 rounded-md px-1 text-xs font-medium",
              mode === id && "bg-card shadow-xs")}>
            <Icon className="size-4" />{t(id)}
          </DropdownMenuItem>
        ))}
      </div>
      <DropdownMenuSeparator />
      {THEME_FAMILIES.map(item => {
        const active = item.id === family.id;
        const preview = getThemePalette(isDark ? item.dark : item.light);
        return (
          <DropdownMenuItem
            key={item.id}
            role="menuitemradio"
            aria-checked={active}
            onSelect={() => setTheme(themeValue(item, mode))}
            className={cn("min-h-10 gap-3 rounded-lg px-3", active && "bg-primary/10 font-medium")}>
            <span aria-hidden className="flex shrink-0 -space-x-1">
              {[preview.colors.base, ...preview.chart.slice(0, 3)].map((color, index) => (
                <span key={index} className="size-4 rounded-full border border-popover ring-1 ring-foreground/10"
                  style={{ backgroundColor: color }} />
              ))}
            </span>
            {t(getThemePaletteLabelKey(item.light))}
            {active && <Check className="ml-auto size-4" />}
          </DropdownMenuItem>
        );
      })}
    </>
  );
}

export function ThemeToggle() {
  const { isDark } = useThemePalette();
  const t = useTranslations("theme");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-9 rounded-full hover:bg-secondary" aria-label={t("toggle")}>
          {isDark ? <Moon className="size-4" /> : <Sun className="size-4" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72 rounded-xl p-2">
        <ThemeMenuItems />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
