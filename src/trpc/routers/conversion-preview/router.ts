import type { ConvertibleInstrument } from "@/lib/captable";
import { authorizeFundraise } from "@/server/fundraise/authorize";
import {
  noteToInstrument,
  previewConversion,
  safeToInstrument,
} from "@/server/fundraise/conversion-preview";
import { loadInstrumentTemplates } from "@/server/fundraise/instrument-templates";
import { createTRPCRouter, withAuth } from "@/trpc/api/trpc";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { ZodDecimalString } from "../convertible-note/schema";

export const ZodConversionPreviewSchema = z.object({
  instrument: z.object({
    type: z.enum(["SAFE", "CONVERTIBLE_NOTE"]),
    id: z.string().min(1),
  }),
  conversionDate: z.string().date(),
  roundPricePerShare: ZodDecimalString.refine((v) => Number(v) > 0, {
    message: "Price per share must be greater than zero",
  }),
  /** Fully-diluted company capitalization (shares) used for the cap price. */
  companyCapitalization: z
    .string()
    .regex(/^[1-9]\d*$/, "Must be a positive whole number of shares"),
});

export const conversionPreviewRouter = createTRPCRouter({
  /** Engine conversion preview for one SAFE or convertible note. Read-only. */
  preview: withAuth
    .input(ZodConversionPreviewSchema)
    .query(async ({ ctx: { db, session }, input }) => {
      const { companyId } = await authorizeFundraise(session, "read");
      const conversionDate = new Date(input.conversionDate);
      const templates = await loadInstrumentTemplates(db, companyId);

      let instrument: ConvertibleInstrument;
      let label: string;
      if (input.instrument.type === "SAFE") {
        const safe = await db.safe.findFirst({
          where: { id: input.instrument.id, companyId },
        });
        if (!safe) throw new TRPCError({ code: "NOT_FOUND" });
        instrument = safeToInstrument(safe, templates);
        label = safe.publicId;
      } else {
        const note = await db.convertibleNote.findFirst({
          where: { id: input.instrument.id, companyId },
        });
        if (!note) throw new TRPCError({ code: "NOT_FOUND" });
        instrument = noteToInstrument(note, templates, conversionDate);
        label = note.publicId;
      }

      try {
        return previewConversion(instrument, {
          conversionDate,
          roundPricePerShare: input.roundPricePerShare,
          companyCapitalization: BigInt(input.companyCapitalization),
          label,
        });
      } catch (error) {
        if (error instanceof RangeError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        throw error;
      }
    }),
});
