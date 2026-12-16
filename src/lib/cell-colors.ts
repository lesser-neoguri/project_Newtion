// Use the same names as BlockNote's tableCell.props.backgroundColor.
export const CELL_COLORS = {
  red: "빨강", orange: "주황", yellow: "노랑", green: "초록", blue: "파랑",
  purple: "보라", pink: "분홍", brown: "갈색", gray: "회색",
} as const;
export type CellColor = keyof typeof CELL_COLORS;
export type CellColors = Record<string, CellColor>;

export function sheetColors(raw: unknown, cols: number, rows: number): CellColors | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const result: CellColors = {};
  for (const [key, color] of Object.entries(raw)) {
    if (/^[A-Z][1-9]\d{0,2}$/.test(key) && key.charCodeAt(0) - 65 < cols && Number(key.slice(1)) <= rows &&
        typeof color === "string" && Object.hasOwn(CELL_COLORS, color)) result[key] = color as CellColor;
  }
  return Object.keys(result).length ? result : undefined;
}

export function paintSheetCell<T extends { colors?: CellColors }>(data: T, address: string, color: CellColor | null): T {
  const colors = { ...data.colors };
  if (color) colors[address] = color;
  else delete colors[address];
  const next: T = { ...data, colors };
  if (!Object.keys(colors).length) delete next.colors;
  return next;
}
