import { Document, Page, Text, View, StyleSheet, Link, Image } from "@react-pdf/renderer";
import fs from "node:fs";
import path from "node:path";
import { Fragment } from "react";
import { registerFonts } from "../fonts";
import { PAGE, COLORS, FONT_SIZES, FONT_FAMILY, LINE_HEIGHT, SECTION_SPACING_PT, BULLET_SPACING_PT } from "../design-tokens";
import type { ProfilePhoto } from "@/lib/knowledge-base/personal";
import type { ResolvedResume } from "@/lib/resume/resolve";

registerFonts();

/**
 * How tightly the page is set. Higher levels progressively trim line height,
 * section spacing and body size before any content is changed.
 */
export type Density = 0 | 1 | 2 | 3;
export const MAX_DENSITY: Density = 3;

const DENSITY: Record<Density, { lineHeight: number; section: number; bullet: number; gap: number; headingGap: number; body: number; marginY: number }> = {
  0: { lineHeight: LINE_HEIGHT, section: SECTION_SPACING_PT, bullet: BULLET_SPACING_PT, gap: 5, headingGap: 5, body: FONT_SIZES.body, marginY: PAGE.marginTopPt },
  1: { lineHeight: 1.15, section: 6, bullet: 1.5, gap: 3.5, headingGap: 4, body: FONT_SIZES.body, marginY: PAGE.marginTopPt },
  2: { lineHeight: 1.12, section: 5, bullet: 1, gap: 2.5, headingGap: 3, body: 10, marginY: 22 },
  3: { lineHeight: 1.06, section: 3.5, bullet: 0.5, gap: 1.5, headingGap: 2, body: 9.5, marginY: 16 },
};

function makeStyles(density: Density) {
  const d = DENSITY[density];
  return StyleSheet.create({
  page: {
    paddingTop: d.marginY,
    paddingBottom: d.marginY,
    paddingLeft: PAGE.marginLeftPt,
    paddingRight: PAGE.marginRightPt,
    fontFamily: FONT_FAMILY,
    fontSize: d.body,
    lineHeight: d.lineHeight,
    color: COLORS.body,
    // Carlito's ligature substitution (fi/ti/ff...) corrupts the PDF's
    // extractable text layer (letters silently drop from copy-paste / ATS
    // parsing) even though the glyphs still look fine on screen. Disabling
    // ligatures keeps the text layer byte-for-byte correct, which matters far
    // more than the cosmetic ligature for a resume meant to be ATS-parsed.
    fontFeatureSettings: { liga: false, rlig: false, calt: false },
  },
  headerRow: { flexDirection: "row", justifyContent: "space-between" },
  headerText: { flexGrow: 1 },
  headerTextCentered: { alignItems: "center" },
  textCenter: { textAlign: "center" },
  name: {
    fontSize: FONT_SIZES.name,
    fontWeight: "bold",
    color: COLORS.name,
    lineHeight: 1,
    marginBottom: 3,
  },
  tagline: {
    fontSize: FONT_SIZES.tagline,
    fontWeight: "bold",
    color: COLORS.heading,
    lineHeight: 1,
    marginBottom: 4,
  },
  contactLine: {
    fontSize: FONT_SIZES.contact,
    color: COLORS.meta,
  },
  contactSep: { color: COLORS.meta },
  link: { color: COLORS.accent, textDecoration: "none" },
  // Sized to roughly match the header text block's height so the photo
  // doesn't force extra header whitespace that pushes content to a 3rd page.
  photo: { width: 64, height: 80, objectFit: "cover", borderRadius: 2 },

  section: { marginTop: d.section },
  sectionHeading: {
    fontSize: FONT_SIZES.sectionHeading,
    fontWeight: "bold",
    color: COLORS.name,
    textTransform: "uppercase",
    borderBottomWidth: 1,
    borderBottomColor: COLORS.rule,
    paddingBottom: 2,
    marginBottom: d.headingGap,
  },
  summaryText: { fontSize: d.body, color: COLORS.bodyMuted, textAlign: "justify" },

  personalDetailsRow: { flexDirection: "row", marginBottom: 1 },
  personalDetailsCell: { width: "50%", paddingRight: 8 },
  personalDetailsLabel: { fontWeight: "bold" },

  expGap: { marginTop: d.gap },
  expHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" },
  expTitleLine: { fontSize: d.body, fontWeight: "bold" },
  expCompany: { color: COLORS.accent },
  expDate: { fontSize: FONT_SIZES.bodySmall, fontStyle: "italic", color: COLORS.meta },
  expContext: { fontSize: d.body, fontStyle: "italic", color: COLORS.bodyMuted, marginTop: 1, marginBottom: 2, textAlign: "justify" },

  bulletRow: { flexDirection: "row", marginTop: d.bullet, paddingRight: 2 },
  bulletDot: { width: 10, fontSize: d.body },
  bulletText: { flex: 1, fontSize: d.body, color: COLORS.body, textAlign: "justify" },

  skillRow: { marginBottom: 3, flexDirection: "row" },
  skillCategory: { fontWeight: "bold", fontSize: d.body },
  skillItems: { fontSize: d.body, color: COLORS.bodyMuted },

  projectItem: { marginBottom: d.gap },
  projectName: { fontSize: d.body, fontWeight: "bold" },
  projectText: { fontSize: d.body, color: COLORS.bodyMuted, marginTop: 1, textAlign: "justify" },

  certRow: { flexDirection: "row", marginTop: 1 },
});
}

type Styles = ReturnType<typeof makeStyles>;
const styleCache = new Map<Density, Styles>();
function stylesFor(density: Density): Styles {
  let styles = styleCache.get(density);
  if (!styles) {
    styles = makeStyles(density);
    styleCache.set(density, styles);
  }
  return styles;
}

function Bullet({ text, s }: { text: string; s: Styles }) {
  return (
    <View style={s.bulletRow} wrap={false}>
      <Text style={s.bulletDot}>{"•"}</Text>
      <Text style={s.bulletText}>{text}</Text>
    </View>
  );
}

function ContactBar({ resume, center, s }: { resume: ResolvedResume; center?: boolean; s: Styles }) {
  const { contact } = resume;
  const portfolios = contact.portfolios?.length
    ? contact.portfolios
    : contact.portfolio
      ? [{ label: "Portfolio", url: contact.portfolio }]
      : [];
  const items = [
    resume.location ? <Text key="location">{resume.location}</Text> : null,
    contact.phone ? <Text key="phone">{contact.phone}</Text> : null,
    contact.email ? <Link key="email" src={`mailto:${contact.email}`} style={s.link}>{contact.email}</Link> : null,
    contact.linkedin ? <Link key="linkedin" src={contact.linkedin} style={s.link}>LinkedIn</Link> : null,
    contact.github ? <Link key="github" src={contact.github} style={s.link}>GitHub</Link> : null,
    ...portfolios.map((portfolio, index) => (
      <Link key={`portfolio-${index}`} src={portfolio.url} style={s.link}>{portfolio.label}</Link>
    )),
  ].filter((item): item is NonNullable<typeof item> => Boolean(item));
  return (
    <Text style={center ? [s.contactLine, s.textCenter] : s.contactLine}>
      {items.map((item, index) => (
        <Fragment key={index}>
          {index > 0 && <Text style={s.contactSep}> | </Text>}
          {item}
        </Fragment>
      ))}
    </Text>
  );
}

export function ResumeDocument({
  resume,
  density = 0,
  photo,
}: {
  resume: ResolvedResume;
  density?: Density;
  photo?: ProfilePhoto;
}) {
  const s = stylesFor(density);
  const isGulf = resume.format === "gulf" && resume.gulfPersonalDetails;
  const gulfPersonalDetails = isGulf
    ? [
        ["Nationality", resume.gulfPersonalDetails!.nationality],
        ["Passport No", resume.gulfPersonalDetails!.passportNo],
        ["Current Location", resume.gulfPersonalDetails!.currentLocationLabel],
        ["Marital Status", resume.gulfPersonalDetails!.maritalStatus],
        ["Availability", resume.gulfPersonalDetails!.availability],
        ["Languages", resume.gulfPersonalDetails!.languages],
        ["Willing to Relocate", resume.gulfPersonalDetails!.willingToRelocate],
      ].filter(([, value]) => value.trim())
    : [];
  const hasGulfDetails = gulfPersonalDetails.length > 0;
  const education = resume.education.filter(
    (entry) => entry.degree || entry.institution || entry.detail || entry.field
  );
  const skills = resume.skills.filter((entry) => entry.category || entry.items.trim());

  // Read the photo into a buffer ourselves rather than handing react-pdf a
  // raw filesystem path: on Windows, react-pdf's path resolver mistakes a
  // drive letter ("D:\...") for a URL scheme and tries to fetch() it as a
  // remote URL, silently failing to load the image. A {data, format} source
  // sidesteps that path parsing entirely and works identically on every OS.
  //
  // The stored path is absolute for the machine that generated the resume, so
  // a resume generated in production and re-saved locally (or the reverse)
  // would silently lose its photo. Fall back to the same file name under this
  // machine's assets folder.
  const photoPath = [
    resume.photoAbsolutePath,
    resume.photoAbsolutePath && path.join(process.cwd(), "src", "data", "assets", resume.photoAbsolutePath.split(/[\/]/).pop() ?? ""),
  ].find((p): p is string => Boolean(p) && fs.existsSync(p as string));
  const photoSource = isGulf
    ? photo
      ? { data: photo.data, format: photo.mimeType === "image/png" ? ("png" as const) : ("jpg" as const) }
      : photoPath
        ? {
            data: fs.readFileSync(photoPath),
            format: path.extname(photoPath).toLowerCase() === ".png" ? ("png" as const) : ("jpg" as const),
          }
        : null
    : null;

  return (
    <Document title={`${resume.name} - Resume`} author={resume.name}>
      <Page size="LETTER" style={s.page} wrap>
        <View style={s.headerRow}>
          <View style={isGulf ? s.headerText : [s.headerText, s.headerTextCentered]}>
            <Text style={isGulf ? s.name : [s.name, s.textCenter]}>{resume.name.toUpperCase()}</Text>
            {resume.tagline.trim() && (
              <Text style={isGulf ? s.tagline : [s.tagline, s.textCenter]}>{resume.tagline}</Text>
            )}
            <ContactBar resume={resume} center={!isGulf} s={s} />
          </View>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf's Image renders directly into the PDF content stream, not the DOM; it has no alt prop */}
          {photoSource && <Image src={photoSource} style={s.photo} />}
        </View>

        {hasGulfDetails && resume.gulfPersonalDetails && (
          <View style={s.section}>
            <Text style={s.sectionHeading} minPresenceAhead={80}>Personal Details</Text>
            {Array.from({ length: Math.ceil(gulfPersonalDetails.length / 2) }, (_, rowIndex) => (
              <View key={rowIndex} style={s.personalDetailsRow}>
                {gulfPersonalDetails.slice(rowIndex * 2, rowIndex * 2 + 2).map(([label, value]) => (
                  <View key={label} style={s.personalDetailsCell}>
                    <Text>
                      <Text style={s.personalDetailsLabel}>{label}: </Text>
                      {value}
                    </Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
        )}

        {resume.summary.trim() && (
          <View style={s.section}>
            <Text style={s.sectionHeading} minPresenceAhead={80}>Summary</Text>
            <Text style={s.summaryText}>{resume.summary}</Text>
          </View>
        )}

        {resume.experience.length > 0 && (
          <View style={s.section}>
            <Text style={s.sectionHeading} minPresenceAhead={80}>Professional Experience</Text>
          {resume.experience.map((exp, i) => (
            <Fragment key={i}>
              {/* The header, its context line and the first bullet are one
                  unbreakable block, so a header can never be stranded alone at
                  the bottom of a page. The remaining bullets flow normally, so
                  a role simply continues onto the next page when it runs out
                  of room instead of jumping there whole and leaving a gap. */}
              <View wrap={false} style={i > 0 ? s.expGap : undefined}>
                <View style={s.expHeaderRow}>
                  <Text style={s.expTitleLine}>
                    {exp.title} <Text style={s.expCompany}>| {exp.company}</Text> | {exp.location}
                  </Text>
                  <Text style={s.expDate}>{exp.dateRange}</Text>
                </View>
                {exp.contextLine && <Text style={s.expContext}>{exp.contextLine}</Text>}
                {exp.bullets.slice(0, 1).map((b, bi) => (
                  <Bullet key={bi} text={b} s={s} />
                ))}
              </View>
              {exp.bullets.slice(1).map((b, bi) => (
                <Bullet key={bi} text={b} s={s} />
              ))}
            </Fragment>
          ))}
          </View>
        )}

        {education.length > 0 && (
          <View style={s.section}>
            <Text style={s.sectionHeading} minPresenceAhead={80}>Education</Text>
            {education.map((e, i) => (
            <View key={i} style={{ marginBottom: 4 }} wrap={false}>
              <Text style={{ fontWeight: "bold" }}>
                {e.degree}
                {e.field ? `, ${e.field}` : ""} {e.detail ? `- ${e.detail}` : ""}
              </Text>
              <Text style={{ color: COLORS.bodyMuted }}>
                {e.institution}, {e.location} | {e.dateRange}
              </Text>
            </View>
          ))}
          </View>
        )}

        {skills.length > 0 && (
          <View style={s.section}>
            <Text style={s.sectionHeading} minPresenceAhead={80}>Key Skills</Text>
            {skills.map((sk, i) => (
            <Text key={i} style={s.skillRow}>
              <Text style={s.skillCategory}>{sk.category}: </Text>
              <Text style={s.skillItems}>{sk.items}</Text>
            </Text>
          ))}
          </View>
        )}

        {resume.projects.length > 0 && (
          <View style={s.section}>
            <Text style={s.sectionHeading} minPresenceAhead={80}>Projects</Text>
            {resume.projects.map((p, i) => (
              <View key={i} style={s.projectItem} wrap={false}>
                <Text style={s.projectName}>
                  {p.name}
                  {p.subtitle ? ` - ${p.subtitle}` : ""}
                  {p.stack ? ` (${p.stack})` : ""}
                </Text>
                <Text style={s.projectText}>{p.text}</Text>
              </View>
            ))}
          </View>
        )}

        {resume.certifications.length > 0 && (
          <View style={s.section}>
            <Text style={s.sectionHeading} minPresenceAhead={80}>Certifications</Text>
            {resume.certifications.map((c, i) => (
              <View key={i} style={s.certRow} wrap={false}>
                <Text style={s.bulletDot}>{"•"}</Text>
                <Text style={s.bulletText}>
                  {c.name}, {c.issuer}
                  {c.detail ? ` - ${c.detail}` : ""}
                </Text>
              </View>
            ))}
          </View>
        )}

        {(resume.customSections ?? []).filter((section) => section.entries.length > 0).map((section) => (
          <View key={section.title} style={s.section}>
            <Text style={s.sectionHeading} minPresenceAhead={80}>
              {section.title}
            </Text>
            {section.entries.map((entry, entryIndex) => {
              const fields = section.fields.filter((field) => entry[field.id]?.trim());
              return (
                <View key={entryIndex} style={s.bulletRow}>
                  <Text style={s.bulletDot}>{"•"}</Text>
                  <Text style={s.bulletText}>
                    {fields.map((field, fieldIndex) => (
                      <Fragment key={field.id}>
                        {fieldIndex > 0 ? " | " : ""}
                        <Text style={{ fontWeight: "bold" }}>{field.label}: </Text>
                        {entry[field.id]}
                      </Fragment>
                    ))}
                  </Text>
                </View>
              );
            })}
          </View>
        ))}
      </Page>
    </Document>
  );
}
