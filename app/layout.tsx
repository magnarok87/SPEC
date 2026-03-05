import "./globals.css";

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
    <html lang="en" style={{ background: "#000000" }}>
      <body className="ui-style-future" style={{ background: "#000000" }}>
        {children}
      </body>
    </html>
  );
}
