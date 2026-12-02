import EmptyState from "@/components/common/empty-state";
import { InvestmentsTable } from "@/components/fundraise/investments/investments-table";
import { RecordRoundButton } from "@/components/fundraise/investments/record-round-button";
import { RoundModeler } from "@/components/fundraise/investments/round-modeler";
import { RoundsTable } from "@/components/fundraise/investments/rounds-table";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/trpc/server";
import { RiPieChartFill } from "@remixicon/react";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Investments",
};

const InvestmentsPage = async () => {
  const [context, rounds, investments] = await Promise.all([
    api.fundraise.getContext.query(),
    api.fundraise.listRounds.query(),
    api.fundraise.listInvestments.query(),
  ]);

  const { functionalCurrency: currency, locale, canWrite } = context;
  const recordOptions = {
    currency,
    shareClasses: context.shareClasses,
    stakeholders: context.stakeholders,
  };
  const action = canWrite ? <RecordRoundButton {...recordOptions} /> : null;

  if (!rounds.length && !investments.length && !canWrite) {
    return (
      <EmptyState
        icon={<RiPieChartFill />}
        title="No priced rounds yet."
        subtitle="Rounds and investments will appear here once recorded."
      />
    );
  }

  return (
    <div className="flex flex-col gap-y-3">
      <div className="flex items-center justify-between gap-y-3">
        <div>
          <h3 className="font-medium">Investments</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Priced rounds, investments and pro-forma scenarios. Amounts in{" "}
            {currency}.
          </p>
        </div>
        {action}
      </div>

      <Tabs defaultValue={rounds.length ? "rounds" : "modeler"}>
        <TabsList>
          <TabsTrigger value="rounds">Rounds ({rounds.length})</TabsTrigger>
          <TabsTrigger value="investments">
            Investments ({investments.length})
          </TabsTrigger>
          <TabsTrigger value="modeler">Round modeler</TabsTrigger>
        </TabsList>

        <TabsContent value="rounds">
          {rounds.length ? (
            <Card className="mt-3">
              <RoundsTable rounds={rounds} locale={locale} />
            </Card>
          ) : (
            <EmptyState
              icon={<RiPieChartFill />}
              title="No rounds recorded."
              subtitle="Record a priced round, or model one first and save it as a scenario."
            >
              {action}
            </EmptyState>
          )}
        </TabsContent>

        <TabsContent value="investments">
          <Card className="mt-3">
            {investments.length ? (
              <InvestmentsTable investments={investments} locale={locale} />
            ) : (
              <p className="p-6 text-sm text-muted-foreground">
                No investments yet.
              </p>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="modeler" className="mt-3">
          <RoundModeler
            currency={currency}
            canSave={canWrite}
            locale={locale}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default InvestmentsPage;
