import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import type { ReactNode } from "react";
import { Shell } from "@/components/nav";
import { SIDEBAR_KEY } from "@/lib/nav";
import { Providers } from "@/components/providers";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const grotesk = Space_Grotesk({ subsets: ["latin"], variable: "--font-space-grotesk" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains" });

const title = "wig.fun · Where's It Going?";
const description = "Call where new Solana launches are going. The further it goes, the more you win, and you never lose more than you put at risk.";
const image = { url: "/brand/og-image.png?v=2", width: 1200, height: 630, alt: "wig.fun: Where's It Going?" };

export const metadata: Metadata = {
  // Link previews need absolute image URLs.
  metadataBase: new URL("https://trywig.fun"),
  title,
  description,
  icons: {
    icon: [
      { url: "/brand/favicon-32.png?v=3", sizes: "32x32", type: "image/png" },
      { url: "/brand/wig-logo.svg?v=3", type: "image/svg+xml", sizes: "any" },
    ],
    apple: { url: "/brand/apple-touch-icon.png?v=3", sizes: "180x180" },
  },
  openGraph: { title, description, siteName: "wig.fun", type: "website", images: [image] },
  twitter: { card: "summary_large_image", site: "@trywigdotfun", creator: "@trywigdotfun", title, description, images: [image] },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0E0F12", viewportFit: "cover" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // data-sidebar is set by the script below before React loads.
    <html lang="en" className={`${inter.variable} ${grotesk.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        {/* The saved sidebar width, applied before the first paint so it doesn't jump. */}
        <script dangerouslySetInnerHTML={{ __html: `try{var s=localStorage.getItem(${JSON.stringify(SIDEBAR_KEY)});if(s==="wide"||s==="rail")document.documentElement.dataset.sidebar=s}catch(e){}` }} />
      </head>
      <body>
        <Providers>
          <Shell>{children}</Shell>
        </Providers>
      </body>
    </html>
  );
}
