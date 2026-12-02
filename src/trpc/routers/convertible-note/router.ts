import { createTRPCRouter } from "@/trpc/api/trpc";
import {
  convertConvertibleNoteProcedure,
  createConvertibleNoteProcedure,
  deleteConvertibleNoteProcedure,
  getConvertibleNoteProcedure,
  getConvertibleNoteTemplatesProcedure,
  listConvertibleNotesProcedure,
  transitionConvertibleNoteProcedure,
  updateConvertibleNoteProcedure,
} from "./procedures";

export const convertibleNoteRouter = createTRPCRouter({
  list: listConvertibleNotesProcedure,
  get: getConvertibleNoteProcedure,
  templates: getConvertibleNoteTemplatesProcedure,
  create: createConvertibleNoteProcedure,
  update: updateConvertibleNoteProcedure,
  delete: deleteConvertibleNoteProcedure,
  transition: transitionConvertibleNoteProcedure,
  convert: convertConvertibleNoteProcedure,
});
