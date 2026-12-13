import * as NodeFs from "node:fs";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface WindowState extends Rect {
  readonly maximized: boolean;
}

export const defaultSize = { width: 1280, height: 820 } as const;
export const minimumSize = { width: 800, height: 520 } as const;

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

export const parseWindowState = (raw: unknown): WindowState | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const { x, y, width, height, maximized } = record;
  if (!isNumber(x) || !isNumber(y) || !isNumber(width) || !isNumber(height)) return null;
  return { x, y, width, height, maximized: maximized === true };
};

const overlap = (a: Rect, b: Rect) => {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
};

export const restoreBounds = (
  saved: WindowState | null,
  workAreas: ReadonlyArray<Rect>,
): (Partial<Rect> & { readonly width: number; readonly height: number }) | null => {
  if (saved === null) return null;
  const width = Math.max(saved.width, minimumSize.width);
  const height = Math.max(saved.height, minimumSize.height);
  const candidate = { x: saved.x, y: saved.y, width, height };
  const visible = workAreas.some((area) => overlap(candidate, area) >= 0.25 * width * height);
  return visible ? candidate : { width, height };
};

export const readWindowState = (file: string) => {
  try {
    return parseWindowState(JSON.parse(NodeFs.readFileSync(file, "utf8")));
  } catch {
    return null;
  }
};

export const writeWindowState = (file: string, state: WindowState) => {
  try {
    NodeFs.writeFileSync(file, JSON.stringify(state));
  } catch {
    return;
  }
};
