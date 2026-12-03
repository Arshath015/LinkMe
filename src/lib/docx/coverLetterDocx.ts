import "server-only";
import { Document, Paragraph, TextRun, ExternalHyperlink } from "docx";
import { DOCX_FONT, DOCX_COLORS, DOCX_SIZES, DOCX_MARGINS } from "./theme";

function hyperlink(label: string, url: string) {
  return new ExternalHyperlink({
    link: url,
    children: [
      new TextRun({ text: label, color: DOCX_COLORS.accent, size: DOCX_SIZES.contact, font: DOCX_FONT, underline: {} }),
    ],
  });
}

function plain(text: string, size = DOCX_SIZES.contact, color = DOCX_COLORS.meta) {
  return new TextRun({ text, size, color, font: DOCX_FONT });
}

export function buildCoverLetterDocx(params: {
  name: string;
  contact: {
    phone: string;
    email: string;
    linkedin: string;
    github: string;
    portfolio: string;
    portfolios?: { label: string; url: string }[];
  };
  salutation: string;
  paragraphs: string[];
  closing: string;
  signOff: string;
}): Document {
  const { name, contact, salutation, paragraphs, closing, signOff } = params;
  const portfolios = contact.portfolios?.length
    ? contact.portfolios
    : contact.portfolio
      ? [{ label: "Portfolio", url: contact.portfolio }]
      : [];

  return new Document({
    sections: [
      {
        properties: { page: { margin: DOCX_MARGINS } },
        children: [
          new Paragraph({
            children: [new TextRun({ text: name, bold: true, size: 32, color: DOCX_COLORS.name, font: DOCX_FONT })],
          }),
          new Paragraph({
            spacing: { after: 240 },
            children: [
              plain(`${contact.phone}  |  `),
              hyperlink(contact.email, `mailto:${contact.email}`),
              plain("  |  "),
              hyperlink("LinkedIn", contact.linkedin),
              plain("  |  "),
              hyperlink("GitHub", contact.github),
              ...portfolios.flatMap((portfolio) => [
                plain("  |  "),
                hyperlink(portfolio.label, portfolio.url),
              ]),
            ],
          }),
          new Paragraph({
            spacing: { after: 160 },
            children: [plain(salutation, DOCX_SIZES.body, DOCX_COLORS.body)],
          }),
          ...paragraphs.map(
            (p) =>
              new Paragraph({
                spacing: { after: 160 },
                children: [plain(p, DOCX_SIZES.body, DOCX_COLORS.body)],
              })
          ),
          new Paragraph({
            spacing: { after: 160 },
            children: [plain(closing, DOCX_SIZES.body, DOCX_COLORS.body)],
          }),
          new Paragraph({
            children: [new TextRun({ text: signOff, bold: true, size: DOCX_SIZES.body, color: DOCX_COLORS.body, font: DOCX_FONT })],
          }),
        ],
      },
    ],
  });
}
