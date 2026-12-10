import type { Metadata } from 'next';
import { Inter, Bebas_Neue } from 'next/font/google';
import './globals.css';
import Navbar from '@/components/layout/Navbar';
import { NotificationProvider } from '@/components/common/NotificationContext';

// Open substitutes named in DESIGN.md: Inter for text and UI, Bebas Neue for the uppercase display tier.
const inter = Inter({ subsets: ['latin', 'latin-ext'], variable: '--font-inter', display: 'swap' });
const bebas = Bebas_Neue({ subsets: ['latin', 'latin-ext'], weight: '400', variable: '--font-bebas', display: 'swap' });

export const metadata: Metadata = {
  title: 'Fantasy Football Auction Arena | Live IPL-Style Football Auctions',
  description:
    'Real-time live football player auctions, squad building, dynamic player trading, tactical XI pitch management, and match simulations.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${inter.variable} ${bebas.variable}`}>
      <body className="min-h-screen bg-background text-foreground flex flex-col font-sans selection:bg-ink selection:text-white">
        <NotificationProvider>
          <Navbar />
          <main className="flex-1">{children}</main>
          <footer className="border-t border-hairline bg-canvas py-6 text-center text-xs font-medium text-arena-muted">
            <div className="max-w-7xl mx-auto px-4">
              Fantasy Football Auction Arena &copy; {new Date().getFullYear()} &bull; Professional Football Trading & Auction Engine
            </div>
          </footer>
        </NotificationProvider>
      </body>
    </html>
  );
}
