"use client";

import { ConversionPreview } from "@/components/fundraise/conversion-preview";
import { isConvertible } from "@/lib/captable/convertible-note";
import type { RouterOutputs } from "@/trpc/shared";
import { ConvertibleNoteTable, type NotePermissions } from "./note-table";

type Note = RouterOutputs["convertibleNote"]["list"]["data"][number];

export function ConvertibleNotesView({
  notes,
  permissions,
}: {
  notes: Note[];
  permissions: NotePermissions;
}) {
  return (
    <ConvertibleNoteTable
      notes={notes}
      permissions={permissions}
      renderConversion={(note) =>
        isConvertible(note.status) ? (
          <ConversionPreview
            instrument={{ type: "CONVERTIBLE_NOTE", id: note.id }}
          />
        ) : null
      }
    />
  );
}
