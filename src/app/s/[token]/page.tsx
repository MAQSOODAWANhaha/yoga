import type { Metadata } from "next";
import { StudentShare } from "@/components/student/student-share";

export const metadata: Metadata = {
  title: "我的训练档案",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function StudentSharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <StudentShare token={token} />;
}
