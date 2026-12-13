import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Countersign: zero-guess expense reports",
  description:
    "Drop a pile of receipts in any language or currency. An AI model reads them, code proves every number, and you get a report whose totals add up.",
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0a0d28" },
    { media: "(prefers-color-scheme: light)", color: "#f3f4fc" },
  ],
  width: "device-width",
  initialScale: 1,
};

/** Runs before first paint so the page never flashes the wrong theme. Static text, no user input. */
const THEME_BOOT = `try{var t=localStorage.getItem("countersign:theme");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme="dark"}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body className="antialiased">
        <div className="backdrop" aria-hidden />
        {children}
      </body>
    </html>
  );
}
