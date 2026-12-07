import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Lora, DM_Sans } from "next/font/google";
import "./globals.css";
import { ServiceWorkerRegister } from "@/components/pwa/service-worker-register";
import { InstallPrompt } from "@/components/pwa/install-prompt";
import { Toaster } from "@/components/ui/sonner";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const lora = Lora({
  variable: "--font-heading",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const dmSans = DM_Sans({
  variable: "--font-body",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
});

export const metadata: Metadata = {
  title: "OpenSlate - Family Calendar",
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
