import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getThemePalette,
  getThemePaletteLabelKey,
  THEME_PALETTES,
  THEME_FAMILIES,
  resolveThemePalette,
  themeSelection,
  themeValue,
  THEME_PALETTE_IDS,
} from "@/lib/theme-palettes";
import zh from "@/messages/zh.json";
import en from "@/messages/en.json";

const css = fs.readFileSync(
  path.join(process.cwd(), "app/globals.css"),
  "utf8",
);

const SLOTS = [
  "rosewater",
  "flamingo",
  "pink",
  "mauve",
  "red",
  "maroon",
  "peach",
  "yellow",
  "green",
  "teal",
  "sky",
  "sapphire",
  "blue",
  "lavender",
  "text",
  "subtext1",
  "subtext0",
  "overlay2",
  "overlay1",
  "overlay0",
  "surface2",
  "surface1",
  "surface0",
  "base",
  "mantle",
  "crust",
];

/** WCAG relative luminance of a `#rrggbb` color. */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => {
    const value = parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928
      ? value / 12.92
      : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a: string, b: string): number {
  const [lighter, darker] = [luminance(a), luminance(b)].sort(
    (x, y) => y - x,
  );
  return (lighter + 0.05) / (darker + 0.05);
}

describe("theme palettes", () => {
  it("ships a balanced set of light and dark palettes", () => {
    const light = THEME_PALETTES.filter((p) => p.mode === "light");
    const dark = THEME_PALETTES.filter((p) => p.mode === "dark");
    expect(light.length).toBeGreaterThanOrEqual(4);
    expect(dark.length).toBeGreaterThanOrEqual(4);
    expect(new Set(THEME_PALETTE_IDS).size).toBe(THEME_PALETTES.length);
  });

  it("gives every palette the full 26 slots, 14 chart colors and a known accent", () => {
    for (const palette of THEME_PALETTES) {
      expect(Object.keys(palette.colors).sort(), palette.id).toEqual(
        [...SLOTS].sort(),
      );
      for (const [slot, value] of Object.entries(palette.colors)) {
        expect(value, `${palette.id}.${slot}`).toMatch(/^#[0-9a-f]{6}$/);
      }
      expect(palette.chart, palette.id).toHaveLength(14);
      expect(palette.colors[palette.accent], palette.id).toBeTruthy();
    }
  });

  it("keeps body text readable on the page background", () => {
    for (const palette of THEME_PALETTES) {
      const { text, subtext0, base } = palette.colors;
      expect(contrast(text, base), palette.id).toBeGreaterThanOrEqual(4.5);
      expect(contrast(subtext0, base), palette.id).toBeGreaterThanOrEqual(4);
    }
  });

  it("generates a [data-theme] block for every palette", () => {
    for (const palette of THEME_PALETTES) {
      expect(css, palette.id).toContain(`[data-theme="${palette.id}"] {`);
    }
  });

  it("exposes a localized name in both message files", () => {
    for (const palette of THEME_PALETTES) {
      const key = getThemePaletteLabelKey(palette.id).replace(/^palettes\./, "");
      expect(zh.theme.palettes, palette.id).toHaveProperty([key]);
      expect(en.theme.palettes, palette.id).toHaveProperty([key]);
    }
  });

  it("preserves every family through light, dark, system and legacy saved values", () => {
    for (const family of THEME_FAMILIES) {
      for (const mode of ["light", "dark", "system"] as const) {
        const value = themeValue(family, mode);
        expect(themeSelection(value)).toEqual({ family, mode });
        for (const system of ["light", "dark"] as const) {
          const resolved = mode === "system" ? system : mode;
          const palette = resolveThemePalette(value, system);
          expect(palette.mode, value).toBe(resolved);
          expect(palette.id, value).toBe(family[resolved] === "dark" ? "mocha" : family[resolved]);
        }
      }
    }
    for (const item of THEME_PALETTES) expect(resolveThemePalette(item.id, "light").id).toBe(item.id);
  });

  it("uses readable secondary labels and filled buttons across all themes", () => {
    for (const item of THEME_PALETTES) {
      const block = css.split(`[data-theme="${item.id}"] {`)[1].split("}")[0];
      const token = (name: string) => block.split(`--${name}: `)[1].split(";")[0];
      for (const surface of ["background", "muted", "popover"]) {
        expect(contrast(token("muted-foreground"), token(surface)), `${item.id} ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(token("primary-foreground"), token("primary")), item.id).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("resolves unknown ids to a real palette", () => {
    expect(getThemePalette(undefined).id).toBe("mocha");
    expect(getThemePalette("nope").id).toBe("mocha");
    expect(getThemePalette("light").mode).toBe("light");
  });
});
