import { Suspense } from "react";
import { KnowledgeBaseEditor } from "@/components/app/knowledge-base-editor";
import { CommonLoader } from "@/components/common-loader";

type KnowledgeBasePageProps = {
  searchParams: Promise<{ start?: string | string[] }>;
};

export default function KnowledgeBasePage({ searchParams }: KnowledgeBasePageProps) {
  return (
    <Suspense fallback={<CommonLoader />}>
      <KnowledgeBasePageContent searchParams={searchParams} />
    </Suspense>
  );
}

async function KnowledgeBasePageContent({ searchParams }: KnowledgeBasePageProps) {
  const { start } = await searchParams;
  const initialTab = start === "all-content" || start === "personal-info" ? start : undefined;
  return <KnowledgeBaseEditor initialTab={initialTab} />;
}
