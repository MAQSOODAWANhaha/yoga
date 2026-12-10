"use client";

import { Suspense } from "react";
import { StudentDirectoryView } from "@/components/staff/student-directory-view";

export default function StudentsPage() {
  return <Suspense fallback={null}><StudentDirectoryView /></Suspense>;
}
