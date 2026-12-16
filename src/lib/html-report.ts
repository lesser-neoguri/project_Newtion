/** Self-contained reports are saved as regular, versioned Newtion blocks. */
export const HTML_LIMIT = 256 * 1024;
export type HtmlReport = { title: string; html?: string; url?: string; height?: number };
type Block = { id?: string; type?: string; props?: { data?: string }; children?: Block[] };
export const htmlSize = (value: string) => new TextEncoder().encode(value).byteLength;
export const reportPath = (page: string, block: string) =>
  "/reports/" + encodeURIComponent(page) + "/" + encodeURIComponent(block);

export function validateReport(input: HtmlReport): HtmlReport {
  if (typeof input?.title !== "string" || !input.title.trim() || input.title.length > 120)
    throw new Error("제목을 1~120자로 입력해 주세요.");
  const title = input.title.trim();
  const height = input.height ?? 560;
  if (!Number.isInteger(height) || height < 240 || height > 1200)
    throw new Error("높이는 240~1200px 사이로 입력해 주세요.");
  if (input.html !== undefined && input.url !== undefined)
    throw new Error("HTML과 링크 중 하나만 지정해 주세요.");
  if (typeof input.html === "string" && input.html.trim()) {
    if (htmlSize(input.html) > HTML_LIMIT) throw new Error("HTML은 UTF-8 기준 256KB까지 저장할 수 있어요.");
    if (input.html.includes("\0")) throw new Error("UTF-8 HTML 텍스트를 입력해 주세요.");
    return { title, height, html: input.html };
  }
  if (typeof input.url === "string" && input.url.trim()) {
    let url: URL | undefined;
    try { url = new URL(input.url.trim()); } catch { /* handled below */ }
    if (!url || url.protocol !== "https:" || url.username || url.password || url.href.length > 2048)
      throw new Error("로그인 정보가 없는 HTTPS 주소를 입력해 주세요. 최대 2,048자입니다.");
    return { title, height, url: url.href };
  }
  throw new Error("HTML을 입력하거나 HTTPS 주소를 연결해 주세요.");
}

export function readReport(raw?: string): HtmlReport | null {
  try { return validateReport(JSON.parse(raw || "{}")); } catch { return null; }
}

export function reportsIn(blocks: Block[]): { id: string; report: HtmlReport | null }[] {
  return blocks.flatMap((b) => [
    ...(b?.type === "htmlReport" && b.id ? [{ id: b.id, report: readReport(b.props?.data) }] : []),
    ...(Array.isArray(b?.children) ? reportsIn(b.children) : []),
  ]);
}

/** A missing explicit target must never cause an append or replace another block. */
export function putReport(blocks: Block[], input: HtmlReport, id: string, replace: boolean): Block[] {
  const props = { data: JSON.stringify(validateReport(input)) };
  if (!replace) return [...blocks, { id, type: "htmlReport", props }];
  if (reportsIn(blocks).filter((r) => r.id === id).length !== 1)
    throw new Error("해당 HTML 블록을 찾을 수 없어요. read_html_report로 block_id를 확인하세요.");
  const visit = (b: Block): Block => {
    if (b.id === id && b.type === "htmlReport") return { ...b, props: { ...b.props, ...props } };
    return b.children?.length ? { ...b, children: b.children.map(visit) } : b;
  };
  return blocks.map(visit);
}
