import {
  DM_Sans,
  IBM_Plex_Sans,
  Lato,
  Manrope,
  Montserrat,
  Nunito_Sans,
  Open_Sans,
  Outfit,
  Plus_Jakarta_Sans,
  Poppins,
  Roboto,
  Source_Sans_3,
  Work_Sans,
} from "next/font/google";
import type { BrandFont } from "./brand";

/**
 * Fonts a brand can pick. next/font self-hosts them at build time; with preload off,
 * a browser only downloads the one the brand uses.
 */
// next/font needs each loader assigned to its own module-level const, with literal options.
const dmSans = DM_Sans({ subsets: ["latin"], display: "swap", preload: false });
const ibmPlexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  weight: ["400", "500", "600"],
});
const lato = Lato({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  weight: ["400", "700"],
});
const manrope = Manrope({
  subsets: ["latin"],
  display: "swap",
  preload: false,
});
const montserrat = Montserrat({
  subsets: ["latin"],
  display: "swap",
  preload: false,
});
const nunitoSans = Nunito_Sans({
  subsets: ["latin"],
  display: "swap",
  preload: false,
});
const openSans = Open_Sans({
  subsets: ["latin"],
  display: "swap",
  preload: false,
});
const outfit = Outfit({ subsets: ["latin"], display: "swap", preload: false });
const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  display: "swap",
  preload: false,
});
const poppins = Poppins({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  weight: ["400", "500", "600"],
});
const roboto = Roboto({ subsets: ["latin"], display: "swap", preload: false });
const sourceSans3 = Source_Sans_3({
  subsets: ["latin"],
  display: "swap",
  preload: false,
});
const workSans = Work_Sans({
  subsets: ["latin"],
  display: "swap",
  preload: false,
});

const LOADED: Record<BrandFont, { style: { fontFamily: string } }> = {
  "DM Sans": dmSans,
  "IBM Plex Sans": ibmPlexSans,
  Lato: lato,
  Manrope: manrope,
  Montserrat: montserrat,
  "Nunito Sans": nunitoSans,
  "Open Sans": openSans,
  Outfit: outfit,
  "Plus Jakarta Sans": plusJakartaSans,
  Poppins: poppins,
  Roboto: roboto,
  "Source Sans 3": sourceSans3,
  "Work Sans": workSans,
};

/** CSS font-family for a brand font, or "" for Spool's own. */
export function brandFontFamily(font: BrandFont | ""): string {
  return font ? LOADED[font].style.fontFamily : "";
}
