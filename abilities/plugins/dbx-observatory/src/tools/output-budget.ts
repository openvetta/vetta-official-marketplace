/**
 * Caps the serialized size of a tool result so a single response never floods the model.
 * Arrays of objects are trimmed from the end until the payload fits; arrays of primitives
 * (metric names, session ids, ...) are left intact.
 */

function isObjectArray(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.length > 0 && value.some((item) => item !== null && typeof item === "object");
}

function collectObjectArrays(root: unknown, found: unknown[][] = [], seen = new Set<unknown>()): unknown[][] {
  if (root === null || typeof root !== "object") return found;
  if (seen.has(root)) return found;
  seen.add(root);
  if (Array.isArray(root)) {
    if (isObjectArray(root)) found.push(root);
    for (const item of root) collectObjectArrays(item, found, seen);
    return found;
  }
  for (const value of Object.values(root as Record<string, unknown>)) {
    collectObjectArrays(value, found, seen);
  }
  return found;
}

function dropTail(array: unknown[]): number {
  if (array.length <= 1) {
    array.length = 0;
    return 1;
  }
  const drop = Math.max(1, Math.floor(array.length / 4));
  array.splice(array.length - drop, drop);
  return drop;
}

export function enforceOutputBudget<T extends Record<string, unknown>>(payload: T, maxChars: number): T {
  if (JSON.stringify(payload).length <= maxChars) return payload;

  const noteFor = (removed: number) =>
    `Output exceeded the ${maxChars}-character limit; ${removed} item(s) were omitted from the end of lists. Ask for a narrower time range, fewer metrics, or a smaller limit.`;

  let removed = 0;
  (payload as Record<string, unknown>).truncated = true;
  (payload as Record<string, unknown>).truncationNote = noteFor(0);

  // Bounded iterations: each pass removes at least one element from an object array.
  for (let pass = 0; pass < 10_000; pass += 1) {
    if (JSON.stringify(payload).length <= maxChars) break;
    const arrays = collectObjectArrays(payload);
    if (arrays.length === 0) break;
    arrays.sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length);
    removed += dropTail(arrays[0]!);
    (payload as Record<string, unknown>).truncationNote = noteFor(removed);
  }

  (payload as Record<string, unknown>).truncationNote = noteFor(removed);
  return payload;
}
