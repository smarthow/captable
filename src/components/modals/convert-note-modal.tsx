"use client";

import Modal from "@/components/common/push-modal";
import {
  type ConversionInputs,
  ConversionPreview,
} from "@/components/fundraise/conversion-preview";
import { popModal } from "@/components/modals";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api } from "@/trpc/react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { toast } from "sonner";

type ConvertNoteModalProps = {
  title: string;
  subtitle?: string;
  noteId: string;
};

function ConvertActions({
  noteId,
  inputs,
}: {
  noteId: string;
  inputs: ConversionInputs;
}) {
  const id = useId();
  const router = useRouter();
  const [shareClassId, setShareClassId] = useState<string>("");
  const shareClasses = api.shareClass.get.useQuery();
  const convert = api.convertibleNote.convert.useMutation({
    onSuccess: ({ conversion }) => {
      toast.success(
        `Converted into ${BigInt(conversion.shares).toLocaleString(
          "en-US",
        )} shares.`,
      );
      popModal();
      router.refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <div className="flex flex-col gap-3 border-t pt-3 sm:flex-row sm:items-end">
      <div className="flex flex-1 flex-col gap-1">
        <Label htmlFor={`${id}-class`}>Issue shares of class</Label>
        <Select value={shareClassId} onValueChange={setShareClassId}>
          <SelectTrigger id={`${id}-class`}>
            <SelectValue placeholder="Select a share class" />
          </SelectTrigger>
          <SelectContent>
            {shareClasses.data?.map((sc) => (
              <SelectItem key={sc.id} value={sc.id}>
                {sc.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Button
        disabled={!shareClassId}
        loading={convert.isLoading}
        onClick={() => convert.mutate({ id: noteId, shareClassId, ...inputs })}
      >
        Convert and record in ledger
      </Button>
    </div>
  );
}

/** Converts a note: preview with the engine, then post to the ledger. */
export function ConvertNoteModal({
  title,
  subtitle,
  noteId,
}: ConvertNoteModalProps) {
  return (
    <Modal size="2xl" title={title} subtitle={subtitle}>
      <ConversionPreview
        instrument={{ type: "CONVERTIBLE_NOTE", id: noteId }}
        renderActions={(inputs) => (
          <ConvertActions noteId={noteId} inputs={inputs} />
        )}
      />
    </Modal>
  );
}
