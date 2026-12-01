"use client";

import { uploadFile } from "@/common/uploads";
import { Button } from "@/components/ui/button";
import { DialogClose } from "@/components/ui/dialog";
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

export function DocumentsStep() {
  const router = useRouter();
  const { data: session } = useSession();
  const values = useFormValueState<RecordRoundFormValues>();
  const [files, setFiles] = useState<FileWithPath[]>([]);
  const { mutateAsync: createBucket } = api.bucket.create.useMutation();
  const record = api.fundraise.recordRound.useMutation({
    onSuccess: () => {
      toast.success("Round recorded and shares issued to the ledger.");
      router.refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  const onSubmit = async () => {
    invariant(session, "session not found");
    const documents: { name: string; bucketId: string }[] = [];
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
    await record.mutateAsync({
      ...values.details,
      investors: values.investors,
      documents,
    });
  };

  return (
    <div className="flex flex-col gap-y-4">
      <p className="text-sm text-muted-foreground">
        Attach the signed round documents (term sheet, purchase agreement,
        board and stockholder consents, amended charter). Optional, but
        recommended for audit.
      </p>
      <Uploader
        multiple
        shouldUpload={false}
        onSuccess={(f) => setFiles(f)}
        accept={{ "application/pdf": [".pdf"] }}
      />
      {files.length ? (
        <p className="text-sm">{files.length} document(s) ready to upload.</p>
      ) : null}
      <StepperModalFooter>
        <StepperPrev>Back</StepperPrev>
        <DialogClose asChild>
          <Button onClick={onSubmit} disabled={record.isLoading}>
            Record round
          </Button>
        </DialogClose>
      </StepperModalFooter>
    </div>
  );
}
