import { ReportReader } from "@/components/report-viewer";

export const metadata = { title: "스프린트 보고서 예시 · Newtion" };

// Fictional data, deliberately independent of the signed-in user's workspace.
const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<title>스튜디오 모노 · 출시 준비</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f3f5f8;color:#172335;font:15px/1.55 system-ui,"Malgun Gothic",sans-serif;letter-spacing:-.025em}
main{max-width:1100px;margin:auto;padding:36px 5% 58px}
header,section,summary,.line,.top{display:flex;align-items:center;justify-content:space-between;gap:12px}
header{border-bottom:1px solid #d8e0e8;padding-bottom:18px;margin-bottom:28px}
.top{font:750 12px system-ui;letter-spacing:.09em}.mark{width:25px;height:25px;display:inline-grid;place-items:center;background:#15645a;color:#fff;border-radius:8px;transform:rotate(-9deg)}
small,p{color:#5b6b80}small{font-size:12px}p,h1,h2{margin:0}h1{font-size:clamp(28px,4vw,42px);line-height:1.2;letter-spacing:-.055em;margin-bottom:12px}
h2{font-size:17px;letter-spacing:-.04em}.hero{align-items:flex-start;flex-wrap:wrap;margin-bottom:26px}
.tag{display:inline-block;border-radius:7px;color:#146353;background:#dff2eb;padding:5px 10px;font-size:12px;font-weight:650}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin:14px 0}
article,aside{border:1px solid #e0e5ec;border-radius:16px;background:white;padding:20px 22px;min-width:0}
strong{display:block;font-size:32px;letter-spacing:-.05em;font-variant-numeric:tabular-nums}strong small{margin-left:5px;font-size:15px;font-weight:500}
aside{background:#114f48;color:white;border-color:#114f48}aside small{color:#c1e9df}
.split{grid-template-columns:1.35fr 1fr}.chart{width:100%;display:block;margin:16px 0 6px}
.track{height:7px;border-radius:4px;background:#edf1f5;overflow:hidden}.track i{display:block;height:100%;background:#168974;border-radius:4px}
.line{margin:20px 0 8px;font-size:14px}b{font-variant-numeric:tabular-nums}
summary{cursor:pointer;padding:15px 0;font-size:14px;font-weight:550}summary:after{content:"+";font:18px system-ui;color:#63738b}details[open] summary:after{content:"−"}details p{padding:0 22px 15px 0;font-size:14px}details{border-top:1px solid #ebeff3}details:first-of-type{margin-top:14px}
@media(max-width:650px){main{padding:22px 14px}.grid{gap:8px}.split{grid-template-columns:1fr}article,aside{padding:14px;border-radius:12px}.stats>*{padding:10px}strong{font-size:24px}strong small{font-size:12px}small{font-size:11px}.top{font-size:10px;gap:6px}.hero p{font-size:14px}.stats .note{display:none}}
</style></head><body><main>
<header><div class="top"><span class="mark">M</span> STUDIO MONO</div><small>가상 프로젝트 · 예시 데이터</small></header>
<section class="hero"><div><h1>출시 준비 현황</h1><p>핵심 기능 구현을 마쳤습니다. 남은 6건은 모바일과 결제 검증에 집중합니다.</p></div><span class="tag">스프린트 08</span></section>
<div class="grid stats">
<aside><small>전체 진행률</small><strong>80<small>%</small></strong><small class="note">지난주 대비 +20%p</small></aside>
<article><small>완료한 작업</small><strong>24<small>/ 30건</small></strong><small class="note">이번 주 6건 완료</small></article>
<article><small>남은 작업</small><strong>6<small>건</small></strong><small class="note">진행 중 4건 · 대기 2건</small></article>
</div><div class="grid split">
<article><section><h2>누적 완료 건수</h2><small>최근 5주</small></section>
<svg class="chart" viewBox="0 0 400 185" role="img" aria-label="누적 완료 작업은 1주차 3건, 2주차 8건, 3주차 11건, 4주차 18건, 5주차 24건">
<defs><linearGradient id="area" x2="0" y2="1"><stop stop-color="#bdebe1"/><stop offset="1" stop-color="#f7fcfb"/></linearGradient></defs>
<path d="M20 29H380M20 70H380M20 111H380M20 152H380" stroke="#e3e9ed" stroke-dasharray="4 4"/>
<path d="M20 137L110 112L200 97L290 62L380 32V152H20Z" fill="url(#area)"/>
<path d="M20 137L110 112L200 97L290 62L380 32" stroke="#168974" stroke-width="3.5" stroke-linejoin="round" fill="none"/>
${[3,8,11,18,24].map((v,i) => `<g text-anchor="middle" font-size="12" transform="translate(${20+i*90},0)"><circle cy="${152-v*5}" r="4.5" fill="#168974" stroke="white" stroke-width="2"/><text y="${139-v*5}" fill="#15645a" font-weight="bold">${v}</text><text y="176" fill="#5b6b80">${i+1}주</text></g>`).join("")}
</svg></article>
<article><h2>영역별 진행률</h2>
${[["핵심 기능",10,10],["모바일 화면",8,10],["결제 검증",6,10]].map(([name,n,total]) => `<div class="line"><span>${name}</span><b>${n} / ${total}</b></div><div class="track"><i style="width:${Number(n)*10}%"></i></div>`).join("")}
</article></div>
<article><section><h2>다음 검토 사항</h2><small>항목을 눌러 펼치세요</small></section>
<details open><summary>01　모바일 화면 점검</summary><p>작은 화면에서 하단 버튼이 키보드에 가리지 않는지 확인하고, 가로 모드의 표 너비를 조정합니다.</p></details>
<details><summary>02　결제 시나리오 검증</summary><p>테스트 결제 환경에서 취소, 재시도, 영수증 표시, 환불 후 상태를 각각 확인합니다.</p></details>
</article></main></body></html>`;

export default function ExamplePage() {
  return <ReportReader report={{ title: "스프린트 보고서 예시", html }} />;
}
