import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('Fix 11 — Centralized Notification System & Confirmation Dialog Tests', () => {
  it('1. should verify zero occurrences of browser-native alert, window.alert, or window.confirm in src', () => {
    const srcDir = path.resolve(__dirname, '../src');

    function scanFiles(dir: string): string[] {
      let results: string[] = [];
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          results = results.concat(scanFiles(fullPath));
        } else if (/\.(tsx|ts|jsx|js)$/.test(entry.name)) {
          results.push(fullPath);
        }
      }
      return results;
    }

    const files = scanFiles(srcDir);
    const violations: { file: string; line: number; match: string }[] = [];

    // Native alert(), window.alert(), window.confirm(), prompt(), window.prompt()
    // Exclude custom hook/method calls like confirm({ or notify.error or tests
    const alertPattern = /\b(window\.)?(alert|prompt)\s*\(/;
    const windowConfirmPattern = /\bwindow\.confirm\s*\(/;

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf-8');
      const lines = content.split('\n');
      lines.forEach((line, idx) => {
        // Exclude comments
        const clean = line.trim();
        if (clean.startsWith('//') || clean.startsWith('*')) return;

        if (alertPattern.test(line)) {
          violations.push({ file: path.relative(srcDir, file), line: idx + 1, match: clean });
        }
        if (windowConfirmPattern.test(line)) {
          violations.push({ file: path.relative(srcDir, file), line: idx + 1, match: clean });
        }
      });
    }

    expect(violations).toEqual([]);
  });

  it('2. should verify every confirm usage in pages uses the new asynchronous confirm modal hook', () => {
    const srcDir = path.resolve(__dirname, '../src/app');

    function scanFiles(dir: string): string[] {
      let results: string[] = [];
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          results = results.concat(scanFiles(fullPath));
        } else if (/\.(tsx|ts)$/.test(entry.name)) {
          results.push(fullPath);
        }
      }
      return results;
    }

    const files = scanFiles(srcDir);
    const nativeConfirmCalls: { file: string; line: number; match: string }[] = [];

    // Check for native synchronous confirm("...") usage (where argument is a string literal)
    const nativeConfirmLiteral = /\bconfirm\s*\(\s*['"`]/;

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf-8');
      const lines = content.split('\n');
      lines.forEach((line, idx) => {
        const clean = line.trim();
        if (clean.startsWith('//')) return;
        if (nativeConfirmLiteral.test(clean)) {
          nativeConfirmCalls.push({ file: path.relative(srcDir, file), line: idx + 1, match: clean });
        }
      });
    }

    expect(nativeConfirmCalls).toEqual([]);
  });

  it('3. should verify NotificationProvider exports all required notification categories and confirm hook', async () => {
    const notificationModule = await import('../src/components/common/NotificationContext');

    expect(notificationModule.NotificationProvider).toBeDefined();
    expect(notificationModule.useNotification).toBeDefined();
    expect(notificationModule.useConfirm).toBeDefined();
    expect(notificationModule.toast).toBeDefined();
    expect(typeof notificationModule.toast.success).toBe('function');
    expect(typeof notificationModule.toast.error).toBe('function');
    expect(typeof notificationModule.toast.warning).toBe('function');
    expect(typeof notificationModule.toast.info).toBe('function');
  });

  it('4. should verify RootLayout in layout.tsx wraps application in NotificationProvider', () => {
    const layoutPath = path.resolve(__dirname, '../src/app/layout.tsx');
    const content = fs.readFileSync(layoutPath, 'utf-8');

    expect(content).toContain('NotificationProvider');
    expect(content).toContain('<NotificationProvider>');
    expect(content).toContain('</NotificationProvider>');
  });

  it('5. should verify resume-unsold auction confirmation specifies exact Fix 11 copy', () => {
    const auctionPagePath = path.resolve(__dirname, '../src/app/rooms/[code]/auction/page.tsx');
    const content = fs.readFileSync(auctionPagePath, 'utf-8');

    // Title: Resume Auction?
    expect(content).toContain("title: 'Resume Auction?'");
    // Description contains unsold count and live bidding message
    expect(content).toContain("unsold players are available for the next round");
    expect(content).toContain("begin live bidding for the first eligible player");
    // Confirm text: Resume Auction
    expect(content).toContain("confirmText: 'Resume Auction'");
    // Success toast title & description
    expect(content).toContain("'Auction Resumed'");
    expect(content).toContain("The next round has started. The first unsold player is now available for bidding.");
  });
});
