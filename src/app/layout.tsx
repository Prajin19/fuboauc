import type { Metadata } from 'next';
import './globals.css';
import Navbar from '@/components/layout/Navbar';
import { NotificationProvider } from '@/components/common/NotificationContext';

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
    <html lang="en" className="dark">
      <body className="min-h-screen bg-background text-foreground flex flex-col font-sans pitch-bg selection:bg-arena-cyan selection:text-arena-dark">
        <NotificationProvider>
          <Navbar />
          <main className="flex-1">{children}</main>
          <footer className="border-t border-arena-cardBorder/60 bg-arena-dark/80 py-6 text-center text-xs text-arena-muted">
            <div className="max-w-7xl mx-auto px-4">
              Fantasy Football Auction Arena &copy; {new Date().getFullYear()} &bull; Professional Football Trading & Auction Engine
            </div>
          </footer>
        </NotificationProvider>
      </body>
    </html>
  );
}
