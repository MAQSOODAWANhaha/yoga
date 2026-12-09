import { StudentTask } from "../student-task";

export default async function Page({ searchParams }: { searchParams: Promise<{ plan?: string | string[] }> }) {
  const { plan } = await searchParams;
  return <StudentTask task="plan" planId={typeof plan === "string" ? plan : undefined} />;
}
