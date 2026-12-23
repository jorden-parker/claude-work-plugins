import { GeistMono } from 'geist/font/mono'
import { GeistPixelSquare } from 'geist/font/pixel/square'
import { GeistSerifHeart } from 'geist/font/serif/heart'
import { GeistSerifRegular } from 'geist/font/serif/regular'
import { GeistSans } from 'geist/font/sans'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'

import { PalGaze } from '@/components/pal-gaze'
import { SiteHeader } from '@/components/site-header'
import { APPLY_SAVED_LOOK_SCRIPT } from '@/lib/look'
import { APPLY_SAVED_TEXT_SIZE_SCRIPT } from '@/lib/text-size'

import './globals.css'

export const metadata: Metadata = { title: 'Workdesk', icons: { icon: '/assets/icon.svg' } }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={[GeistSans, GeistMono, GeistPixelSquare, GeistSerifRegular, GeistSerifHeart].map(font => font.variable).join(' ')}
      suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: APPLY_SAVED_LOOK_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: APPLY_SAVED_TEXT_SIZE_SCRIPT }} />
        <a
          href="#content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-20 focus:rounded-md focus:bg-card focus:px-3 focus:py-2"
        >
          Skip to content
        </a>
        <PalGaze />
        <SiteHeader />
        <main id="content" className="mx-auto min-h-[calc(100dvh-3.5rem)] max-w-page px-4 py-6 sm:px-6 sm:py-8 wide:border-x">
          {children}
        </main>
      </body>
    </html>
  )
}
