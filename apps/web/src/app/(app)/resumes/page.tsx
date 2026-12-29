import { ResumesView } from "@/components/resumes-view";
import { getResumes } from "@/lib/data";

export const metadata = { title: "Resumes" };

export default async function ResumesPage({ searchParams }: { searchParams: Promise<{ open?: string }> }) {
  const [data, { open }] = await Promise.all([getResumes(), searchParams]);
  return <ResumesView {...data} initial={open ?? null} />;
}
