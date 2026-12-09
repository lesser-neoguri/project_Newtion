/**
 * Icon word bank: emoji + Korean/English keywords, searched locally (no network, no AI).
 * An AI suggestion step (server, low-cost model) is a later, opt-in fallback only for queries
 * this bank can't answer — see docs/workspace-revamp.md §C.
 */

export interface IconCategory { id: string; label: string; items: [emoji: string, keywords: string][] }

export const ICON_BANK: IconCategory[] = [
  { id: "doc", label: "문서", items: [
    ["📄", "문서 페이지 document page file"], ["📝", "메모 노트 작성 note memo write"], ["📘", "책 매뉴얼 가이드 book guide manual"],
    ["📗", "책 초록 book green"], ["📕", "책 빨강 book red"], ["📙", "책 주황 book orange"], ["📚", "책들 자료 도서 library books"],
    ["📓", "노트북 공책 notebook"], ["📒", "장부 ledger"], ["📔", "일기 diary journal"], ["📑", "탭 북마크 bookmark tabs"],
    ["🗒️", "메모장 notepad"], ["📋", "클립보드 체크리스트 clipboard checklist"], ["📌", "고정 핀 pin"], ["📍", "위치 장소 location place"],
    ["📎", "첨부 클립 attachment clip"], ["🖇️", "클립 연결 link clips"], ["✏️", "연필 수정 pencil edit"], ["🖊️", "펜 서명 pen sign"],
    ["🖋️", "만년필 글쓰기 fountain pen writing"], ["📰", "뉴스 신문 news newspaper"], ["🗞️", "신문 소식 newsletter"], ["🔖", "북마크 책갈피 bookmark"],
    ["🏷️", "태그 라벨 tag label"], ["✉️", "편지 메일 이메일 mail email letter"], ["📨", "받은편지 inbox incoming"], ["📮", "우체통 제안 suggestion box"],
  ] },
  { id: "work", label: "업무", items: [
    ["💼", "업무 일 회사 비즈니스 work business job"], ["🗂️", "폴더 정리 분류 folder organize"], ["🗃️", "보관 아카이브 archive cabinet"], ["🗄️", "파일 캐비닛 서버 데이터베이스 저장 file cabinet server database storage"],
    ["📁", "폴더 folder"], ["📂", "열린 폴더 open folder"], ["📊", "차트 통계 보고서 데이터 chart report data stats"], ["📈", "성장 상승 매출 growth increase sales"],
    ["📉", "하락 감소 decrease decline"], ["🗓️", "일정 캘린더 달력 계획 calendar schedule plan"], ["📅", "날짜 달력 일정 date calendar"], ["📆", "캘린더 월간 monthly calendar"],
    ["⏰", "알람 마감 alarm deadline"], ["⏳", "대기 진행중 시간 waiting hourglass time"], ["⌛", "시간 종료 time up"], ["🕒", "시간 시계 time clock"],
    ["✅", "완료 체크 할일 done check todo"], ["☑️", "체크박스 할일 checkbox task"], ["✔️", "확인 승인 ok approve"], ["❌", "취소 실패 반려 cancel fail reject"],
    ["⚠️", "경고 주의 이슈 warning caution issue"], ["🚧", "공사중 작업중 진행 wip under construction"], ["🎯", "목표 타겟 goal target okr"], ["🏆", "성과 우승 트로피 achievement trophy"],
    ["🥇", "1등 금메달 first gold"], ["🤝", "협업 계약 파트너 미팅 handshake deal partner meeting"], ["👥", "팀 사람들 멤버 team people members"], ["🧑‍💼", "담당자 직원 manager employee"],
    ["📢", "공지 알림 발표 announcement notice"], ["📣", "홍보 마케팅 marketing promotion"], ["💬", "대화 채팅 토론 chat discussion"], ["🗣️", "회의 발언 말하기 speak meeting"],
    ["📞", "전화 통화 phone call"], ["💰", "돈 예산 비용 money budget cost"], ["💵", "현금 지출 cash expense"], ["💳", "카드 결제 payment card"],
    ["🧾", "영수증 청구서 receipt invoice"], ["🏦", "은행 금융 bank finance"], ["⚖️", "법률 계약 균형 law legal balance"], ["🔑", "열쇠 권한 key access"],
    ["🔐", "보안 잠금 비공개 security lock private"], ["🛡️", "보호 보안 방어 shield protect"], ["🧭", "방향 로드맵 나침반 direction roadmap compass"], ["🗺️", "지도 로드맵 계획 map roadmap"],
  ] },
  { id: "tech", label: "기술", items: [
    ["💻", "노트북 개발 코드 laptop dev code"], ["🖥️", "컴퓨터 데스크탑 서버 desktop computer"], ["📱", "모바일 폰 앱 mobile phone app"], ["⌨️", "키보드 입력 keyboard"],
    ["🖱️", "마우스 mouse"], ["🌐", "웹 인터넷 사이트 web internet site"], ["☁️", "클라우드 cloud"], ["💽", "디스크 저장소 백업 disk storage backup"],
    ["🛠️", "도구 설정 수리 tools fix maintenance"], ["⚙️", "설정 톱니 시스템 settings gear system"], ["🔧", "렌치 수정 wrench fix"], ["🔩", "부품 bolt part"],
    ["🧰", "도구상자 툴킷 toolbox kit"], ["🐞", "버그 이슈 결함 bug issue defect"], ["🐛", "버그 벌레 bug"], ["🧪", "실험 테스트 qa test experiment"],
    ["🔬", "연구 분석 research analysis"], ["🤖", "ai 로봇 자동화 봇 robot automation bot"], ["🧠", "생각 지식 두뇌 brain knowledge idea"], ["🔌", "연결 플러그인 연동 plugin integration"],
    ["🔋", "배터리 전원 battery power"], ["💾", "저장 디스크 save disk"], ["📡", "통신 신호 api 안테나 signal antenna"], ["🛰️", "위성 satellite"],
    ["🔗", "링크 연결 link chain"], ["🧩", "퍼즐 모듈 컴포넌트 puzzle module component"], ["📦", "패키지 배포 상자 package release box"], ["🚀", "출시 배포 로켓 launch deploy rocket"],
    ["🔍", "검색 찾기 조사 search find"], ["🧮", "계산 수식 회계 calculate formula"], ["🖨️", "인쇄 프린터 print"], ["🎛️", "제어판 컨트롤 control panel"],
  ] },
  { id: "life", label: "생활", items: [
    ["🏠", "홈 집 home house"], ["🏡", "집 정원 가정 home garden family"], ["🏢", "회사 사무실 빌딩 office company building"], ["🏫", "학교 교육 school education"],
    ["🏥", "병원 건강 hospital health"], ["🛒", "쇼핑 장보기 구매 shopping cart buy"], ["🛍️", "쇼핑 구매 shopping bags"], ["🍽️", "식사 식당 meal restaurant"],
    ["🍳", "요리 레시피 cooking recipe"], ["☕", "커피 카페 휴식 coffee cafe break"], ["🍎", "사과 과일 건강 apple fruit"], ["🥗", "샐러드 식단 다이어트 diet salad"],
    ["💊", "약 건강 medicine health"], ["🏃", "운동 달리기 exercise run"], ["🏋️", "헬스 운동 gym workout"], ["🧘", "명상 요가 휴식 meditation yoga"],
    ["🛌", "수면 잠 휴식 sleep rest"], ["✈️", "여행 비행 출장 travel flight trip"], ["🧳", "여행 짐 출장 luggage travel"], ["🚗", "자동차 이동 car drive"],
    ["🚌", "버스 교통 bus transit"], ["🚆", "기차 train"], ["🏖️", "휴가 바다 vacation beach"], ["⛺", "캠핑 camping"],
    ["🎁", "선물 이벤트 gift present"], ["🎉", "축하 파티 celebration party"], ["🎂", "생일 케이크 birthday cake"], ["💌", "편지 사랑 love letter"],
    ["❤️", "하트 사랑 좋아요 heart love"], ["👶", "아기 육아 baby"], ["🐶", "강아지 반려동물 dog pet"], ["🐱", "고양이 반려동물 cat pet"],
    ["🌱", "새싹 시작 성장 sprout growth start"], ["🌲", "나무 숲 tree forest"], ["🌸", "꽃 봄 flower spring"], ["🍂", "가을 낙엽 autumn"],
    ["☀️", "해 맑음 여름 sun summer"], ["🌙", "달 밤 moon night"], ["❄️", "겨울 눈 winter snow"], ["🌊", "바다 파도 ocean wave"],
  ] },
  { id: "study", label: "학습·창작", items: [
    ["🎓", "졸업 학위 공부 graduation study"], ["✍️", "글쓰기 작문 writing"], ["📖", "읽기 독서 reading"], ["🔤", "언어 영어 language english"],
    ["🧑‍🏫", "강의 수업 선생님 lecture teacher class"], ["💡", "아이디어 팁 전구 idea tip"], ["❓", "질문 faq 물음 question"], ["❗", "중요 important"],
    ["🎨", "디자인 그림 아트 design art paint"], ["🖌️", "붓 그리기 brush draw"], ["🖼️", "이미지 그림 갤러리 image picture gallery"], ["📷", "사진 카메라 photo camera"],
    ["🎬", "영상 영화 촬영 video film"], ["🎵", "음악 노래 music song"], ["🎧", "오디오 사운드 audio sound"], ["🎤", "마이크 발표 녹음 mic record"],
    ["🎹", "피아노 악기 piano"], ["🎸", "기타 악기 guitar"], ["📐", "설계 도면 자 blueprint ruler"], ["🧵", "실 바느질 thread"],
  ] },
  { id: "symbol", label: "기호", items: [
    ["⭐", "별 즐겨찾기 중요 star favorite"], ["🌟", "반짝 하이라이트 highlight"], ["✨", "새로운 반짝임 new sparkle"], ["🔥", "인기 긴급 핫 hot urgent fire"],
    ["⚡", "빠른 번개 에너지 fast lightning"], ["💎", "보석 프리미엄 gem premium"], ["🔔", "알림 종 notification bell"], ["🔕", "알림 끔 mute"],
    ["🔒", "잠금 비공개 locked private"], ["🔓", "잠금해제 공개 unlocked public"], ["♻️", "재활용 반복 recycle repeat"], ["🔄", "동기화 새로고침 sync refresh"],
    ["➕", "추가 더하기 add plus"], ["➖", "빼기 minus"], ["🟢", "초록 정상 green ok"], ["🟡", "노랑 대기 yellow pending"],
    ["🔴", "빨강 긴급 red urgent"], ["🔵", "파랑 blue"], ["🟣", "보라 purple"], ["⚫", "검정 black"],
    ["🏁", "완료 결승 finish"], ["🚩", "깃발 표시 flag"], ["📛", "이름표 name badge"], ["🆕", "신규 new"], ["🆗", "확인 ok"], ["🔝", "상단 top"],
  ] },
  { id: "game", label: "게임", items: [
    ["🎮", "게임 패드 game controller"], ["🕹️", "조이스틱 아케이드 joystick arcade"], ["👾", "몬스터 픽셀 레트로 monster pixel retro"], ["🎲", "주사위 확률 랜덤 dice random"],
    ["🧙", "마법사 캐릭터 wizard character"], ["🐉", "드래곤 보스 dragon boss"], ["⚔️", "전투 검 combat sword"], ["🏹", "활 원거리 bow ranged"],
    ["🔮", "마법 수정구 magic crystal"], ["🏰", "성 성채 던전 castle fortress"], ["👺", "적 몬스터 enemy"], ["🪦", "사망 포스트모템 grave postmortem"],
    ["🧱", "블록 벽 타일 brick tile block"], ["⛏️", "채굴 곡괭이 mining pickaxe"], ["🪓", "도끼 벌목 axe"], ["🛞", "바퀴 이동 wheel"],
  ] },
];

const norm = (s: string) => s.toLowerCase().normalize("NFC").trim();

/** Emoji whose keywords contain every word of the query (Korean or English). */
export function searchIcons(query: string, limit = 64): string[] {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const cat of ICON_BANK) {
    for (const [emoji, kw] of cat.items) {
      const k = norm(kw);
      if (!seen.has(emoji) && words.every((w) => k.includes(w))) { seen.add(emoji); out.push(emoji); }
    }
  }
  return out.slice(0, limit);
}

/** A typed or pasted emoji (any single grapheme that isn't a plain letter/number). */
export function asCustomIcon(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  const seg = typeof Intl !== "undefined" && "Segmenter" in Intl
    ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(t)].map((s) => s.segment)
    : [...t];
  if (seg.length !== 1) return null;
  return /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(seg[0]) ? seg[0] : null;
}

const RECENT_KEY = "newtion:recentIcons";
export function recentIcons(): string[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]").slice(0, 16); } catch { return []; }
}
export function rememberIcon(e: string) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([e, ...recentIcons().filter((x) => x !== e)].slice(0, 16))); } catch {}
}
