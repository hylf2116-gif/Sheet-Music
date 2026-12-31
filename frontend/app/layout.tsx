import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Fraunces, Mrs_Saint_Delafield } from "next/font/google";
import localFont from "next/font/local";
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

// The slogan: handwriting for English, a Song typeface for Chinese. The Chinese file is Noto Serif SC
// (SIL OFL 1.1) with only the characters 同一份乐谱起标注欢迎回来, so changed words need a new file.
const penLatin = Mrs_Saint_Delafield({ variable: "--font-pen", subsets: ["latin"], weight: "400" });

const songZh = localFont({ variable: "--font-song", src: "./fonts/song-slogan.woff2", weight: "700", preload: false });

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
  themeColor: "#071238",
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
      className={`${geistSans.variable} ${geistMono.variable} ${fraunces.variable} ${penLatin.variable} ${songZh.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col"><script dangerouslySetInnerHTML={{ __html: INVITE_SCRIPT }} /><LangProvider>{children}</LangProvider></body>
    </html>
  );
}
