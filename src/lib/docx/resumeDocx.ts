import "server-only";
import {
  Document,
  Paragraph,
  TextRun,
  BorderStyle,
  ExternalHyperlink,
  AlignmentType,
  ImageRun,
  Table,
  TableRow,
  TableCell,
  WidthType,
  convertInchesToTwip,
} from "docx";
import fs from "node:fs";
import { DOCX_FONT, DOCX_COLORS, DOCX_SIZES, DOCX_MARGINS } from "./theme";
import type { ProfilePhoto } from "@/lib/knowledge-base/personal";
import type { ResolvedResume } from "@/lib/resume/resolve";

function sectionHeading(text: string) {
  return new Paragraph({
    spacing: { before: 200, after: 100 },
    border: {
      bottom: { style: BorderStyle.SINGLE, size: 6, color: DOCX_COLORS.name },
    },
    children: [
      new TextRun({
        text: text.toUpperCase(),
        bold: true,
        size: DOCX_SIZES.sectionHeading,
        color: DOCX_COLORS.name,
        font: DOCX_FONT,
      }),
    ],
  });
}

function bullet(text: string) {
  return new Paragraph({
    bullet: { level: 0 },
    spacing: { after: 40 },
    children: [new TextRun({ text, size: DOCX_SIZES.body, color: DOCX_COLORS.body, font: DOCX_FONT })],
  });
}

function hyperlink(label: string, url: string) {
  return new ExternalHyperlink({
    link: url,
    children: [
      new TextRun({
        text: label,
        color: DOCX_COLORS.accent,
        size: DOCX_SIZES.contact,
        font: DOCX_FONT,
        underline: {},
      }),
    ],
  });
}

function plain(text: string, opts: { size?: number; color?: string; bold?: boolean; italics?: boolean } = {}) {
  return new TextRun({
    text,
    size: opts.size ?? DOCX_SIZES.contact,
    color: opts.color ?? DOCX_COLORS.meta,
    bold: opts.bold,
    italics: opts.italics,
    font: DOCX_FONT,
  });
}

export function buildResumeDocx(resume: ResolvedResume, photo?: ProfilePhoto): Document {
  const contactItems: (TextRun | ExternalHyperlink)[] = [];
  if (resume.location) contactItems.push(plain(resume.location));
  if (resume.contact.phone) contactItems.push(plain(resume.contact.phone));
  if (resume.contact.email) contactItems.push(hyperlink(resume.contact.email, `mailto:${resume.contact.email}`));
  if (resume.contact.linkedin) contactItems.push(hyperlink("LinkedIn", resume.contact.linkedin));
  if (resume.contact.github) contactItems.push(hyperlink("GitHub", resume.contact.github));
  const portfolios = resume.contact.portfolios?.length
    ? resume.contact.portfolios
    : resume.contact.portfolio
      ? [{ label: "Portfolio", url: resume.contact.portfolio }]
      : [];
  for (const portfolio of portfolios) {
    contactItems.push(hyperlink(portfolio.label, portfolio.url));
  }

  const headerChildren = [
    new Paragraph({
      children: [
        new TextRun({
          text: resume.name.toUpperCase(),
          bold: true,
          size: DOCX_SIZES.name,
          color: DOCX_COLORS.name,
          font: DOCX_FONT,
        }),
      ],
    }),
    ...(resume.tagline.trim()
      ? [new Paragraph({
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: resume.tagline,
          bold: true,
          size: DOCX_SIZES.tagline,
          color: DOCX_COLORS.heading,
          font: DOCX_FONT,
        }),
      ],
      })]
      : []),
    ...(contactItems.length > 0
      ? [new Paragraph({
      spacing: { after: 100 },
      children: contactItems.flatMap((item, index) => index === 0 ? [item] : [plain("  |  "), item]),
      })]
      : []),
  ];

  const bodyChildren: (Paragraph | Table)[] = [];
  const education = resume.education.filter(
    (entry) => entry.degree || entry.institution || entry.detail || entry.field
  );
  const skills = resume.skills.filter((entry) => entry.category || entry.items.trim());

  if (resume.format === "gulf" && resume.gulfPersonalDetails) {
    const details = [
      ["Nationality", resume.gulfPersonalDetails.nationality],
      ["Passport No", resume.gulfPersonalDetails.passportNo],
      ["Current Location", resume.gulfPersonalDetails.currentLocationLabel],
      ["Marital Status", resume.gulfPersonalDetails.maritalStatus],
      ["Availability", resume.gulfPersonalDetails.availability],
      ["Languages", resume.gulfPersonalDetails.languages],
      ["Willing to Relocate", resume.gulfPersonalDetails.willingToRelocate],
    ].filter(([, value]) => value.trim());
    if (details.length > 0) {
      bodyChildren.push(sectionHeading("Personal Details"));
      const personalDetailRows: TableRow[] = [];
      for (let index = 0; index < details.length; index += 2) {
        const rowDetails = details.slice(index, index + 2);
        const cells = rowDetails.map(([label, value]) =>
          new TableCell({
            width: { size: 50, type: WidthType.PERCENTAGE },
            children: [
              new Paragraph({
                spacing: { after: 40 },
                children: [
                  plain(`${label}: `, { bold: true, color: DOCX_COLORS.body, size: DOCX_SIZES.body }),
                  plain(value, { color: DOCX_COLORS.body, size: DOCX_SIZES.body }),
                ],
              }),
            ],
          })
        );
        if (cells.length === 1) {
          cells.push(
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              children: [new Paragraph({})],
            })
          );
        }
        personalDetailRows.push(new TableRow({ children: cells }));
      }
      bodyChildren.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          columnWidths: [50, 50],
          borders: {
            top: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
            bottom: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
            left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
            right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
            insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
            insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
          },
          rows: personalDetailRows,
        })
      );
    }
  }

  if (resume.summary.trim()) {
    bodyChildren.push(
      sectionHeading("Summary"),
      new Paragraph({
      spacing: { after: 100 },
      children: [plain(resume.summary, { color: DOCX_COLORS.bodyMuted, size: DOCX_SIZES.body })],
      })
    );
  }
  if (resume.experience.length > 0) bodyChildren.push(sectionHeading("Professional Experience"));

  for (const exp of resume.experience) {
    bodyChildren.push(
      new Paragraph({
        spacing: { before: 100 },
        tabStops: [{ type: "right" as const, position: convertInchesToTwip(7.1) }],
        children: [
          plain(`${exp.title} | `, { bold: true, color: DOCX_COLORS.body, size: DOCX_SIZES.jobTitle }),
          plain(`${exp.company}`, { bold: true, color: DOCX_COLORS.accent, size: DOCX_SIZES.jobTitle }),
          plain(` | ${exp.location}\t`, { bold: true, color: DOCX_COLORS.body, size: DOCX_SIZES.jobTitle }),
          plain(exp.dateRange, { italics: true, color: DOCX_COLORS.meta, size: DOCX_SIZES.bodySmall }),
        ],
      })
    );
    if (exp.contextLine) {
      bodyChildren.push(
        new Paragraph({
          children: [plain(exp.contextLine, { italics: true, color: DOCX_COLORS.bodyMuted, size: DOCX_SIZES.body })],
        })
      );
    }
    for (const b of exp.bullets) bodyChildren.push(bullet(b));
  }

  if (education.length > 0) bodyChildren.push(sectionHeading("Education"));
  for (const e of education) {
    bodyChildren.push(
      new Paragraph({
        spacing: { before: 60 },
        children: [
          plain(`${e.degree}${e.field ? `, ${e.field}` : ""}${e.detail ? ` - ${e.detail}` : ""}`, {
            bold: true,
            color: DOCX_COLORS.body,
            size: DOCX_SIZES.body,
          }),
        ],
      }),
      new Paragraph({
        children: [
          plain(`${e.institution}, ${e.location} | ${e.dateRange}`, {
            color: DOCX_COLORS.bodyMuted,
            size: DOCX_SIZES.body,
          }),
        ],
      })
    );
  }

  if (skills.length > 0) bodyChildren.push(sectionHeading("Key Skills"));
  for (const sk of skills) {
    bodyChildren.push(
      new Paragraph({
        spacing: { after: 40 },
        children: [
          plain(`${sk.category}: `, { bold: true, color: DOCX_COLORS.body, size: DOCX_SIZES.body }),
          plain(sk.items, { color: DOCX_COLORS.bodyMuted, size: DOCX_SIZES.body }),
        ],
      })
    );
  }

  if (resume.projects.length > 0) {
    bodyChildren.push(sectionHeading("Projects"));
    for (const p of resume.projects) {
      bodyChildren.push(
        new Paragraph({
          spacing: { before: 60 },
          children: [
            plain(`${p.name}${p.subtitle ? ` - ${p.subtitle}` : ""}${p.stack ? ` (${p.stack})` : ""}`, {
              bold: true,
              color: DOCX_COLORS.body,
              size: DOCX_SIZES.jobTitle,
            }),
          ],
        }),
        new Paragraph({
          children: [plain(p.text, { color: DOCX_COLORS.bodyMuted, size: DOCX_SIZES.body })],
        })
      );
    }
  }

  if (resume.certifications.length > 0) {
    bodyChildren.push(sectionHeading("Certifications"));
    for (const c of resume.certifications) {
      bodyChildren.push(bullet(`${c.name}, ${c.issuer}${c.detail ? ` - ${c.detail}` : ""}`));
    }
  }

  for (const section of (resume.customSections ?? []).filter((item) => item.entries.length > 0)) {
    bodyChildren.push(sectionHeading(section.title));
    for (const entry of section.entries) {
      const fields = section.fields.filter((field) => entry[field.id]?.trim());
      const children: TextRun[] = [];
      fields.forEach((field, index) => {
        if (index > 0) children.push(plain(" | ", { color: DOCX_COLORS.bodyMuted, size: DOCX_SIZES.body }));
        children.push(
          plain(`${field.label}: `, { bold: true, color: DOCX_COLORS.body, size: DOCX_SIZES.body }),
          plain(entry[field.id], { color: DOCX_COLORS.bodyMuted, size: DOCX_SIZES.body })
        );
      });
      if (children.length > 0) {
        bodyChildren.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 40 },
            children,
          })
        );
      }
    }
  }

  // Gulf format: name/tagline/contact on the left, photo on the right, via a
  // borderless single-row table (docx has no flexbox - this is the standard
  // way to lay out a header with a photo in OOXML).
  let headerBlock: (Paragraph | Table)[] = headerChildren;
  const staticPhotoPath =
    !photo && resume.photoAbsolutePath && fs.existsSync(resume.photoAbsolutePath)
      ? resume.photoAbsolutePath
      : undefined;
  if (resume.format === "gulf" && (photo || staticPhotoPath)) {
    const imageData = photo?.data ?? fs.readFileSync(staticPhotoPath!);
    const imageType =
      photo?.mimeType === "image/png" ||
      (!photo && staticPhotoPath?.toLowerCase().endsWith(".png"))
        ? "png"
        : "jpg";
    headerBlock = [
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: {
          top: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
          bottom: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
          left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
          right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
          insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
          insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
        },
        rows: [
          new TableRow({
            children: [
              new TableCell({
                width: { size: 78, type: WidthType.PERCENTAGE },
                children: headerChildren,
              }),
              new TableCell({
                width: { size: 22, type: WidthType.PERCENTAGE },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.RIGHT,
                    children: [
                      new ImageRun({
                        type: imageType,
                        data: imageData,
                        transformation: { width: 90, height: 112 },
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    ];
  }

  return new Document({
    sections: [
      {
        properties: {
          page: {
            margin: DOCX_MARGINS,
          },
        },
        children: [...headerBlock, ...bodyChildren],
      },
    ],
  });
}
