import { Document, Page, Text, StyleSheet, Link } from "@react-pdf/renderer";
import { registerFonts } from "../fonts";
import { PAGE, COLORS, FONT_SIZES, FONT_FAMILY, LINE_HEIGHT } from "../design-tokens";

registerFonts();

const s = StyleSheet.create({
  page: {
    paddingTop: PAGE.marginTopPt,
    paddingBottom: PAGE.marginBottomPt,
    paddingLeft: PAGE.marginLeftPt,
    paddingRight: PAGE.marginRightPt,
    fontFamily: FONT_FAMILY,
    fontSize: FONT_SIZES.body,
    lineHeight: LINE_HEIGHT,
    color: COLORS.body,
    fontFeatureSettings: { liga: false, rlig: false, calt: false },
  },
  name: { fontSize: 16, fontWeight: "bold", color: COLORS.name, lineHeight: 1, marginBottom: 4 },
  contactLine: { fontSize: FONT_SIZES.contact, color: COLORS.meta, marginBottom: 14 },
  link: { color: COLORS.accent, textDecoration: "none" },
  paragraph: { marginBottom: 10, fontSize: FONT_SIZES.body, color: COLORS.body },
  signOff: { marginTop: 4, fontWeight: "bold" },
});

export function CoverLetterDocument({
  name,
  contact,
  salutation,
  paragraphs,
  closing,
  signOff,
}: {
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
}) {
  const portfolios = contact.portfolios?.length
    ? contact.portfolios
    : contact.portfolio
      ? [{ label: "Portfolio", url: contact.portfolio }]
      : [];
  return (
    <Document title={`${name} - Cover Letter`} author={name}>
      <Page size="LETTER" style={s.page}>
        <Text style={s.name}>{name}</Text>
        <Text style={s.contactLine}>
          {contact.phone}
          <Text> | </Text>
          <Link src={`mailto:${contact.email}`} style={s.link}>
            {contact.email}
          </Link>
          <Text> | </Text>
          <Link src={contact.linkedin} style={s.link}>
            LinkedIn
          </Link>
          <Text> | </Text>
          <Link src={contact.github} style={s.link}>
            GitHub
          </Link>
          {portfolios.map((portfolio) => (
            <Text key={portfolio.url}>
              {" | "}
              <Link src={portfolio.url} style={s.link}>{portfolio.label}</Link>
            </Text>
          ))}
        </Text>

        <Text style={s.paragraph}>{salutation}</Text>
        {paragraphs.map((p, i) => (
          <Text key={i} style={s.paragraph}>
            {p}
          </Text>
        ))}
        <Text style={s.paragraph}>{closing}</Text>
        <Text style={s.signOff}>{signOff}</Text>
      </Page>
    </Document>
  );
}
