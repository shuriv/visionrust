import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import './globals.css'
import { Toaster as SonnerToaster } from '@/components/ui/sonner'
import { Providers } from '@/components/providers'
import { ThemeProvider } from '@/components/theme-provider'

const drabina = localFont({
  src: '../../public/fonts/Drabina-Solid.otf',
  variable: '--font-drabina',
  display: 'swap',
  weight: '400',
})

const unbounded = localFont({
  src: [
    { path: '../../public/fonts/Unbounded-Light.ttf', weight: '300', style: 'normal' },
    { path: '../../public/fonts/Unbounded-Regular.ttf', weight: '400', style: 'normal' },
    { path: '../../public/fonts/Unbounded-Medium.ttf', weight: '500', style: 'normal' },
    { path: '../../public/fonts/Unbounded-SemiBold.ttf', weight: '600', style: 'normal' },
    { path: '../../public/fonts/Unbounded-Bold.ttf', weight: '700', style: 'normal' },
  ],
  variable: '--font-unbounded',
  display: 'swap',
})

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4f4f6' },
    { media: '(prefers-color-scheme: dark)', color: '#0d0d0f' },
  ],
}

export const metadata: Metadata = {
  title: 'Vision — VPN Client',
  description: 'Vision — multi-protocol VPN client powered by sing-box.',
  keywords: ['Vision', 'VPN', 'VLESS', 'sing-box', 'Hysteria2', 'TUIC', 'WireGuard'],
  authors: [{ name: '@shur1v' }],
  icons: {
    icon: '/logo/vision_logo.svg',
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${drabina.variable} ${unbounded.variable} antialiased bg-background text-foreground`}
      >
        <Providers>
          <ThemeProvider>{children}</ThemeProvider>
        </Providers>
        <SonnerToaster position="top-center" richColors />
      </body>
    </html>
  )
}
