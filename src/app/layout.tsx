import type { Metadata } from 'next';
import { Inter, Bebas_Neue, Barlow_Condensed } from 'next/font/google';
import './globals.css';
import Navbar from '@/components/layout/Navbar';
import { NotificationProvider } from '@/components/common/NotificationContext';
import { Mark } from '@/components/icons';
import { ThemeProvider } from '@/components/theme/ThemeProvider';
import { THEME_BOOT_SCRIPT } from '@/lib/theme/runtime';

// Three tiers: Inter for text and UI, Bebas Neue for the uppercase display tier, Barlow Condensed
// for the broadcast-caption tier (labels, tabs, table heads, numbers).
const inter = Inter({ subsets: ['latin', 'latin-ext'], variable: '--font-inter', display: 'swap' });
const bebas = Bebas_Neue({ subsets: ['latin', 'latin-ext'], weight: '400', variable: '--font-bebas', display: 'swap' });
const barlow = Barlow_Condensed({
  subsets: ['latin', 'latin-ext'],
  weight: ['500', '600', '700'],
  variable: '--font-barlow',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Fantasy Football Auction Arena | Live Football Auctions',
  description:
    'Real-time live football player auctions, squad building, dynamic player trading, tactical XI pitch management, and match simulations.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // The boot script puts the user's theme on <html> before React loads, hence suppressHydrationWarning.
    <html lang="en" className={`${inter.variable} ${bebas.variable} ${barlow.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-background text-foreground flex flex-col font-sans selection:bg-arena-green selection:text-on-accent">
        <ThemeProvider>
          <NotificationProvider>
            <Navbar />
            <main className="flex-1">{children}</main>
            {/* Phones: room for the bottom tab bar */}
            <footer className="band slot-footer pb-20 md:pb-0">
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Mark className="w-5 h-5 text-arena-green" />
                  <span className="font-display text-lg leading-none tracking-wide">Auction Arena</span>
                </div>
                <span className="kicker">
                  Live auctions &middot; Trades &middot; Tactical XI &middot; Tournaments &middot; &copy; {new Date().getFullYear()}
                </span>
              </div>
            </footer>
          </NotificationProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
