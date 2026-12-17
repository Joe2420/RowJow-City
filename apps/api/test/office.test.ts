import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { officeKind, readOffice } from "../src/gateway/office.js";
import { safeFetch } from "../src/gateway/web.js";

const core = (title: string) => strToU8(`<?xml version="1.0"?><cp:coreProperties xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title></cp:coreProperties>`);
const zip = (files: Record<string, string | Uint8Array>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === "string" ? strToU8(v) : v])));

const para = (text: string, style?: string, list = false) =>
  `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ""}${list ? "<w:numPr><w:ilvl w:val=\"0\"/></w:numPr>" : ""}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const docx = zip({
  "docProps/core.xml": core("Fees &amp; limits"),
  "word/document.xml": `<w:document><w:body>${para("Exchange fees", "Heading1")}${para("Maker fees are lower &lt; taker fees.")}${para("Spot", undefined, true)}${para("Futures", undefined, true)}<w:tbl><w:tr><w:tc>${para("Venue")}</w:tc><w:tc>${para("Fee")}</w:tc></w:tr><w:tr><w:tc>${para("Bybit")}</w:tc><w:tc>${para("0.1% | 0.06%")}</w:tc></w:tr></w:tbl>${para("End.")}</w:body></w:document>`,
});
const pptx = zip({
  "docProps/core.xml": core("Q4 review"),
  "ppt/slides/slide2.xml": `<p:sld><a:p><a:r><a:t>Results</a:t></a:r></a:p><a:p><a:r><a:t>Win rate </a:t></a:r><a:r><a:t>54%</a:t></a:r></a:p></p:sld>`,
  "ppt/slides/slide10.xml": `<p:sld><a:p><a:r><a:t>Next steps</a:t></a:r></a:p></p:sld>`,
  "ppt/slides/slide1.xml": `<p:sld><a:p><a:r><a:t>Welcome</a:t></a:r></a:p></p:sld>`,
  "ppt/slides/_rels/slide2.xml.rels": `<Relationships><Relationship Id="rId2" Target="../notesSlides/notesSlide7.xml"/></Relationships>`,
  "ppt/notesSlides/notesSlide7.xml": `<p:notes><a:p><a:r><a:t>Mention the drawdown.</a:t></a:r></a:p><a:p><a:r><a:t>2</a:t></a:r></a:p></p:notes>`,
});
const xlsx = zip({
  "xl/workbook.xml": `<workbook><sheets><sheet name="Trades" sheetId="1" r:id="rId1"/><sheet name="Empty" sheetId="2" r:id="rId2"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>`,
  "xl/sharedStrings.xml": `<sst><si><t>Coin</t></si><si><t>R</t></si><si><r><t>BTC</t></r><r><t>USDT</t></r></si></sst>`,
  "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="b"><v>1</v></c><c r="C2"><v>1.5</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>ETH</t></is></c><c r="C3"><v>-0.5</v></c></row></sheetData></worksheet>`,
  "xl/worksheets/sheet2.xml": `<worksheet><sheetData/></worksheet>`,
});

describe("Office files for Research", () => {
  it("knows Office files by type, or by name when sent as a download", () => {
    expect(officeKind("application/vnd.openxmlformats-officedocument.wordprocessingml.document; charset=binary", "/x")).toBe("docx");
    expect(officeKind("application/octet-stream", "/files/deck.PPTX")).toBe("pptx");
    expect(officeKind("", "/a/b.xlsx")).toBe("xlsx");
    expect(officeKind("text/html", "/page.docx")).toBeNull();
    expect(officeKind("application/msword", "/old.doc")).toBeNull();
  });

  it("reads a Word file with headings, lists and tables", () => {
    const d = readOffice(docx, "docx");
    expect(d.title).toBe("Fees & limits");
    expect(d.text).toBe([
      "## Exchange fees", "Maker fees are lower < taker fees.", "- Spot", "- Futures",
      "| Venue | Fee |\n| --- | --- |\n| Bybit | 0.1% \\| 0.06% |", "End.",
    ].join("\n\n"));
  });

  it("reads PowerPoint slides in order, with speaker notes", () => {
    const d = readOffice(pptx, "pptx");
    expect(d.title).toBe("Q4 review");
    expect(d.text).toBe("## Slide 1: Welcome\n\n## Slide 2: Results\n- Win rate 54%\nNotes: Mention the drawdown.\n\n## Slide 3: Next steps");
  });

  it("reads Excel sheets as tables and skips empty ones", () => {
    const d = readOffice(xlsx, "xlsx");
    expect(d.text).toBe("## Sheet: Trades\n\n| Coin |  | R |\n| --- | --- | --- |\n| BTCUSDT | TRUE | 1.5 |\n| ETH |  | -0.5 |");
  });

  it("refuses files that are not really Office files, and zip bombs", () => {
    expect(() => readOffice(strToU8("<html>nope</html>"), "docx")).toThrow(/not a Word/);
    const bomb = zipSync({ "word/document.xml": new Uint8Array(40_000_000) }, { level: 9 });
    expect(bomb.length).toBeLessThan(1_000_000);
    expect(() => readOffice(bomb, "docx")).toThrow(/more than we read/);
  });

  it("is used by the page fetcher", async () => {
    const publicDns = async () => ["93.184.216.34"];
    const serve = (body: Uint8Array, type: string) => (async () => new Response(body, { status: 200, headers: { "content-type": type } })) as unknown as typeof fetch;
    const page = await safeFetch("https://example.org/r/q4.pptx", { resolve: publicDns, fetchImpl: serve(pptx, "application/octet-stream") });
    expect(page).toMatchObject({ title: "Q4 review", reader: "office", truncated: false });
    expect(page.text).toContain("Slide 2: Results");
    const sheet = await safeFetch("https://example.org/data", { resolve: publicDns, fetchImpl: serve(xlsx, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") });
    expect(sheet.title).toBe("data");
    await expect(safeFetch("https://example.org/fake.docx", { resolve: publicDns, fetchImpl: serve(strToU8("hello"), "application/octet-stream") })).rejects.toMatchObject({ code: "unsupported_type" });
  });
});
