import "./globals.css";
import type { Metadata, Viewport } from "next";

export const metadata: Metadata = { title: "SPEC" };

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#000000",
};

// Use system fonts instead of Google Fonts to avoid build failures
// Inter font from Google Fonts can be re-enabled once network is stable
// import { Inter } from "next/font/google";
// const inter = Inter({
//   subsets: ["latin"],
//   display: "swap",
//   variable: "--font-inter",
// });

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" style={{ background: "#000000" }} suppressHydrationWarning>
      <body>
        {children}
      </body>
    </html>
  );
}
