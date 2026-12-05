/** Reject malformed, non-finite, negative or reversed price ranges before display or acceptance. */
export function validEstimateRange(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const { min, max } = value as { min?: unknown; max?: unknown };
  return typeof min === "number" && typeof max === "number" &&
    Number.isFinite(min) && Number.isFinite(max) && min >= 0 && max >= min;
}
