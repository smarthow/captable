import { source } from "@/lib/docs/source";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { RootProvider } from "fumadocs-ui/provider";
import type { ReactNode } from "react";
import "./docs.css";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <RootProvider search={{ options: { api: "/api/docs-search" } }}>
      <DocsLayout
        tree={source.pageTree}
        nav={{ title: "Captable docs", url: "/docs" }}
        links={[{ text: "Open the app", url: "/" }]}
      >
        {children}
      </DocsLayout>
    </RootProvider>
  );
}
