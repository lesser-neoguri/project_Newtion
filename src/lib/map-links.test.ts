// Run: node --experimental-strip-types --test src/lib/map-links.test.ts
// Synthetic places only. Nothing here touches the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkMapUrl, directionsUrl, openUrl, placeQuery, preferredProvider, previousPlaced, queryFromUrl, sanitizePlace, validatePlace,
} from "./map-links.ts";

const GOOD = [
  ["https://www.google.com/maps/search/?api=1&query=%ED%95%A9%EC%84%B1%20%EC%B9%B4%ED%8E%98", "google"],
  ["https://www.google.com/maps/dir/?api=1&origin=A&destination=B", "google"],
  ["https://www.google.com/maps/place/%ED%95%A9%EC%84%B1+%EC%B9%B4%ED%8E%98/@37.5,127.0,17z", "google"],
  ["https://google.com/maps?q=synthetic", "google"],
  ["https://www.google.co.kr/maps/search/?api=1&query=x", "google"],
  ["https://maps.google.com/?q=synthetic", "google"],
  ["https://maps.app.goo.gl/AbCdEf123", "google"],
  ["https://maps.apple.com/?q=synthetic", "apple"],
  ["https://maps.apple.com/?address=Seoul&ll=37.5,127.0", "apple"],
  ["https://maps.apple.com/place?address=Seoul", "apple"],
  ["https://maps.apple.com/directions?destination=Seoul", "apple"],
  ["https://maps.apple/p/AbC.dEf-1", "apple"],
  ["  https://maps.apple.com/?q=trim  ", "apple"],
] as const;

const BAD = [
  "http://www.google.com/maps/search/?api=1&query=x",          // not https
  "javascript:alert(1)",
  "data:text/html,hi",
  "https://evil.example/maps",
  "https://www.google.com.evil.example/maps",                  // lookalike suffix
  "https://evilgoogle.com/maps",
  "https://maps.apple.com.evil.example/?q=x",
  "https://www.google.com@evil.example/maps",                  // userinfo
  "https://user:pw@www.google.com/maps",
  "https://www.google.com:8443/maps",                          // port
  "https://www.google.com/url?q=https://evil.example",         // open redirect on an allowed host
  "https://www.google.com/search?q=x",                         // not a map path
  "https://maps.google.com/url?q=https://evil.example",
  "https://www.google.com/mapsevil",
  "https://goo.gl/maps/AbC",                                   // retired redirector, not allowed
  "https://maps.app.goo.gl/a/b",
  "https://maps.apple.com/../?q=x",                            // dot segments
  "https://www.google.com/maps/%2e%2e/url?q=https://evil.example",
  "https://maps.apple.com/other",
  "https://evil.example\\@www.google.com/maps",                // backslash trick
  "https://www.google.com/maps search",                        // whitespace
  "https://xn--ggle-0nda.com/maps",                            // punycode lookalike
  "https://www.ɡoogle.com/maps",                               // IDN lookalike
  "//www.google.com/maps",
  "www.google.com/maps",
  "https://www.google.com/maps?" + "a".repeat(2100),
];

test("허용: 명시된 Google/Apple 지도 도메인·경로의 HTTPS 링크", () => {
  for (const [u, provider] of GOOD) {
    const c = checkMapUrl(u);
    assert.ok(c.ok, `${u}: ${!c.ok && c.reason}`);
    assert.equal(c.ok && c.provider, provider, u);
  }
});

test("거부: 다른 도메인·닮은 도메인·http·계정정보·포트·리디렉터·지도 아닌 경로·긴 링크", () => {
  for (const u of BAD) {
    const c = checkMapUrl(u);
    assert.equal(c.ok, false, `should refuse ${u}`);
    assert.ok(!c.ok && c.reason.length > 0);
  }
});

test("저장된 데이터 정리: 허용 안 된 링크는 버리고 이름·주소는 유지, 빈 장소는 없음", () => {
  assert.deepEqual(sanitizePlace({ name: " 합성 카페 ", url: "https://evil.example/maps" }), { name: "합성 카페" });
  assert.equal(sanitizePlace({ name: "  ", url: "javascript:x" }), undefined);
  assert.equal(sanitizePlace("nope"), undefined);
  assert.deepEqual(sanitizePlace({ url: "https://maps.app.goo.gl/AbC" }), { url: "https://maps.app.goo.gl/AbC" });
  assert.equal(sanitizePlace({ name: "가".repeat(300) })!.name!.length, 100);
  assert.equal(validatePlace({ url: "http://maps.google.com" })?.includes("https"), true);
  assert.equal(validatePlace({ name: "합성", url: "" }), null);
});

test("지도 열기: 붙인 링크는 같은 제공자에서 그대로, 아니면 장소 글자로 검색 (제목·메모는 넣지 않음)", () => {
  const p = { name: "합성 카페", address: "서울 합성구 예시로 1" };
  assert.equal(openUrl(p, "google"), "https://www.google.com/maps/search/?api=1&query=%EC%84%9C%EC%9A%B8%20%ED%95%A9%EC%84%B1%EA%B5%AC%20%EC%98%88%EC%8B%9C%EB%A1%9C%201");
  assert.equal(openUrl(p, "apple"), "https://maps.apple.com/?q=%EC%84%9C%EC%9A%B8%20%ED%95%A9%EC%84%B1%EA%B5%AC%20%EC%98%88%EC%8B%9C%EB%A1%9C%201");
  const linked = { name: "합성 카페", url: "https://maps.app.goo.gl/AbC" };
  assert.equal(openUrl(linked, "google"), "https://maps.app.goo.gl/AbC");
  assert.equal(openUrl(linked, "apple"), "https://maps.apple.com/?q=%ED%95%A9%EC%84%B1%20%EC%B9%B4%ED%8E%98");
  assert.equal(openUrl({ url: "https://maps.app.goo.gl/AbC" }, "apple"), null, "short link names no place → nothing to search");
  assert.equal(openUrl(undefined, "google"), null);
  // special characters can't break out of the parameter
  assert.equal(openUrl({ name: "A&destination=evil#x" }, "google"), "https://www.google.com/maps/search/?api=1&query=A%26destination%3Devil%23x");
});

test("링크에서 장소 글자 읽기 (좌표만 있는 링크는 제외)", () => {
  assert.equal(queryFromUrl("https://www.google.com/maps/search/?api=1&query=%ED%95%A9%EC%84%B1"), "합성");
  assert.equal(queryFromUrl("https://www.google.com/maps/place/%ED%95%A9%EC%84%B1+%EC%B9%B4%ED%8E%98/@37.5,127,17z"), "합성 카페");
  assert.equal(queryFromUrl("https://maps.apple.com/?q=%ED%95%A9%EC%84%B1"), "합성");
  assert.equal(queryFromUrl("https://www.google.com/maps/search/?api=1&query=37.5,127.0"), null);
  assert.equal(queryFromUrl("https://evil.example/?q=x"), null);
  assert.equal(placeQuery({ url: "https://maps.apple.com/?address=%EC%84%9C%EC%9A%B8" }), "서울");
});

test("이전 일정 장소부터 길찾기: 같은 날, 앞서 끝난 일정 중 가장 늦은 것", () => {
  const ev = [
    { id: "a", date: "2026-12-10", allDay: false, start: "09:00", end: "10:00", place: { name: "합성 사무실" } },
    { id: "b", date: "2026-12-10", allDay: false, start: "11:00", end: "12:00", place: { name: "합성 카페" } },
    { id: "c", date: "2026-12-10", allDay: false, start: "11:30", end: "13:00", place: { name: "겹침" } },          // overlaps d? ends after d starts
    { id: "n", date: "2026-12-10", allDay: false, start: "12:10", end: "12:20" },                                   // no place
    { id: "x", date: "2026-12-09", allDay: false, start: "20:00", place: { name: "전날" } },
    { id: "z", date: "2026-12-10", allDay: true, place: { name: "종일" } },
  ];
  const d = { id: "d", date: "2026-12-10", allDay: false, start: "12:30", end: "13:30", place: { name: "합성 식당" } };
  assert.equal(previousPlaced(ev, d)?.id, "b");
  assert.equal(previousPlaced(ev, ev[0]), null, "first event of the day");
  assert.equal(previousPlaced(ev, { id: "q", date: "2026-12-10", allDay: true }), null, "all-day has no order");
  const from = previousPlaced(ev, d)!.place;
  assert.equal(directionsUrl(from, d.place, "google"),
    "https://www.google.com/maps/dir/?api=1&origin=%ED%95%A9%EC%84%B1%20%EC%B9%B4%ED%8E%98&destination=%ED%95%A9%EC%84%B1%20%EC%8B%9D%EB%8B%B9");
  assert.equal(directionsUrl(from, d.place, "apple"),
    "https://maps.apple.com/?saddr=%ED%95%A9%EC%84%B1%20%EC%B9%B4%ED%8E%98&daddr=%ED%95%A9%EC%84%B1%20%EC%8B%9D%EB%8B%B9");
  assert.equal(directionsUrl(undefined, d.place, "google"), null, "no 'from my location'");
  assert.equal(directionsUrl({ name: "같음" }, { name: "같음" }, "google"), null);
});

test("기본 제공자: Apple 기기는 Apple 지도", () => {
  assert.equal(preferredProvider("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)"), "apple");
  assert.equal(preferredProvider("Mozilla/5.0 (Linux; Android 14)"), "google");
});
