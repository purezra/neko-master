"use client";

import * as React from "react";
import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes";
import {
  getThemeBackgroundColor,
  resolveThemePalette,
  THEME_FAMILIES,
  themeValue,
  THEME_PALETTE_IDS,
} from "@/lib/theme-palettes";

// next-themes owns persistence. Only the palette resolver writes the mode
// class, including for family-specific system preferences.
const SYSTEM_VALUES = THEME_FAMILIES.map(item => themeValue(item, "system"));
const THEME_VALUES = ["light", "dark", ...SYSTEM_VALUES, ...THEME_PALETTE_IDS];

// Runs after next-themes resolves data-preference and before the page paints.
// All values come from our static palette definitions.
const initialThemes = Object.fromEntries(THEME_VALUES.map(value => [
  value, ["light", "dark"].map(mode => {
    const palette = resolveThemePalette(value, mode);
    return [palette.id, palette.mode];
  }),
]));
const initScript = `(() => {
  const root = document.documentElement;
  const themes = ${JSON.stringify(initialThemes)};
  const pair = themes[root.dataset.preference] || themes.system;
  const [id, mode] = pair[matchMedia("(prefers-color-scheme: dark)").matches ? 1 : 0];
  root.dataset.theme = id;
  root.classList.add(mode);
  root.style.colorScheme = mode;
})();`;

function ThemeAttributeSync() {
  const { theme, systemTheme, forcedTheme } = useTheme();

  React.useLayoutEffect(() => {
    const root = document.documentElement;
    const system = systemTheme ?? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const palette = resolveThemePalette(forcedTheme ?? theme, system);

    root.setAttribute("data-theme", palette.id);

    // `resolvedTheme` is the palette id when one is selected, so the mode comes
    // from the palette itself. Keep both mode classes in sync so `.light`- and
    // `.dark`-scoped rules work for every theme value.
    const isDark = palette.mode === "dark";
    root.classList.toggle("dark", isDark);
    root.classList.toggle("light", !isDark);
    root.style.colorScheme = isDark ? "dark" : "light";

    const color = getThemeBackgroundColor(palette);
    const metas = document.querySelectorAll<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (metas.length > 0) {
      metas.forEach((meta) => {
        meta.removeAttribute("media");
        meta.setAttribute("content", color);
      });
    } else {
      const meta = document.createElement("meta");
      meta.name = "theme-color";
      meta.content = color;
      document.head.appendChild(meta);
    }
  }, [theme, systemTheme, forcedTheme]);

  return null;
}

export function ThemeProvider({
  children,
  ...props
}: React.ComponentProps<typeof NextThemesProvider>) {
  return (
    <NextThemesProvider
      {...props}
      attribute="data-preference"
      themes={THEME_VALUES}
      // Palette ids are not native color-scheme values; ThemeAttributeSync
      // owns this property so next-themes cannot clear it after a switch.
      enableColorScheme={false}>
      <script nonce={props.nonce} dangerouslySetInnerHTML={{ __html: initScript }} />
      <ThemeAttributeSync />
      {children}
    </NextThemesProvider>
  );
}
