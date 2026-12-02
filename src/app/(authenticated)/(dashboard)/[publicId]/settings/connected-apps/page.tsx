import EmptyState from "@/components/common/empty-state";
import { api } from "@/trpc/server";
import { RiLinksFill } from "@remixicon/react";
import type { Metadata } from "next";
import Link from "next/link";
import { ConnectedAppsTable } from "./connected-apps-table";

export const metadata: Metadata = {
  title: "Connected apps",
};

const ConnectedAppsPage = async () => {
  const grants = await api.oauthGrant.list.query();

  if (grants.length === 0) {
    return (
      <EmptyState
        bordered={false}
        icon={<RiLinksFill />}
        title="Connected apps"
        subtitle={
          <p className="text-muted-foreground">
            Connect Claude, ChatGPT, Cursor or any MCP client to your cap table.{" "}
            <Link
              href="/docs/mcp"
              className="text-teal-600 hover:underline"
              target="_blank"
            >
              Learn how
            </Link>
          </p>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-y-3">
      <div>
        <h3 className="font-medium">Connected apps</h3>
        <p className="text-sm text-muted-foreground">
          Apps you allowed to access a company on your behalf. They can never do
          more than your current role allows. Disconnecting revokes access
          immediately.
        </p>
      </div>
      <ConnectedAppsTable grants={grants} />
    </div>
  );
};

export default ConnectedAppsPage;
