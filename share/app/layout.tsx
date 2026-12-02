import type { Metadata, Viewport } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const grotesk = Space_Grotesk({ subsets: ["latin"], weight: ["600"], variable: "--font-grotesk", display: "swap" });

function siteUrl(): URL {
  try {
    return new URL((process.env.PUBLIC_BASE_URL ?? "").trim() || "https://spool.cam");
  } catch {
    return new URL("https://spool.cam");
  }
}

export const metadata: Metadata = {
  metadataBase: siteUrl(),
  title: "Spool",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0E0F11",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${grotesk.variable}`}>
      <body>{children}</body>
    </html>
  );
}
