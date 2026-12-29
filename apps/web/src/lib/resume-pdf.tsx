import type { ResumeContent } from "@fairlead/core";
import { Document, Font, Link, Page, renderToBuffer, Text, View } from "@react-pdf/renderer";
import { printable as t, resumeLayout, short, type Layout } from "./resume-layout";

// Breaking words with hyphens confuses the software that reads resumes.
Font.registerHyphenationCallback((word) => [word]);

const INK = "#1a1a1a";
const SOFT = "#4a4a4a";

function Resume({ layout: l, scale: s }: { layout: Layout; scale: number }) {
  const size = 10 * s;
  const bold = { fontFamily: "Helvetica-Bold" } as const;
  const bullet = (text: string, i: number) => (
    <View key={i} style={{ flexDirection: "row", marginTop: 1.6 * s }} wrap={false}>
      <Text style={{ width: 10 * s }}>•</Text><Text style={{ flex: 1 }}>{t(text)}</Text>
    </View>
  );
  return (
    <Document title={t(`${l.name} Resume`)} author={t(l.name)} language="en">
      <Page size="A4" style={{ paddingVertical: 34 * s, paddingHorizontal: 42 * s, fontFamily: "Helvetica", fontSize: size, lineHeight: 1.32, color: INK }}>
        <Text style={{ ...bold, fontSize: 19 * s, lineHeight: 1.2 }}>{t(l.name)}</Text>
        {l.headline ? <Text style={{ fontSize: 11 * s, marginTop: 2 * s, color: SOFT }}>{t(l.headline)}</Text> : null}
        {l.contact.map((row, r) => (
          <Text key={r} style={{ marginTop: r ? 0 : 4 * s, fontSize: 9.2 * s, color: SOFT }}>
            {row.flatMap((c, i) => [
              i ? "  |  " : "",
              c.url ? <Link key={c.text} src={c.url} style={{ color: SOFT, textDecoration: "none" }}>{t(c.text)}</Link> : t(c.text),
            ])}
          </Text>
        ))}
        {l.blocks.map((b) => (
          <View key={b.heading} style={{ marginTop: 9 * s }}>
            <Text minPresenceAhead={36} style={{ ...bold, fontSize: 10.6 * s, borderBottomWidth: 0.7, borderBottomColor: "#9a9a9a", paddingBottom: 1.5 * s, marginBottom: 3 * s }}>{b.heading}</Text>
            {b.paragraph ? <Text>{t(b.paragraph)}</Text> : null}
            {b.pairs?.map(([k, v]) => <Text key={k} style={{ marginTop: 1.2 * s }}><Text style={bold}>{t(k)}: </Text>{t(v)}</Text>)}
            {b.entries?.map((e, i) => (
              <View key={i} style={{ marginTop: i ? 5 * s : 0 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between" }} minPresenceAhead={24}>
                  <Text style={{ ...bold, flex: 1 }}>{t(e.title)}</Text><Text style={{ color: SOFT }}>{t(e.aside)}</Text>
                </View>
                {e.note || e.url ? (
                  <Text style={{ color: SOFT }}>{t(e.note ?? "")}{e.note && e.url ? "  |  " : ""}{e.url ? <Link src={e.url} style={{ color: SOFT, textDecoration: "none" }}>{t(short(e.url))}</Link> : null}</Text>
                ) : null}
                {e.bullets.map(bullet)}
              </View>
            ))}
            {b.bullets?.map(bullet)}
          </View>
        ))}
      </Page>
    </Document>
  );
}

const SCALES = [1, 0.96, 0.92, 0.89];
const pages = (pdf: Buffer) => pdf.toString("latin1").match(/\/Type \/Page\b(?!s)/g)?.length ?? 0;

/** Tightens the layout slightly to fit one page. Text never goes below 8.9 points; past that it runs to a second page. */
export async function resumePdf(content: ResumeContent): Promise<{ file: Buffer; pages: number; scale: number }> {
  const layout = resumeLayout(content);
  for (const scale of SCALES) {
    const file = await renderToBuffer(<Resume layout={layout} scale={scale} />);
    if (pages(file) === 1) return { file, pages: 1, scale };
  }
  const file = await renderToBuffer(<Resume layout={layout} scale={1} />);
  return { file, pages: pages(file), scale: 1 };
}
