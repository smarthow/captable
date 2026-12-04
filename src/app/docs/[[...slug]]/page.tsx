import { openapi, source } from "@/lib/docs/source";
import defaultMdxComponents from "fumadocs-ui/mdx";
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
} from "fumadocs-ui/page";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ComponentProps } from "react";
import spec from "../../../../docs/api/openapi.json";

/**
 * Generated pages name the spec by path (readable in the MDX source); the
 * object is bundled here so rendering never reads the filesystem (the
 * standalone runtime image does not ship docs/).
 */
function APIPage(props: ComponentProps<typeof openapi.APIPage>) {
  return (
    <openapi.APIPage
      {...props}
      document={
        spec as unknown as ComponentProps<typeof openapi.APIPage>["document"]
      }
    />
  );
}

export default function Page({
  params,
}: {
  params: { slug?: string[] };
}) {
  const page = source.getPage(params.slug);
  if (!page) notFound();
  const MDX = page.data.body;
  return (
    <DocsPage toc={page.data.toc} full={page.data.full}>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <MDX components={{ ...defaultMdxComponents, APIPage }} />
      </DocsBody>
    </DocsPage>
  );
}

export function generateStaticParams() {
  return source.generateParams();
}

export function generateMetadata({
  params,
}: {
  params: { slug?: string[] };
}): Metadata {
  const page = source.getPage(params.slug);
  if (!page) notFound();
  return { title: page.data.title, description: page.data.description };
}
