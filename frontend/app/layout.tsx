import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Fraunces } from "next/font/google";
import "./globals.css";
import { LangProvider } from "../lib/i18n";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

// Serif for the room's numbers and titles (Clear Paper style)
const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
  weight: ["500"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const DESCRIPTION = "打开同一份乐谱，一起标记。";

// An invitation link must not flash the home page while the app loads: globals.css shows a
// spinner instead as long as <html data-invite> is set (page.tsx removes it).
const INVITE_SCRIPT = "if(/[?&]room=/.test(location.search))document.documentElement.dataset.invite='1'";

export const metadata: Metadata = {
  // The link preview (chat apps, social sites) needs full addresses
  metadataBase: new URL("https://uninomusic.com"),
  title: "Unino · 一起看谱上课",
  description: DESCRIPTION,
  openGraph: { type: "website", siteName: "Unino", title: "Unino · 一起看谱上课", description: DESCRIPTION },
  twitter: { card: "summary_large_image" },
  applicationName: "Unino",
  // iPhone/iPad "Add to Home Screen": open full screen like an app
  appleWebApp: { capable: true, title: "Unino", statusBarStyle: "black-translucent" },
};

// Phones/iPad: fit the device width, allow content under the notch (safe-area padding is added where needed).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#17130f",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${fraunces.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col"><script dangerouslySetInnerHTML={{ __html: INVITE_SCRIPT }} /><LangProvider>{children}</LangProvider></body>
    </html>
  );
}
