export type RangeResult = { start: number; end: number } | "unsatisfiable" | null;

/**
 * Parse a single HTTP byte range against a file of `size` bytes.
 * null means "no usable Range header": answer 200 with the whole file.
 */
export function parseRange(header: string | null | undefined, size: number): RangeResult {
  if (!header) return null;
  const match = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header);
  if (!match) return null; // malformed or multi-range: ignore the header
  const [, first, last] = match;
  if (first === "" && last === "") return null;
  if (size <= 0) return "unsatisfiable";

  if (first === "") {
    const suffix = Number(last);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return "unsatisfiable";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(first);
  if (!Number.isSafeInteger(start) || start >= size) return "unsatisfiable";
  if (last === "") return { start, end: size - 1 };
  const end = Number(last);
  if (!Number.isSafeInteger(end) || end < start) return null;
  return { start, end: Math.min(end, size - 1) };
}
