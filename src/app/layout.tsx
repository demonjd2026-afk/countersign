import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Countersign: receipts in, audited expense report out",
  description:
    "Drop a pile of receipts in any language or currency. An AI model reads them, code checks every number, and you get a report whose totals add up.",
  robots: { index: true, follow: true },
};

export const viewport: Viewport = { themeColor: "#0d1130", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
