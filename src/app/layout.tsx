import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as SonnerToaster } from "@/components/ui/sonner";
import { Providers } from "@/components/providers";
import { ThemeProvider } from "@/components/theme-provider";

const drabina = localFont({
  src: "../../public/fonts/Drabina-Solid.otf",
  variable: "--font-drabina",
  display: "swap",
  weight: "400",
});

const unbounded = localFont({
  src: "../../public/fonts/Unbounded-Regular.ttf",
  variable: "--font-unbounded",
  display: "swap",
  weight: "400",
});

const unboundedMedium = localFont({
  src: "../../public/fonts/Unbounded-Medium.ttf",
  variable: "--font-unbounded-medium",
  display: "swap",
  weight: "500",
});

const unboundedSemiBold = localFont({
  src: "../../public/fonts/Unbounded-SemiBold.ttf",
  variable: "--font-unbounded-semibold",
  display: "swap",
  weight: "600",
});

const unboundedBold = localFont({
  src: "../../public/fonts/Unbounded-Bold.ttf",
  variable: "--font-unbounded-bold",
  display: "swap",
  weight: "700",
});

const unboundedLight = localFont({
  src: "../../public/fonts/Unbounded-Light.ttf",
  variable: "--font-unbounded-light",
  display: "swap",
  weight: "300",
});

export const metadata: Metadata = {
  title: "Vision — VLESS VPN Client",
  description: "Vision. A minimal, polished VLESS VPN client.",
  keywords: ["Vision", "VPN", "VLESS", "privacy", "client"],
  authors: [{ name: "@shur1v" }],
  icons: {
    icon: "/logo/vision-logo-white-transparent-bg.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${drabina.variable} ${unbounded.variable} ${unboundedMedium.variable} ${unboundedSemiBold.variable} ${unboundedBold.variable} ${unboundedLight.variable} antialiased bg-background text-foreground`}
      >
        <Providers>
          <ThemeProvider>
            {children}
          </ThemeProvider>
        </Providers>
        <Toaster />
        <SonnerToaster />
      </body>
    </html>
  );
}
