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
  for (let i = 0; i < v.length; i++) {
    if (v.charCodeAt(i) < 0x20) return fallback;
  }
  return v;
}
