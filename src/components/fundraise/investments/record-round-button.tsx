"use client";

import { pushModal } from "@/components/modals";
import { Button } from "@/components/ui/button";
import { RiAddFill } from "@remixicon/react";
import type { RecordRoundOptions } from "./record-round/types";

export function RecordRoundButton(props: RecordRoundOptions) {
  return (
    <Button
      onClick={() =>
        pushModal("RecordRoundModal", {
          title: "Record a priced round",
          subtitle:
            "Record investors and amounts, preview the issuance, and write the shares to the ledger.",
          ...props,
        })
      }
    >
      <RiAddFill className="mr-2 h-5 w-5" />
      Record round
    </Button>
  );
}
