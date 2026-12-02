"use client";

import { pushModal } from "@/components/modals";
import { Button } from "@/components/ui/button";
import { RiAddFill } from "@remixicon/react";

export function NewConvertibleNoteButton() {
  return (
    <Button
      onClick={() =>
        pushModal("ConvertibleNoteModal", {
          title: "New convertible note",
          subtitle:
            "Record a convertible note. It is saved as a draft until you activate it.",
        })
      }
    >
      <RiAddFill className="mr-2 h-5 w-5" />
      New convertible note
    </Button>
  );
}
