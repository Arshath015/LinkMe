import { ResumeBuilderApp } from "@/components/app/resume-builder-app";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ generation?: string | string[] }>;
}) {
  const { generation } = await searchParams;
  return <ResumeBuilderApp generationId={typeof generation === "string" ? generation : null} />;
}
