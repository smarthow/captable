"use client";

import Modal from "@/components/common/push-modal";
import { ConvertibleNoteForm } from "@/components/convertible-notes/note-form";
import { api } from "@/trpc/react";
import type { RouterOutputs } from "@/trpc/shared";

type ConvertibleNoteModalProps = {
  title: string;
  subtitle?: string;
  note?: RouterOutputs["convertibleNote"]["get"];
};

export function ConvertibleNoteModal({
  title,
  subtitle,
  note,
}: ConvertibleNoteModalProps) {
  const stakeholders = api.stakeholder.getStakeholders.useQuery();
  const templates = api.convertibleNote.templates.useQuery();

  return (
    <Modal size="3xl" title={title} subtitle={subtitle}>
      {stakeholders.data && templates.data ? (
        <ConvertibleNoteForm
          note={note}
          stakeholders={stakeholders.data}
          templates={templates.data}
        />
      ) : (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {stakeholders.error || templates.error
            ? "Could not load the form. Please try again."
            : "Loading…"}
        </p>
      )}
    </Modal>
  );
}
