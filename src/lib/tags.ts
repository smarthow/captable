import { z } from "zod";

export enum TAG {
  SAFE = "safe",
  CONVERTIBLE_NOTE = "convertible-note",
  ESIGN = "esign",
  EQUITY = "equity",
  DATA_ROOM = "data-room",
  GENERIC = "generic",
}

const TagSchema = z.nativeEnum(TAG);
export type TagType = z.infer<typeof TagSchema>;
