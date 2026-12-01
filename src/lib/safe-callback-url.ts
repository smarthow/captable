/**
 * Returns `value` only if it is a same-origin relative path, otherwise the
 * fallback. Prevents open redirects through `?callbackUrl=`.
 */
export function safeCallbackUrl(
  value: string | string[] | null | undefined,
  fallback = "/onboarding",
): string {
  const v = Array.isArray(value) ? value[0] : value;
  if (!v || !v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\")) {
    return fallback;
  }
  if (/[\u0000-\u001f]/.test(v)) return fallback;
  return v;
}
