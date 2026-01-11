import "./globals.css";
import DebugCard from "@/components/DebugCard";

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        {children}

        {/* 🔧 Global debug panel */}
        <DebugCard />
      </body>
    </html>
  );
}
