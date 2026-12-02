import EmptyState from "@/components/common/empty-state";
import { ConvertibleNotesView } from "@/components/convertible-notes/convertible-notes-view";
import { NewConvertibleNoteButton } from "@/components/convertible-notes/new-note-button";
import {
  ConvertibleNotesSummaryCards,
  MaturityAlertsBanner,
} from "@/components/convertible-notes/summary";
import { PageLayout } from "@/components/dashboard/page-layout";
import { Card } from "@/components/ui/card";
import { UnAuthorizedState } from "@/components/ui/un-authorized-state";
import { serverAccessControl } from "@/lib/rbac/access-control";
import { api } from "@/trpc/server";
import { RiFileList3Fill } from "@remixicon/react";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Convertible notes",
};

const ConvertibleNotesPage = async () => {
  const { allow } = await serverAccessControl();
  if (!allow(true, ["fundraise", "read"], false)) {
    return <UnAuthorizedState />;
  }
  const notes = await api.convertibleNote.list.query();

  const newNoteButton = allow(
    <NewConvertibleNoteButton />,
    ["fundraise", "create"],
    null,
  );
  const permissions = {
    canUpdate: allow(true, ["fundraise", "update"], false),
    canDelete: allow(true, ["fundraise", "delete"], false),
  };

  if (!notes.data.length) {
    return (
      <EmptyState
        icon={<RiFileList3Fill />}
        title="Track your convertible notes."
        subtitle="Record notes, follow accrued interest and maturity, and preview conversion into equity."
      >
        {newNoteButton}
      </EmptyState>
    );
  }

  return (
    <PageLayout
      title="Convertible notes"
      description="Convertible debt instruments, accrued interest and maturity."
      action={newNoteButton}
    >
      <div className="mt-3 flex flex-col gap-4">
        <MaturityAlertsBanner notes={notes.data} />
        <ConvertibleNotesSummaryCards summary={notes.summary} />
        <Card>
          <div className="p-6">
            <ConvertibleNotesView
              notes={notes.data}
              permissions={permissions}
            />
          </div>
        </Card>
      </div>
    </PageLayout>
  );
};

export default ConvertibleNotesPage;
