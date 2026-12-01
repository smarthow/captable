import { type CapTableQuery, CapTableQuerySchema } from "./types";

type SearchParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

/**
 * Reads `?mode=&asOf=` from the page URL. Each invalid value is dropped
 * independently so a bad date never discards a valid mode (and vice versa).
 */
export const parseCapTableSearchParams = (
  searchParams: SearchParams,
): CapTableQuery => {
  const mode = CapTableQuerySchema.shape.mode.safeParse(
    first(searchParams.mode),
  );
  const asOf = CapTableQuerySchema.shape.asOf.safeParse(
    first(searchParams.asOf),
  );

  return {
    mode: mode.success ? mode.data : "fully-diluted",
    ...(asOf.success && asOf.data ? { asOf: asOf.data } : {}),
  };
};
