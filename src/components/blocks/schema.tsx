"use client";

import { BlockNoteSchema, defaultBlockSpecs, filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from "@blocknote/core";
import { createReactBlockSpec, getDefaultReactSlashMenuItems, type DefaultReactSuggestionItem } from "@blocknote/react";
import { BLOCK_CONFIGS } from "@/lib/blocks/shared";
import { CARDS_DEFAULT, CalloutView, CardsView, RECIPE_DEFAULT, RecipeView, TIMELINE_DEFAULT, TimelineView } from "./content-blocks";
import { PIXELCODE_DEFAULT, PixelCodeView } from "./pixel-code";
import { PIXEL_DEFAULT, PixelArtView, PIXELART_PRESETS, SPRITE_DEFAULT, SpriteSheetView } from "./pixel-blocks";
import { CURVE_DEFAULT, CurveView, DROP_DEFAULT, DropTableView } from "./data-blocks";
import { GALLERY_DEFAULT, SpriteGalleryView } from "./sprite-gallery";
import { PageGridView, PageLinkView } from "./page-link";
import { CALENDAR_DEFAULT, CalendarView } from "./calendar";
import { MainCalendarView } from "./main-calendar";
import { SHEET_DEFAULT, SheetView } from "./sheet";
import { PdfView } from "./pdf";
import { VoiceView } from "./voice";
import { HtmlReportView } from "./html-report";
import { InkView } from "./ink";
import type { AnyEditor } from "./common";

/* eslint-disable @typescript-eslint/no-explicit-any */
const callout = createReactBlockSpec(BLOCK_CONFIGS.callout as any, {
  render: ({ block, editor, contentRef }: any) => <CalloutView block={block} editor={editor} contentRef={contentRef} />,
});
const plain = (key: Exclude<keyof typeof BLOCK_CONFIGS, "callout">, View: React.ComponentType<{ block: any; editor: any }>) =>
  createReactBlockSpec(BLOCK_CONFIGS[key] as any, { render: ({ block, editor }: any) => <View block={block} editor={editor} /> });

export const newtionSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    callout: callout(),
    cards: plain("cards", CardsView)(),
    timeline: plain("timeline", TimelineView)(),
    pixelCode: plain("pixelCode", PixelCodeView)(),
    spriteSheet: plain("spriteSheet", SpriteSheetView)(),
    pixelArt: plain("pixelArt", PixelArtView)(),
    curve: plain("curve", CurveView)(),
    dropTable: plain("dropTable", DropTableView)(),
    recipe: plain("recipe", RecipeView)(),
    spriteGallery: plain("spriteGallery", SpriteGalleryView)(),
    pageLink: plain("pageLink", PageLinkView)(),
    pageGrid: plain("pageGrid", PageGridView)(),
    calendar: plain("calendar", CalendarView)(),
    mainCalendar: plain("mainCalendar", MainCalendarView)(),
    sheet: plain("sheet", SheetView)(),
    pdf: plain("pdf", PdfView)(),
    voice: plain("voice", VoiceView)(),
    htmlReport: plain("htmlReport", HtmlReportView)(),
    ink: plain("ink", InkView)(),
  } as any,
});

const GROUP = "게임 개발";

const STARTERS: Record<string, object> = {
  cards: CARDS_DEFAULT, timeline: TIMELINE_DEFAULT, pixelCode: PIXELCODE_DEFAULT, spriteSheet: SPRITE_DEFAULT,
  pixelArt: PIXEL_DEFAULT, calendar: CALENDAR_DEFAULT, curve: CURVE_DEFAULT, dropTable: DROP_DEFAULT, recipe: RECIPE_DEFAULT, spriteGallery: GALLERY_DEFAULT,
  sheet: SHEET_DEFAULT,
};

function customItems(editor: AnyEditor): DefaultReactSuggestionItem[] {
  // New blocks start with their sample data saved, so AI tools (MCP, tidy) see what's on screen.
  const add = (type: string, props: Record<string, string> = {}) => () => {
    const starter = STARTERS[type];
    insertOrUpdateBlockForSlashMenu(editor, { type, props: starter && !props.data ? { data: JSON.stringify(starter), ...props } : props } as any);
  };
  const item = (title: string, subtext: string, icon: string, aliases: string[], run: () => void, group = GROUP) => ({
    title, subtext, aliases, group, onItemClick: run,
    icon: <span className="text-base leading-none">{icon}</span>,
  });
  return [
    item("콜아웃", "강조 상자 (아이콘·색)", "💡", ["callout", "강조", "박스", "note", "팁"], add("callout"), "기본 블록"),
    item("캘린더", "이 페이지 전용 달력 (확정·후보, 종일·시간, 동기화 없음)", "📅", ["calendar", "달력", "캘린더", "일정", "스케줄", "schedule", "약속"], add("calendar"), "기본 블록"),
    item("계산 표", "엑셀처럼 칸에 =SUM(A1:A3) 같은 수식 (엑셀 범위 붙여넣기)", "🧮", ["sheet", "spreadsheet", "excel", "formula", "엑셀", "수식", "계산", "표계산", "합계", "sum"], add("sheet"), "기본 블록"),
    item("PDF", "PDF를 올리고 문서 옆에 나란히 보기 (워크스페이스 멤버만)", "📄", ["pdf", "피디에프", "문서", "파일", "논문", "file"], add("pdf"), "기본 블록"),
    item("음성", "녹음하거나 음성 파일 올리기 (나만 들을 수 있음)", "🎙️", ["voice", "audio", "record", "녹음", "음성", "메모", "마이크"], add("voice"), "기본 블록"),
    item("필기", "펜슬·손가락으로 손글씨 (페이지를 볼 수 있는 사람 모두에게 보임)", "✍️", ["필기", "손글씨", "펜", "펜슬", "그리기", "메모", "ink", "handwriting", "draw", "pencil", "sketch"], add("ink"), "기본 블록"),
    item("HTML 보고서", "HTML 파일·코드를 넣거나 웹 페이지 연결", "🌐", ["html", "report", "웹", "보고서", "요약", "대시보드", "링크"], add("htmlReport"), "기본 블록"),
    item("가로 스크롤 카드", "옆으로 넘기는 카드 묶음 (아이템·바이옴·NPC)", "🃏", ["cards", "carousel", "가로", "스크롤", "갤러리"], add("cards")),
    item("연대표", "세계관 역사·개발 일정 타임라인", "🕰️", ["timeline", "타임라인", "연표", "역사", "일정"], add("timeline")),
    item("픽셀 코드", "JS로 픽셀을 그리고 움직이는 놀이터", "👾", ["pixel", "code", "canvas", "코드", "프로토타입", "놀이터"], add("pixelCode")),
    item("스프라이트 도감", "모듈·유닛별 스프라이트 애니메이션을 GIF로 모아 보기", "🎞️", ["gif", "sprite", "gallery", "도감", "모듈", "애니메이션", "스프라이트"], add("spriteGallery")),
    item("스프라이트 · 이펙트", "스프라이트 시트를 잘라서 애니메이션 재생", "✨", ["sprite", "effect", "애니메이션", "이펙트", "시트"], add("spriteSheet")),
    item("픽셀 아트 · 배치도", "도트 그리기 / 이동 성채 모듈 배치도", "🧱", ["pixel art", "tile", "도트", "타일", "배치도", "성채", "모듈"], add("pixelArt")),
    item("빈 16×16 스프라이트", "도트 캔버스부터 시작", "🎨", ["sprite", "도트", "16"], add("pixelArt", { data: JSON.stringify(PIXELART_PRESETS.sprite.data) })),
    item("밸런스 곡선", "수식으로 레벨별 수치 그래프", "📈", ["curve", "graph", "balance", "그래프", "밸런스", "수식", "경험치"], add("curve")),
    item("드롭 테이블", "가중치 확률표 + 시뮬레이션", "🎲", ["drop", "loot", "확률", "드롭", "가챠", "전리품"], add("dropTable")),
    item("제작 레시피", "재료 → 결과물 조합표", "⚒️", ["recipe", "craft", "제작", "조합", "레시피"], add("recipe")),
  ];
}

/** Subpages live in the body: "/페이지" makes a new child page right here, "/페이지 링크" points at an existing one. */
export interface PageCtx {
  newSubpage?: () => Promise<string | null>;
  gridParent?: string;
  /** game-dev blocks in the menu */
  game?: boolean;
  /** my main calendar's id (created on first use) */
  mainCalendar?: () => Promise<{ ref: string; owner: string } | null>;
}

function mainCalendarItem(editor: AnyEditor, ctx: PageCtx): DefaultReactSuggestionItem[] {
  if (!ctx.mainCalendar) return [];
  const get = ctx.mainCalendar;
  return [{
    title: "메인 캘린더", subtext: "내 메인 캘린더 (어느 페이지에 넣어도 같은 일정 · 나에게만 보임)", icon: <span className="text-base leading-none">🗓️</span>,
    aliases: ["main calendar", "메인", "내 일정", "캘린더", "달력", "일정", "schedule"],
    onItemClick: () => {
      void get().then((r) => {
        if (r) insertOrUpdateBlockForSlashMenu(editor, { type: "mainCalendar", props: { data: JSON.stringify(r) } } as any);
      });
    },
  }];
}

/**
 * "/" → 페이지 · 링크 (shown in every mode, not only game mode):
 *  ① 새 하위 페이지 — creates ONE child of this page and puts its page block right here.
 *  ② 기존 페이지 넣기 — a page block pointing at a page you can already open (search by title).
 * Both insert a clickable page block ({pageId} only). Plain URL links and the "본문에 없는 하위 페이지"
 * list under the body are unchanged.
 */
function pageItems(editor: AnyEditor, ctx: PageCtx): DefaultReactSuggestionItem[] {
  const icon = (s: string) => <span className="text-base leading-none">{s}</span>;
  const items: DefaultReactSuggestionItem[] = [];
  if (ctx.newSubpage) {
    const make = ctx.newSubpage;
    let busy = false; // one click = one page, even if the menu fires twice
    items.push({
      title: "새 하위 페이지", subtext: "이 페이지 아래에 새 페이지를 만들고 이 자리에 넣기", group: "페이지 · 링크", icon: icon("📄"),
      aliases: ["페이지", "하위 페이지", "하위페이지", "새 페이지", "새페이지", "문서", "page", "new page", "subpage", "sub page", "child page"],
      onItemClick: () => {
        if (busy) return;
        busy = true;
        const placeholder = insertOrUpdateBlockForSlashMenu(editor, { type: "pageLink", props: { data: JSON.stringify({ pageId: "", pending: Date.now() }) } } as any);
        void make().then((id) => {
          busy = false;
          const b = placeholder && editor.getBlock(placeholder.id);
          if (!id) {
            if (b) editor.updateBlock(b.id, { props: { data: JSON.stringify({ pageId: "" }) } });
            alert("새 하위 페이지를 만들지 못했어요. 다시 시도해 주세요.");
            return;
          }
          // If the placeholder was deleted meanwhile, the page still exists and shows in "본문에 없는 하위 페이지".
          if (b) editor.updateBlock(b.id, { props: { data: JSON.stringify({ pageId: id }) } });
        });
      },
    });
  }
  {
    items.push({
      title: "기존 페이지 넣기", subtext: "볼 수 있는 페이지를 제목으로 찾아 이 자리에 넣기 (원본은 그대로)", group: "페이지 · 링크", icon: icon("🔗"),
      aliases: ["페이지 링크", "페이지링크", "기존", "링크", "연결", "넣기", "불러오기", "link", "page link", "existing page", "insert page", "mention"],
      onItemClick: () => { insertOrUpdateBlockForSlashMenu(editor, { type: "pageLink", props: { data: JSON.stringify({ pageId: "" }) } } as any); },
    });
  }
  if (ctx.gridParent) {
    const parent = ctx.gridParent;
    items.push({
      title: "페이지 격자", subtext: parent === "root" ? "최상위 페이지를 카드로 보기" : "하위 페이지를 카드로 보기", group: "페이지 · 링크", icon: icon("🗂️"),
      aliases: ["grid", "cards", "gallery", "격자", "바둑판", "카드", "목록", "하위"],
      onItemClick: () => { insertOrUpdateBlockForSlashMenu(editor, { type: "pageGrid", props: { data: JSON.stringify({ parent }) } } as any); },
    });
  }
  return items;
}

export async function slashItems(editor: AnyEditor, query: string, ctx: PageCtx = {}) {
  const defaults = getDefaultReactSlashMenuItems(editor);
  const [callout, calendar, sheet, pdf, voice, ink, report, ...game] = customItems(editor);
  // Groups must stay contiguous: put the callout right after the last basic block.
  const basic = (defaults.find((i) => (i as { key?: string }).key === "paragraph") ?? defaults[0])?.group;
  callout.group = basic;
  calendar.group = basic;
  sheet.group = basic;
  pdf.group = basic;
  voice.group = basic;
  ink.group = basic;
  report.group = basic;
  const mainCal = mainCalendarItem(editor, ctx);
  mainCal.forEach((i) => { i.group = basic; });
  let at = -1;
  defaults.forEach((i, k) => { if (i.group === basic) at = k; });
  const all = [...defaults.slice(0, at + 1), callout, ...mainCal, calendar, sheet, pdf, voice, ink, report, ...pageItems(editor, ctx), ...defaults.slice(at + 1), ...(ctx.game ? game : [])];
  return filterSuggestionItems(all, query);
}
