import { test } from "node:test";
import assert from "node:assert/strict";
import { addr, colIndex, colName, computeSheet, display, literalNumber, parseAddr } from "./formula.ts";

const show = (cells: Record<string, string>, a: string, today?: string) => display(computeSheet(cells, { today })[a]);

test("addresses", () => {
  assert.equal(colName(0), "A");
  assert.equal(colName(25), "Z");
  assert.equal(colName(26), "AA");
  assert.equal(colIndex("AA"), 26);
  assert.deepEqual(parseAddr("$B$3"), { col: 1, row: 2 });
  assert.equal(parseAddr("A0"), null);
  assert.equal(addr(2, 9), "C10");
});

test("SUM / AVERAGE / MIN / MAX / COUNT over ranges skip text and blanks", () => {
  const c = { A1: "10", A2: "20", A3: "메모", A4: "", A5: "30", B1: "=SUM(A1:A5)", B2: "=AVERAGE(A1:A5)", B3: "=MIN(A1:A5)", B4: "=MAX(A1:A5)", B5: "=COUNT(A1:A5)", B6: "=COUNTA(A1:A5)" };
  assert.equal(show(c, "B1"), "60");
  assert.equal(show(c, "B2"), "20");
  assert.equal(show(c, "B3"), "10");
  assert.equal(show(c, "B4"), "30");
  assert.equal(show(c, "B5"), "3");
  assert.equal(show(c, "B6"), "4");
});

test("operators, precedence, percent, concatenation, float noise", () => {
  assert.equal(show({ A1: "=1+2*3^2" }, "A1"), "19");
  assert.equal(show({ A1: "=(1+2)*3" }, "A1"), "9");
  assert.equal(show({ A1: "=-2^2" }, "A1"), "4"); // Excel: unary minus binds first
  assert.equal(show({ A1: "=50%*200" }, "A1"), "100");
  assert.equal(show({ A1: "=0.1+0.2" }, "A1"), "0.3");
  assert.equal(show({ A1: "가격", B1: "1,200", C1: '=A1&": "&B1&"원"' }, "C1"), "가격: 1200원");
});

test("IF, comparisons, AND/OR/NOT, IFERROR", () => {
  const c = { A1: "12", B1: '=IF(A1>10,"많음","적음")', B2: '=IF(A1<=10,"많음","적음")', B3: "=AND(A1>0,A1<20)", B4: "=OR(A1>100,FALSE)", B5: "=NOT(A1=12)", B6: "=IFERROR(A1/0,-1)", B7: '=A1="12"' };
  assert.equal(show(c, "B1"), "많음");
  assert.equal(show(c, "B2"), "적음");
  assert.equal(show(c, "B3"), "TRUE");
  assert.equal(show(c, "B4"), "FALSE");
  assert.equal(show(c, "B5"), "FALSE");
  assert.equal(show(c, "B6"), "-1");
  assert.equal(show(c, "B7"), "TRUE");
});

test("ROUND, ABS, CONCAT, LEN, UPPER, LOWER, TODAY", () => {
  assert.equal(show({ A1: "=ROUND(2.345,2)" }, "A1"), "2.35");
  assert.equal(show({ A1: "=ROUND(-2.5)" }, "A1"), "-3");
  assert.equal(show({ A1: "=ABS(-4)" }, "A1"), "4");
  assert.equal(show({ A1: "a", A2: "b", B1: '=CONCAT(A1:A2,"!")' }, "B1"), "ab!");
  assert.equal(show({ A1: "=LEN(\"한글abc\")" }, "A1"), "5");
  assert.equal(show({ A1: '=UPPER("abc")&LOWER("DEF")' }, "A1"), "ABCdef");
  assert.equal(show({ A1: "=TODAY()" }, "A1", "2026-12-09"), "2026-12-09");
});

test("errors: #DIV/0!, #CYCLE!, #NAME?, #VALUE!, #ERROR!, propagation", () => {
  assert.equal(show({ A1: "=1/0" }, "A1"), "#DIV/0!");
  assert.equal(show({ A1: "=AVERAGE(B1:B3)" }, "A1"), "#DIV/0!");
  const cyc = { A1: "=B1+1", B1: "=A1+1", C1: "=A1*2" };
  assert.equal(show(cyc, "A1"), "#CYCLE!");
  assert.equal(show(cyc, "B1"), "#CYCLE!");
  assert.equal(show(cyc, "C1"), "#CYCLE!");
  assert.equal(show({ A1: "=A1" }, "A1"), "#CYCLE!");
  assert.equal(show({ A1: "=FOO(1)" }, "A1"), "#NAME?");
  assert.equal(show({ A1: "=hello" }, "A1"), "#NAME?");
  assert.equal(show({ A1: "글자", B1: "=A1*2" }, "B1"), "#VALUE!");
  assert.equal(show({ A1: "=1+" }, "A1"), "#ERROR!");
  assert.equal(show({ A1: "=(1" }, "A1"), "#ERROR!");
  assert.equal(show({ A1: '="abc' }, "A1"), "#ERROR!");
  assert.equal(show({ A1: "=1/0", B1: "=A1+1" }, "B1"), "#DIV/0!");
});

test("no code execution: JS-looking input is just an error or text", () => {
  assert.equal(show({ A1: "=constructor.constructor(\"return 1\")()" }, "A1"), "#ERROR!");
  assert.equal(show({ A1: "=alert(1)" }, "A1"), "#NAME?");
  assert.equal(show({ A1: "=__proto__" }, "A1"), "#NAME?");
  assert.equal(show({ A1: "<img src=x onerror=alert(1)>" }, "A1"), "<img src=x onerror=alert(1)>");
});

test("plain values: numbers with commas and %, booleans, text", () => {
  assert.equal(literalNumber("1,234.5"), 1234.5);
  assert.equal(literalNumber("12%"), 0.12);
  assert.equal(literalNumber("12abc"), null);
  assert.equal(show({ A1: "true", B1: "=NOT(A1)" }, "B1"), "FALSE");
  assert.equal(show({ A1: "  " }, "A1"), "  ");
});

test("empty cells count as 0 in arithmetic, '' in text", () => {
  assert.equal(show({ A1: "=B1+5" }, "A1"), "5");
  assert.equal(show({ A1: '=B1&"x"' }, "A1"), "x");
});
