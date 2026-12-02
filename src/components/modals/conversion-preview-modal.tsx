"use client";

import Modal from "@/components/common/push-modal";
import { ConversionPreview } from "@/components/fundraise/conversion-preview";

type ConversionPreviewModalProps = {
  title: string;
  subtitle?: string;
  instrument: { type: "SAFE" | "CONVERTIBLE_NOTE"; id: string };
};

export function ConversionPreviewModal({
  title,
  subtitle,
  instrument,
}: ConversionPreviewModalProps) {
  return (
    <Modal size="2xl" title={title} subtitle={subtitle}>
      <ConversionPreview instrument={instrument} />
    </Modal>
  );
}
