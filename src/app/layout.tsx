import type { Metadata, Viewport } from "next";
import {
  Cormorant_Garamond,
  Figtree,
  JetBrains_Mono,
  Noto_Sans_Bengali,
  Unbounded,
} from "next/font/google";
import type { ReactNode } from "react";
import { PersistentShellLayers } from "@/components/layouts/persistent-shell-layers";
import { AppProviders } from "@/providers/app-providers";
import "@/styles/globals.css";

const figtree = Figtree({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-figtree",
  display: "swap",
});

const unbounded = Unbounded({
  subsets: ["latin"],
  weight: ["600", "700"],
  variable: "--font-unbounded",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["500", "600"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

const notoSansBengali = Noto_Sans_Bengali({
  subsets: ["bengali"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-noto-bengali",
  display: "swap",
});

const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  style: ["normal", "italic"],
  variable: "--font-editorial",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: "#0e1013",
  colorScheme: "dark",
};

export const metadata: Metadata = {
  title: {
    default: "DuoVerse",
    template: "%s · DuoVerse",
  },
  description:
    "Social gaming web app built for two friends to play, talk in party voice, and track streaks together.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const fontClasses = `${figtree.variable} ${unbounded.variable} ${jetbrainsMono.variable} ${notoSansBengali.variable} ${cormorant.variable}`;

  return (
    <html lang="en" className={fontClasses} data-reduce-motion="system">
      <body>
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <AppProviders>
          {children}
          <PersistentShellLayers />
        </AppProviders>
      </body>
    </html>
  );
}
