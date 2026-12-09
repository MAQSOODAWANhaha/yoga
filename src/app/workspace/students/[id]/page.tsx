import StudentDetailPage from "./student-detail";

export default async function Page({ searchParams }: {
  searchParams: Promise<{ section?: string | string[]; assessment?: string | string[]; plan?: string | string[] }>;
}) {
  const { section, assessment, plan } = await searchParams;
  const initialSection = section === "share" || section === "plan" ? section : "assessment";
  const initialAssessment = typeof assessment === "string" ? assessment : "";
  const initialPlan = typeof plan === "string" ? plan : "";
  return <StudentDetailPage key={`${initialSection}/${initialAssessment}/${initialPlan}`} initialSection={initialSection} initialAssessment={initialAssessment} initialPlan={initialPlan} />;
}
