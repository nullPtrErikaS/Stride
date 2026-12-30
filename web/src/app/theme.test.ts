/** Contrast checks for the theme tokens in globals.css, in light and dark mode. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AVATAR_TINTS } from "@/lib/avatar";

const css = readFileSync(resolve(__dirname, "globals.css"), "utf8");
const darkStart = css.indexOf("@media (prefers-color-scheme: dark)");

function tokens(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)) out[m[1]!] = m[2]!.toLowerCase();
  return out;
}

const light = tokens(css.slice(0, darkStart));
const dark = { ...light, ...tokens(css.slice(darkStart)) };

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe.each([
  ["light", light],
  ["dark", dark],
])("%s theme", (_, t) => {
  it("field borders are at least 3:1 against the backgrounds fields sit on", () => {
    for (const bg of ["surface", "sunken", "canvas"]) expect(contrast(t["field-line"]!, t[bg]!), bg).toBeGreaterThanOrEqual(3);
  });

  it("placeholder (muted) text is at least 4.5:1 inside fields", () => {
    for (const bg of ["surface", "sunken"]) expect(contrast(t.muted!, t[bg]!), bg).toBeGreaterThanOrEqual(4.5);
  });

  it("white avatar initials are at least 4.5:1 on every stop of every gradient", () => {
    expect(AVATAR_TINTS).toHaveLength(6);
    for (const tint of AVATAR_TINTS) {
      const block = css.match(new RegExp(`@utility ${tint} \\{([^}]*)\\}`))?.[1];
      expect(block, tint).toBeDefined();
      const stops = [...block!.matchAll(/#[0-9a-f]{6}/gi)].map((m) => m[0]);
      expect(stops.length, tint).toBeGreaterThanOrEqual(2);
      for (const stop of stops) expect(contrast("#ffffff", stop), `${tint} ${stop}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("the disabled primary button keeps its label readable (muted on line)", () => {
    expect(contrast(t.muted!, t.line!)).toBeGreaterThanOrEqual(4.5);
  });
});
