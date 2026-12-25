import type { ResumeContent } from "@fairlead/core";
import { AlignmentType, BorderStyle, Document, ExternalHyperlink, HeadingLevel, LevelFormat, Packer, Paragraph, TabStopType, TextRun, type ParagraphChild } from "docx";
import { resumeLayout, short } from "./resume-layout";

const A4 = { width: 11906, height: 16838 };
const SIDE = 840;

/** Real headings, real lists and no tables or text boxes, so Word, Google Docs and applicant systems read it correctly. */
export async function resumeDocx(content: ResumeContent, scale = 1): Promise<Buffer> {
  const l = resumeLayout(content);
  const pt = (n: number) => Math.round(n * 2 * scale);
  const gap = (n: number) => Math.round(n * 20 * scale);
  const soft = { color: "4A4A4A" };
  const link = (text: string, url: string, size?: number): ParagraphChild => new ExternalHyperlink({ link: url, children: [new TextRun({ text, ...soft, ...(size && { size }) })] });
  const bullet = (text: string) => new Paragraph({ text, numbering: { reference: "bullets", level: 0 }, spacing: { before: gap(1.5) } });
  const children: Paragraph[] = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(l.name)] }),
    ...(l.headline ? [new Paragraph({ children: [new TextRun({ text: l.headline, size: pt(11), ...soft })] })] : []),
    ...l.contact.map((row, r) => new Paragraph({
      spacing: { before: r ? 0 : gap(3) },
      children: row.flatMap((c, i) => [
        ...(i ? [new TextRun({ text: "  |  ", size: pt(9.2), ...soft })] : []),
        c.url ? link(c.text, c.url, pt(9.2)) : new TextRun({ text: c.text, size: pt(9.2), ...soft }),
      ]),
    })),
  ];
  for (const b of l.blocks) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(b.heading)] }));
    if (b.paragraph) children.push(new Paragraph(b.paragraph));
    for (const [k, v] of b.pairs ?? []) children.push(new Paragraph({ spacing: { before: gap(1) }, children: [new TextRun({ text: `${k}: `, bold: true }), new TextRun(v)] }));
    (b.entries ?? []).forEach((e, i) => {
      children.push(new Paragraph({
        keepNext: true, spacing: { before: i ? gap(5) : 0 }, tabStops: [{ type: TabStopType.RIGHT, position: A4.width - 2 * SIDE }],
        children: [new TextRun({ text: e.title, bold: true }), ...(e.aside ? [new TextRun({ text: `\t${e.aside}`, ...soft })] : [])],
      }));
      if (e.note || e.url)
        children.push(new Paragraph({ keepNext: e.bullets.length > 0, children: [new TextRun({ text: `${e.note ?? ""}${e.note && e.url ? "  |  " : ""}`, ...soft }), ...(e.url ? [link(short(e.url), e.url)] : [])] }));
      children.push(...e.bullets.map(bullet));
    });
    children.push(...(b.bullets ?? []).map(bullet));
  }
  const doc = new Document({
    title: `${l.name} Resume`, creator: l.name, description: "",
    styles: {
      default: {
        document: { run: { font: "Arial", size: pt(10), color: "1A1A1A" }, paragraph: { spacing: { line: 264 } } },
        title: { run: { font: "Arial", size: pt(19), bold: true, color: "1A1A1A" }, paragraph: { spacing: { after: 0 } } },
        heading1: {
          run: { font: "Arial", size: pt(10.6), bold: true, color: "1A1A1A" },
          paragraph: { keepNext: true, spacing: { before: gap(9), after: gap(3) }, border: { bottom: { style: BorderStyle.SINGLE, size: 5, color: "9A9A9A", space: 1 } } },
        },
      },
    },
    numbering: { config: [{ reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 220, hanging: 220 } } } }] }] },
    sections: [{ properties: { page: { size: A4, margin: { top: gap(34), bottom: gap(34), left: SIDE, right: SIDE } } }, children }],
  });
  return Packer.toBuffer(doc);
}
