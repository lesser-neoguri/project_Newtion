/**
 * Newtion's custom editor blocks — config shared by the browser editor and the MCP server.
 *
 * Every custom block keeps its data in one JSON string prop (`data`), except the callout
 * (inline rich text + emoji/color). For Markdown (AI tidy, MCP read/edit, version diffs) each
 * custom block becomes a fenced code block:
 *
 *   ```newtion-timeline
 *   { "events": [ ... ] }
 *   ```
 *
 * so AI tools can read them, edit them, and even write new ones, and nothing gets dropped.
 */

export const CUSTOM_BLOCK_TYPES = [
  "callout", "cards", "timeline", "pixelCode", "spriteSheet", "pixelArt", "curve", "dropTable", "recipe", "spriteGallery", "pageLink", "pageGrid", "calendar", "mainCalendar", "sheet", "pdf", "voice", "ink", "htmlReport",
] as const;
export type CustomBlockType = (typeof CUSTOM_BLOCK_TYPES)[number];

export const BLOCK_CONFIGS = {
  callout: {
    type: "callout",
    propSchema: { emoji: { default: "💡" }, color: { default: "gray" } },
    content: "inline",
  },
  cards: { type: "cards", propSchema: { data: { default: "" } }, content: "none" },
  timeline: { type: "timeline", propSchema: { data: { default: "" } }, content: "none" },
  pixelCode: { type: "pixelCode", propSchema: { data: { default: "" } }, content: "none" },
  spriteSheet: { type: "spriteSheet", propSchema: { data: { default: "" } }, content: "none" },
  pixelArt: { type: "pixelArt", propSchema: { data: { default: "" } }, content: "none" },
  curve: { type: "curve", propSchema: { data: { default: "" } }, content: "none" },
  dropTable: { type: "dropTable", propSchema: { data: { default: "" } }, content: "none" },
  recipe: { type: "recipe", propSchema: { data: { default: "" } }, content: "none" },
  spriteGallery: { type: "spriteGallery", propSchema: { data: { default: "" } }, content: "none" },
  pageLink: { type: "pageLink", propSchema: { data: { default: "" } }, content: "none" },
  pageGrid: { type: "pageGrid", propSchema: { data: { default: "" } }, content: "none" },
  calendar: { type: "calendar", propSchema: { data: { default: "" } }, content: "none" },
  mainCalendar: { type: "mainCalendar", propSchema: { data: { default: "" } }, content: "none" },
  sheet: { type: "sheet", propSchema: { data: { default: "" } }, content: "none" },
  pdf: { type: "pdf", propSchema: { data: { default: "" } }, content: "none" },
  voice: { type: "voice", propSchema: { data: { default: "" } }, content: "none" },
  htmlReport: { type: "htmlReport", propSchema: { data: { default: "" } }, content: "none" },
  ink: { type: "ink", propSchema: { data: { default: "" } }, content: "none" },
} as const;

/** What each block is, for AI tools reading the fenced JSON. */
export const BLOCK_HELP: Record<CustomBlockType | "table", string> = {
  table: '셀 배경색이 있는 일반 표. 표의 content.rows, columnWidths, 셀별 props와 링크를 유지하세요. 배경색은 셀의 props.backgroundColor이며 해제는 "default"입니다.',
  callout: '강조 박스. {"emoji":"💡","color":"gray|blue|green|yellow|orange|red|purple","text":"..."}',
  cards: '가로 스크롤 카드. {"width":220,"pixel":false,"cards":[{"title":"","tag":"","text":"","image":"url"}]}',
  timeline: '연대표. {"mode":"vertical|horizontal","events":[{"date":"","title":"","text":"","color":"#hex"}]}',
  pixelCode: '픽셀 코드 놀이터(JS). {"w":64,"h":48,"scale":6,"fps":30,"code":"function update(dt){} function draw(){ clear(0); px(x,y,7) }"}',
  spriteSheet: '스프라이트 시트 애니메이션. {"url":"","fw":32,"fh":32,"frames":0,"fps":12,"scale":4,"bg":"checker|dark|light","trail":false}',
  pixelArt: '픽셀 아트/타일 배치도. {"w":16,"h":16,"cell":16,"palette":[{"c":"#hex","name":"이름"}],"px":"행 우선 문자열: . = 빈칸, 0-9a-z = 팔레트 번호"}',
  curve: '밸런스 곡선. {"from":1,"to":50,"step":1,"xLabel":"레벨","series":[{"name":"","expr":"10*1.15^x","color":"#hex"}]}',
  dropTable: '드롭 테이블. {"rolls":1,"rows":[{"name":"","weight":10,"min":1,"max":1,"rarity":"common|uncommon|rare|epic|legendary"}]}',
  spriteGallery: '스프라이트 도감(모듈별 GIF). {"layout":"list|grid","size":112,"bg":"dark|checker|light","items":[{"name":"","tag":"분류","tier":"시작|초반|중반|후반|유물","desc":"한 줄 설명","stats":[{"k":"무게","v":"28t"}],"lore":"배경 설정","tip":"운영 팁","note":"","gif":"GIF url","w":0,"h":0}]}',
  pageLink: '본문 안의 하위 페이지(또는 다른 페이지) 링크. 클릭하면 그 페이지로 이동. {"pageId":"페이지 id"}',
  pageGrid: '페이지 카드 격자(사이드바 순서). {"parent":"root"} = 워크스페이스 최상위 페이지, {"parent":"페이지 id"} = 그 페이지의 하위 페이지',
  calendar: '월별 캘린더·일정. 시간은 tz(기본 Asia/Seoul) 기준 벽시계 값, UTC 변환 없음. {"tz":"Asia/Seoul","events":[{"title":"","date":"YYYY-MM-DD","endDate":"YYYY-MM-DD(선택, 여러 날)","allDay":true,"start":"HH:MM(시간 일정만)","end":"HH:MM","status":"confirmed(확정)|tentative(후보)","note":""}]}',
  mainCalendar: '사용자 메인 캘린더 참조(일정 데이터는 블록에 없음, 소유자에게만 보임). {"ref":"calendar id","owner":"user id"} — AI는 새로 만들거나 바꾸지 말 것',
  sheet: '계산 표(엑셀형). 칸 값은 문자열, "="로 시작하면 수식(SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, IF, IFERROR, AND, OR, NOT, ROUND, ABS, CONCAT, LEN, UPPER, LOWER, TODAY; 연산 + - * / ^ & 비교). {"cols":4,"rows":4,"cells":{"A1":"항목","B2":"2","D2":"=B2*C2","D4":"=SUM(D2:D3)"},"colors":{"A1":"blue"}} — colors는 선택 사항. 셀 주소별 색상(red, orange, yellow, green, blue, purple, pink, brown, gray), 해제는 해당 키 삭제. 열은 A~Z, 행은 1~500',
  pdf: 'PDF 파일(비공개 저장소, 워크스페이스 멤버만 열람). {"path":"<workspace_id>/<id>.pdf","name":"파일명","size":0} 또는 쪽 인용 {"path":"…","name":"…","page":3,"cite":true} — AI는 path를 새로 만들지 말 것(기존 블록의 path만 인용에 재사용)',
  voice: '비공개 음성 메모(녹음한 사람만 재생). {"path":"<owner id>/<id>.webm","owner":"user id","name":"","size":0,"seconds":0,"mime":"audio/webm"} — AI는 새로 만들거나 바꾸지 말 것',
  htmlReport: 'HTML 보고서. {"title":"프로젝트 현황","html":"<style>...</style><h1>...</h1>","height":560} 또는 {"title":"외부 페이지","url":"https://..."}. write_html_report로 추가·수정. 문서 안에서는 스크립트와 외부 리소스 차단.',
  ink: '손글씨 필기(페이지 독자 모두 보임, 편집자만 쓰기). 좌표는 가로 1000 기준 정수 "x y x y …". {"h":500,"strokes":[{"id":"","c":"#hex","w":2,"p":"10 20 30 40"}]} — AI는 새로 만들거나 바꾸지 말 것',
  recipe: '제작 레시피. {"recipes":[{"station":"","inputs":[{"name":"","qty":1}],"output":{"name":"","qty":1},"time":""}]}',
};

const FENCE = "newtion-";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyBlock = any;

const isCustom = (t: string): t is CustomBlockType => (CUSTOM_BLOCK_TYPES as readonly string[]).includes(t);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function inlineText(content: any): string {
  return Array.isArray(content)
    ? content.map((c) => (c.type === "text" ? c.text : c.type === "link" ? inlineText(c.content) : "")).join("")
    : "";
}

export function parseData<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try { return { ...fallback, ...JSON.parse(raw) }; } catch { return fallback; }
}

// Markdown tables have no cell fills. Preserve the full native content only when a fill is set.
// Plain tables (including legacy arrays and templates) still use normal Markdown.
function hasCellFill(b: AnyBlock): boolean {
  return b.type === "table" && b.content?.rows?.some((row: AnyBlock) =>
    row.cells?.some((cell: AnyBlock) => cell?.props?.backgroundColor && cell.props.backgroundColor !== "default"));
}

function decodeTable(json: AnyBlock, children: AnyBlock[]): AnyBlock | null {
  const content = json?.content;
  if (content?.type !== "tableContent" || !Array.isArray(content.rows) || !content.rows.length) return null;
  for (const row of content.rows) {
    if (!Array.isArray(row?.cells) || !row.cells.length) return null;
    for (const cell of row.cells) {
      if (typeof cell === "string" || Array.isArray(cell)) continue;
      if (cell?.type !== "tableCell" || !(Array.isArray(cell.content) || typeof cell.content === "string")) return null;
    }
  }
  if (content.columnWidths != null) {
    if (!Array.isArray(content.columnWidths)) return null;
    // JSON serializes an auto-sized column (undefined) as null.
    content.columnWidths = content.columnWidths.map((w: unknown) => typeof w === "number" && w > 0 ? w : undefined);
  }
  return { type: "table", props: json.props ?? {}, content, children };
}

/** Custom blocks → fenced code blocks (recursively), for Markdown export. */
export function toMdBlocks(blocks: AnyBlock[]): AnyBlock[] {
  return blocks.map((b) => {
    const children = b.children?.length ? toMdBlocks(b.children) : b.children;
    if (!isCustom(b.type) && !hasCellFill(b)) return children === b.children ? b : { ...b, children };
    let json: unknown;
    if (b.type === "table") json = { props: b.props, content: b.content };
    else if (b.type === "callout") json = { emoji: b.props?.emoji, color: b.props?.color, text: inlineText(b.content) };
    else { try { json = JSON.parse(b.props?.data || "{}"); } catch { json = {}; } }
    return {
      id: b.id,
      type: "codeBlock",
      props: { language: FENCE + b.type },
      content: [{ type: "text", text: JSON.stringify(json, null, b.type === "table" ? 0 : 2), styles: {} }],
      children: children ?? [],
    };
  });
}

/** Fenced `newtion-*` code blocks → custom blocks (recursively), after Markdown import. */
export function fromMdBlocks(blocks: AnyBlock[]): AnyBlock[] {
  return blocks.map((b) => {
    const children = b.children?.length ? fromMdBlocks(b.children) : b.children;
    const lang: string = b.type === "codeBlock" ? b.props?.language ?? "" : "";
    const type = lang.startsWith(FENCE) ? lang.slice(FENCE.length) : "";
    if (!isCustom(type) && type !== "table") return children === b.children ? b : { ...b, children };
    let json: Record<string, unknown>;
    try { json = JSON.parse(inlineText(b.content)); } catch { return b; }
    if (type === "table") return decodeTable(json, children ?? []) ?? b;
    if (type === "callout") {
      return {
        type: "callout",
        props: { emoji: String(json.emoji ?? "💡"), color: String(json.color ?? "gray") },
        content: String(json.text ?? ""),
        children: children ?? [],
      };
    }
    return { type, props: { data: JSON.stringify(json) }, children: children ?? [] };
  });
}
