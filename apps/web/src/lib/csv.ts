/** Quotes every cell and disarms text that a spreadsheet would run as a formula. */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cell = (v: unknown) => {
    const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return `"${(typeof v === "string" && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
  };
  const keys = Object.keys(rows[0]!);
  return [keys.map(cell).join(","), ...rows.map((r) => keys.map((k) => cell(r[k])).join(","))].join("\r\n");
}
