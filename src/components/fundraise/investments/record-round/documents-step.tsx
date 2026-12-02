"use client";

import { uploadFile } from "@/common/uploads";
import { popModal } from "@/components/modals";
import { Button } from "@/components/ui/button";
import { StepperModalFooter, StepperPrev } from "@/components/ui/stepper";
import Uploader from "@/components/ui/uploader";
import { invariant } from "@/lib/error";
import { TAG } from "@/lib/tags";
import { useFormValueState } from "@/providers/form-value-provider";
import { api } from "@/trpc/react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FileWithPath } from "react-dropzone";
import { toast } from "sonner";
import type { RecordRoundFormValues } from "./types";

type UploadedDocument = { name: string; bucketId: string };

export function DocumentsStep() {
  const router = useRouter();
  const { data: session } = useSession();
  const values = useFormValueState<RecordRoundFormValues>();
  const [files, setFiles] = useState<FileWithPath[]>([]);
  // Uploaded once and reused if recording fails and the user retries, so a
  // retry does not create duplicate buckets.
  const [uploaded, setUploaded] = useState<UploadedDocument[] | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const { mutateAsync: createBucket } = api.bucket.create.useMutation();
  const record = api.fundraise.recordRound.useMutation();

  const uploadDocuments = async (): Promise<UploadedDocument[]> => {
    if (uploaded) return uploaded;
    invariant(session, "session not found");
    const documents: UploadedDocument[] = [];
    for (const file of files) {
      const { key, mimeType, name, size } = await uploadFile(file, {
        identifier: session.user.companyPublicId,
        keyPrefix: "funding-rounds",
      });
      const bucket = await createBucket({
        key,
        mimeType,
        name,
        size,
        tags: [TAG.EQUITY],
      });
      documents.push({ bucketId: bucket.id, name: bucket.name });
    }
    setUploaded(documents);
    return documents;
  };

  // The modal stays open until the round is recorded, so a failed upload or
  // a refused round (e.g. blocking issues) keeps everything the user entered.
  const onSubmit = async () => {
    setSubmitting(true);
    try {
      let documents: UploadedDocument[];
      try {
        documents = await uploadDocuments();
      } catch (error) {
        toast.error(
          `Could not upload the documents: ${
            error instanceof Error ? error.message : "unknown error"
          }. Nothing was recorded.`,
        );
        return;
      }
      await record.mutateAsync({
        ...values.details,
        investors: values.investors,
        documents,
      });
      toast.success("Round recorded and shares issued to the ledger.");
      popModal();
      router.refresh();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not record the round.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-y-4">
      <p className="text-sm text-muted-foreground">
        Attach the signed round documents (term sheet, purchase agreement, board
        and stockholder consents, amended charter). Optional, but recommended
        for audit.
      </p>
      <Uploader
        multiple
        shouldUpload={false}
        onSuccess={(f) => {
          setFiles(f);
          setUploaded(null);
        }}
        accept={{ "application/pdf": [".pdf"] }}
      />
      {files.length ? (
        <p className="text-sm">{files.length} document(s) ready to upload.</p>
      ) : null}
      <StepperModalFooter>
        <StepperPrev disabled={submitting}>Back</StepperPrev>
        <Button onClick={onSubmit} disabled={submitting}>
          {submitting ? "Recording..." : "Record round"}
        </Button>
      </StepperModalFooter>
    </div>
  );
}
