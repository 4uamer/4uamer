// Export the finished document as a Word (.docx) file.
import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType } from "docx";

function runs(text) {
  // **bold**, *italic* and _italic_ inline formatting.
  const out = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|_[^_]+_)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(new TextRun(text.slice(last, m.index)));
    const t = m[0];
    if (t.startsWith("**")) out.push(new TextRun({ text: t.slice(2, -2), bold: true }));
    else out.push(new TextRun({ text: t.slice(1, -1), italics: true }));
    last = m.index + t.length;
  }
  if (last < text.length) out.push(new TextRun(text.slice(last)));
  return out;
}

export async function markdownToDocx(md, { title, font = "Arial", size = 12, spacing = 1.5 } = {}) {
  const children = [];
  let inRefs = false;
  for (const raw of md.replace(/\r/g, "").split(/\n{2,}|\n(?=#|[-*] |\d+\. )/)) {
    const block = raw.trim();
    if (!block) continue;
    const h = block.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const level = h[1].length;
      inRefs = /^(references|reference list|bibliography|works cited)$/i.test(h[2].trim());
      children.push(
        new Paragraph({
          heading: [HeadingLevel.TITLE, HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][level - 1],
          alignment: level === 1 ? AlignmentType.CENTER : AlignmentType.LEFT,
          children: runs(h[2]),
        })
      );
      continue;
    }
    const bullet = block.match(/^[-*]\s+([\s\S]*)$/);
    const numbered = block.match(/^\d+\.\s+([\s\S]*)$/);
    const text = (bullet?.[1] || numbered?.[1] || block).replace(/\n/g, " ");
    children.push(
      new Paragraph({
        children: runs(text),
        bullet: bullet ? { level: 0 } : undefined,
        // Hanging indent for reference lists, justified body text.
        indent: inRefs ? { left: 720, hanging: 720 } : undefined,
        alignment: inRefs ? AlignmentType.LEFT : AlignmentType.JUSTIFIED,
        spacing: { line: Math.round(240 * spacing), after: 160 },
      })
    );
  }
  const doc = new Document({
    creator: "Assignment Studio",
    title: title || "Assignment",
    styles: { default: { document: { run: { font, size: size * 2 } } } },
    sections: [{ children }],
  });
  return Packer.toBuffer(doc);
}
