import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { ServiceWorkerRegister } from "@/components/pwa/service-worker-register";
import { InstallPrompt } from "@/components/pwa/install-prompt";
import { Toaster } from "@/components/ui/sonner";

const geistSans = localFont({
  src: "../fonts/Geist-latin-wght-normal.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
  style: "normal",
  display: "swap",
  fallback: ["system-ui", "arial"],
  adjustFontFallback: "Arial",
});

const geistMono = localFont({
  src: "../fonts/GeistMono-latin-wght-normal.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
  style: "normal",
  display: "swap",
  fallback: ["ui-monospace", "SFMono-Regular", "Roboto Mono", "Menlo", "Monaco", "Liberation Mono", "DejaVu Sans Mono", "Courier New", "monospace"],
  adjustFontFallback: "Arial",
});

const lora = localFont({
  src: "../fonts/Lora-latin-wght-normal.woff2",
  variable: "--font-heading",
  weight: "400 700",
  style: "normal",
  display: "swap",
  fallback: ["serif"],
  adjustFontFallback: "Times New Roman",
});

const dmSans = localFont({
  src: "../fonts/DMSans-latin-wght-normal.woff2",
  variable: "--font-body",
  weight: "300 700",
  style: "normal",
  display: "swap",
  fallback: ["system-ui", "arial"],
  adjustFontFallback: "Arial",
});

export const metadata: Metadata = {
  title: "Skylite - Family Calendar",
  description: "A smart family calendar that keeps everyone in sync",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#3B82F6" />
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
        <link rel="icon" type="image/svg+xml" href="/icons/icon.svg" />
        <meta name="mobile-web-app-capable" content="yes" />
        <link rel="stylesheet" href="/themes.css" />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${lora.variable} ${dmSans.variable} antialiased`}
      >
        <script dangerouslySetInnerHTML={{ __html: `
  (function() {
    try {
      var mode = localStorage.getItem('skylite-theme-mode');
      if (mode && mode !== 'auto' && ['dark','high-contrast','sepia','pastel'].indexOf(mode) !== -1) {
        document.documentElement.classList.add(mode);
      } else if (!mode) {
        document.documentElement.classList.add('pastel');
      }
    } catch(e) {}
  })();
`}} />
        {children}
        <Toaster position="top-center" />
        <ServiceWorkerRegister />
        <InstallPrompt />
      </body>
    </html>
  );
}
