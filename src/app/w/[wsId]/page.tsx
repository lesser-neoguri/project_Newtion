"use client";

import { useEffect, useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { PageView } from "@/components/page-view";
import { TemplateGallery } from "@/components/dialogs";

/** Workspace home: a real page (write anything on it) whose body starts with the top-level pages as cards. */
export default function WorkspaceHome() {
  const { sb, workspace, pages, reloadWorkspace } = useWorkspace();
  const [homeId, setHomeId] = useState<string | null | undefined>(workspace.home_page_id);
  const live = homeId && pages.some((p) => p.id === homeId);

  useEffect(() => {
    if (live) return;
    let off = false;
    sb.rpc("ensure_home_page", { p_workspace: workspace.id }).then(({ data }) => {
      if (off) return;
      setHomeId((data as string | null) ?? null);
      if (data && data !== workspace.home_page_id) void reloadWorkspace();
    });
    return () => { off = true; };
  }, [sb, workspace.id, workspace.home_page_id, live, reloadWorkspace]);

  if (homeId === null) {
    // Viewer of a workspace that has no home page yet: just the pages.
    return (
      <div className="scrollbar-thin h-full overflow-y-auto">
        <div className="mx-auto max-w-5xl px-4 pb-24 pt-14 md:px-10">
          <h1 className="text-3xl font-bold">{workspace.icon} {workspace.name}</h1>
          {pages.length === 0 && <div className="mt-10"><TemplateGallery parentId={null} compact /></div>}
        </div>
      </div>
    );
  }
  if (!homeId) return <div className="flex h-full items-center justify-center text-muted">불러오는 중…</div>;
  return <PageView key={homeId} pageId={homeId} />;
}
