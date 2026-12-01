import { DocumentsStep } from "@/components/fundraise/investments/record-round/documents-step";
import { InvestorsStep } from "@/components/fundraise/investments/record-round/investors-step";
import { ReviewStep } from "@/components/fundraise/investments/record-round/review-step";
import { RoundDetailsStep } from "@/components/fundraise/investments/record-round/round-details-step";
import type { RecordRoundOptions } from "@/components/fundraise/investments/record-round/types";
import { FormValueProvider } from "@/providers/form-value-provider";
import {
  StepperModal,
  StepperModalContent,
  type StepperModalProps,
  StepperStep,
} from "../ui/stepper";

export function RecordRoundModal({
  currency,
  shareClasses,
  stakeholders,
  ...props
}: Omit<StepperModalProps, "children"> & RecordRoundOptions) {
  const options = { currency, shareClasses, stakeholders };
  return (
    <StepperModal {...props}>
      <FormValueProvider>
        <StepperStep title="Round details">
          <StepperModalContent>
            <RoundDetailsStep {...options} />
          </StepperModalContent>
        </StepperStep>
        <StepperStep title="Investors">
          <StepperModalContent>
            <InvestorsStep {...options} />
          </StepperModalContent>
        </StepperStep>
        <StepperStep title="Review">
          <StepperModalContent>
            <ReviewStep {...options} />
          </StepperModalContent>
        </StepperStep>
        <StepperStep title="Documents">
          <StepperModalContent>
            <DocumentsStep />
          </StepperModalContent>
        </StepperStep>
      </FormValueProvider>
    </StepperModal>
  );
}
