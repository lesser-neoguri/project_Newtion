"use client";

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";

const ROLE_LABEL: Record<string, string> = { owner: "소유자", editor: "편집자", viewer: "뷰어" };

interface Preview { workspace_id: string; workspace_name: string; workspace_icon: string; role: string; inviter: string; already_member: boolean }

export default function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const sb = supabaseBrowser();
  const router = useRouter();
  const [inv, setInv] = useState<Preview | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    sb.rpc("invite_preview", { p_token: token }).then(({ data }) => {
      const row = ((data ?? []) as Preview[])[0] ?? null;
      if (row?.already_member) router.replace(`/w/${row.workspace_id}`);
      else setInv(row);
    });
  }, [sb, token, router]);

  async function accept() {
    setBusy(true);
    const { data, error } = await sb.rpc("accept_invite", { p_token: token });
    if (error) { setErr("초대를 수락하지 못했어요. 이미 사용된 링크일 수 있어요."); setBusy(false); return; }
    router.replace(`/w/${data}`);
  }

  return (
    <main className="flex min-h-full items-center justify-center px-4">
      <div className="w-full max-w-sm text-center">
        {inv === undefined ? (
          <p className="text-muted">불러오는 중…</p>
        ) : inv === null ? (
          <>
            <div className="text-4xl">🔗</div>
            <h1 className="mt-3 text-xl font-bold">초대 링크가 만료됐어요</h1>
            <p className="mt-2 text-sm text-muted">이미 사용됐거나 취소된 링크예요. 초대한 사람에게 새 링크를 요청하세요.</p>
            <button onClick={() => router.replace("/w")} className="mt-6 text-sm text-accent hover:underline">내 워크스페이스로</button>
          </>
        ) : (
          <>
            <div className="text-5xl">{inv.workspace_icon}</div>
            <h1 className="mt-3 text-xl font-bold">{inv.workspace_name}</h1>
            <p className="mt-2 text-sm text-muted">
              {inv.inviter ? `${inv.inviter}님이 ` : ""}{ROLE_LABEL[inv.role] ?? inv.role}(으)로 초대했어요.
            </p>
            {err && <p className="mt-3 text-sm text-red-500">{err}</p>}
            <button onClick={accept} disabled={busy}
              className="mt-6 w-full rounded-md bg-accent py-2 font-medium text-white disabled:opacity-60">
              {busy ? "참여하는 중…" : "참여하기"}
            </button>
          </>
        )}
      </div>
    </main>
  );
}
