import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';
import { Providers } from './providers';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
  weight: ['400', '500', '600', '700', '800'],
});

export const metadata: Metadata = {
  title: { default: 'Kemokem', template: '%s · Kemokem' },
  description: 'Private creative production, publishing and collaboration command centre.',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'Kemokem', statusBarStyle: 'default' },
  icons: {
    icon: [
      { url: '/favicon.ico', type: 'image/x-icon' },
      { url: '/brand/kemokem-favicon-16.png', sizes: '16x16', type: 'image/png' },
      { url: '/brand/kemokem-favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/brand/kemokem-favicon-48.png', sizes: '48x48', type: 'image/png' },
      { url: '/brand/kemokem-favicon-64.png', sizes: '64x64', type: 'image/png' },
    ],
    apple: [{ url: '/brand/kemokem-pwa-512.png', sizes: '512x512', type: 'image/png' }],
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#f7f7f3',
};

// Applied before first paint so the theme and UX variant never flash.
const isRibbon = process.env.NEXT_PUBLIC_CREATOROS_UX_RIBBON === '1';
const isV5 = process.env.NEXT_PUBLIC_CREATOROS_UX_V5 === '1' && !isRibbon;
const lightThemeColor = isRibbon ? '#f6f8fc' : '#f7f7f3';
const darkThemeColor = isRibbon ? '#0c101b' : '#101816';
const themeScript = `try{var t=localStorage.getItem('cos-theme');if(!t){t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.theme=t;var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',t==='dark'?'${darkThemeColor}':'${lightThemeColor}');${isRibbon ? "document.documentElement.dataset.ux='ribbon';" : isV5 ? "document.documentElement.dataset.ux='v5';" : ''}}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-dvh antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
