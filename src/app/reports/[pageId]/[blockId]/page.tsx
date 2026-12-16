import { notFound, redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { reportPath, reportsIn } from "@/lib/html-report";
import { ReportReader } from "@/components/report-viewer";

export const metadata = { title: "HTML 보고서 · Newtion", robots: { index: false, follow: false } };

export default async function ReportPage({ params }: { params: Promise<{ pageId: string; blockId: string }> }) {
  const { pageId, blockId } = await params;
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) redirect("/login?next=" + encodeURIComponent(reportPath(pageId, blockId)));
  // The signed-in reader's normal RLS policies apply. Never use an admin key or a public bucket.
  const { data } = await sb.from("pages").select("workspace_id,content")
    .eq("id", pageId).is("archived_at", null).maybeSingle();
  if (!data || !Array.isArray(data.content)) notFound();
  const report = reportsIn(data.content).find((r) => r.id === blockId)?.report;
  if (!report) notFound();
  return <ReportReader report={report} back={`/w/${data.workspace_id}/p/${pageId}`} />;
}
