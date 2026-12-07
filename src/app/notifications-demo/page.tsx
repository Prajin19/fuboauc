'use client';

import React, { useState } from 'react';
import { useNotification, useConfirm } from '@/components/common/NotificationContext';
import { Play, CheckCircle2, AlertCircle, AlertTriangle, Info, Bell, Shield, ArrowLeft } from 'lucide-react';
import Link from 'next/link';

export default function NotificationDemoPage() {
  const notify = useNotification();
  const confirm = useConfirm();
  const [modalResult, setModalResult] = useState<string | null>(null);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const auto = params.get('auto');
    if (auto === 'confirm') {
      setTimeout(() => {
        triggerResumeAuctionConfirm();
      }, 200);
    } else if (auto === 'toasts') {
      setTimeout(() => {
        notify.success('Auction Resumed', 'The next round has started. The first unsold player is now available for bidding.');
        notify.error('Bid Rejected', 'Insufficient purse remaining: Franchise balance is $2.0M, bid requires $4.5M.');
        notify.warning('Anti-Sniping Triggered', 'Bid placed in final 5 seconds! Lot timer extended by 10 seconds.');
        notify.info('Trading Window Open', 'Transfer market is now active. Atomic player exchanges enabled.');
      }, 200);
    }
  }, []);

  const triggerResumeAuctionConfirm = async () => {
    const ok = await confirm({
      title: 'Resume Auction?',
      description:
        '49 unsold players are available for the next round. Starting this round will initialize the next set of lots and begin live bidding for the first eligible player.',
      confirmText: 'Resume Auction',
      cancelText: 'Cancel',
      variant: 'primary',
    });

    if (ok) {
      setModalResult('Administrator confirmed: Resume Auction initialized.');
      notify.success(
        'Auction Resumed',
        'The next round has started. The first unsold player is now available for bidding.'
      );
    } else {
      setModalResult('Administrator cancelled the action safely.');
      notify.info('Action Cancelled', 'Auction remains in current state.');
    }
  };

  const triggerEndAuctionConfirm = async () => {
    const ok = await confirm({
      title: 'End Auction?',
      description:
        'Are you sure you want to end the auction? The live auction will close permanently and transition the room to the trading window.',
      confirmText: 'End Auction',
      cancelText: 'Cancel',
      variant: 'destructive',
    });

    if (ok) {
      setModalResult('Auction permanently closed by administrator.');
      notify.info('Auction Ended', 'Auction closed. Transitioned to trading window.');
    } else {
      setModalResult('End auction cancelled.');
    }
  };

  const triggerWarningConfirm = async () => {
    const ok = await confirm({
      title: 'Advance to Next Lot?',
      description: 'Advance to the next lot immediately and conclude bidding on the current player?',
      confirmText: 'Advance Lot',
      cancelText: 'Cancel',
      variant: 'warning',
    });

    if (ok) {
      notify.info('Advancing Lot', 'Proceeding to the next lot in the schedule.');
    }
  };

  return (
    <div className="min-h-screen bg-arena-dark text-white p-6 sm:p-12">
      <div className="max-w-4xl mx-auto space-y-8">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-arena-cardBorder/60 pb-6">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-arena-cyan/20 border border-arena-cyan/40 flex items-center justify-center text-arena-cyan shadow-cyan-glow">
              <Bell className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-black font-display uppercase tracking-wider text-white">
                Notification & Dialog Showcase
              </h1>
              <p className="text-xs text-arena-muted">
                Fix 11: Branded Arena Notification Provider & Asynchronous Confirmation Modal System
              </p>
            </div>
          </div>
          <Link
            href="/dashboard"
            className="px-4 py-2 rounded-xl bg-arena-surface border border-arena-cardBorder text-arena-muted hover:text-white text-xs font-bold uppercase flex items-center gap-2"
          >
            <ArrowLeft className="w-4 h-4" /> Dashboard
          </Link>
        </div>

        {/* Section 1: Confirmation Modals */}
        <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-arena-gold font-bold uppercase tracking-wider text-xs">
            <Shield className="w-4 h-4" />
            <span>Interactive Branded Confirmation Dialogs</span>
          </div>
          <p className="text-xs text-arena-muted">
            Non-blocking, Promise-based modal dialogs with keyboard accessibility (Escape / Enter), backdrop blur, and custom button variants.
          </p>

          <div className="flex flex-wrap gap-4 pt-2">
            <button
              id="btn-resume-confirm"
              onClick={triggerResumeAuctionConfirm}
              className="px-6 py-3 bg-gradient-to-r from-arena-green to-emerald-400 text-arena-dark font-black text-xs uppercase tracking-wider rounded-xl flex items-center gap-2 shadow-[0_0_20px_rgba(34,197,94,0.4)] hover:brightness-110 active:scale-95 transition-all"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Test: Resume Auction Confirm (Fix 11 Spec)</span>
            </button>

            <button
              id="btn-end-confirm"
              onClick={triggerEndAuctionConfirm}
              className="px-5 py-3 bg-arena-rose text-white font-black text-xs uppercase tracking-wider rounded-xl flex items-center gap-2 shadow-[0_0_20px_rgba(244,63,94,0.3)] hover:brightness-110 active:scale-95 transition-all"
            >
              <span>Test: Destructive Confirm</span>
            </button>

            <button
              id="btn-warning-confirm"
              onClick={triggerWarningConfirm}
              className="px-5 py-3 bg-arena-gold text-arena-dark font-black text-xs uppercase tracking-wider rounded-xl flex items-center gap-2 shadow-gold-glow hover:bg-white active:scale-95 transition-all"
            >
              <span>Test: Warning Confirm</span>
            </button>
          </div>

          {modalResult && (
            <div className="mt-4 p-3 rounded-xl bg-arena-dark/70 border border-arena-cardBorder text-xs font-mono text-arena-cyan">
              {modalResult}
            </div>
          )}
        </div>

        {/* Section 2: Toast Notification Categories */}
        <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6 space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-wider text-white">
            Toast Notification Categories (Non-blocking & De-duplicated)
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
            <button
              id="btn-toast-success"
              onClick={() =>
                notify.success(
                  'Auction Resumed',
                  'The next round has started. The first unsold player is now available for bidding.'
                )
              }
              className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-left transition-all"
            >
              <div className="flex items-center gap-2 text-emerald-400 font-black text-xs uppercase mb-1">
                <CheckCircle2 className="w-4 h-4" /> SUCCESS
              </div>
              <p className="text-[11px] text-arena-muted">Auction resumed, bid accepted, player sold, trade accepted</p>
            </button>

            <button
              id="btn-toast-error"
              onClick={() =>
                notify.error(
                  'Bid Rejected',
                  'Insufficient purse remaining or bid increment below minimum threshold.'
                )
              }
              className="p-4 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-left transition-all"
            >
              <div className="flex items-center gap-2 text-rose-400 font-black text-xs uppercase mb-1">
                <AlertCircle className="w-4 h-4" /> ERROR
              </div>
              <p className="text-[11px] text-arena-muted">Bid rejected, authorization failure, validation error</p>
            </button>

            <button
              id="btn-toast-warning"
              onClick={() =>
                notify.warning(
                  'Anti-Sniping Triggered',
                  'Bid placed in final seconds! Lot timer extended by 10 seconds.'
                )
              }
              className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-left transition-all"
            >
              <div className="flex items-center gap-2 text-amber-400 font-black text-xs uppercase mb-1">
                <AlertTriangle className="w-4 h-4" /> WARNING
              </div>
              <p className="text-[11px] text-arena-muted">Anti-sniping trigger, expiration warnings, squad limits</p>
            </button>

            <button
              id="btn-toast-info"
              onClick={() =>
                notify.info(
                  'Market Status',
                  'Transfer Market trading window is now OPEN for player exchanges.'
                )
              }
              className="p-4 rounded-xl border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-left transition-all"
            >
              <div className="flex items-center gap-2 text-cyan-400 font-black text-xs uppercase mb-1">
                <Info className="w-4 h-4" /> INFO
              </div>
              <p className="text-[11px] text-arena-muted">Participant events, round notices, informational updates</p>
            </button>
          </div>
        </div>

        {/* Section 3: Live Preview of Toasts and Modal */}
        <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6 space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-wider text-white">
            Visual Anatomy of Arena Notification Elements
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Success Preview */}
            <div className="rounded-xl border border-emerald-500/50 bg-[#07161b]/95 p-4 shadow-[0_0_20px_rgba(16,185,129,0.25)] flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              <div>
                <h4 className="text-xs font-black font-display uppercase tracking-wider text-white">
                  Auction Resumed
                </h4>
                <p className="text-[11px] text-arena-muted mt-1">
                  The next round has started. The first unsold player is now available for bidding.
                </p>
              </div>
            </div>

            {/* Error Preview */}
            <div className="rounded-xl border border-rose-500/50 bg-[#1a0c14]/95 p-4 shadow-[0_0_20px_rgba(244,63,94,0.25)] flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
              <div>
                <h4 className="text-xs font-black font-display uppercase tracking-wider text-white">
                  Bid Rejected
                </h4>
                <p className="text-[11px] text-arena-muted mt-1">
                  Insufficient purse remaining: Franchise balance is $2.0M, bid requires $4.5M.
                </p>
              </div>
            </div>

            {/* Warning Preview */}
            <div className="rounded-xl border border-amber-500/50 bg-[#1a1409]/95 p-4 shadow-[0_0_20px_rgba(245,158,11,0.25)] flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
              <div>
                <h4 className="text-xs font-black font-display uppercase tracking-wider text-white">
                  Anti-Sniping Triggered
                </h4>
                <p className="text-[11px] text-arena-muted mt-1">
                  Bid placed in final 5 seconds! Lot timer extended by 10 seconds.
                </p>
              </div>
            </div>

            {/* Info Preview */}
            <div className="rounded-xl border border-cyan-500/50 bg-[#061524]/95 p-4 shadow-[0_0_20px_rgba(6,182,212,0.25)] flex items-start gap-3">
              <Info className="w-5 h-5 text-cyan-400 shrink-0" />
              <div>
                <h4 className="text-xs font-black font-display uppercase tracking-wider text-white">
                  Trading Window Open
                </h4>
                <p className="text-[11px] text-arena-muted mt-1">
                  Transfer market is now active. Atomic player exchanges and counteroffers enabled.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
