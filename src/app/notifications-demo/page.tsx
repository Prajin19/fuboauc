'use client';

import React, { useState } from 'react';
import { useNotification, useConfirm } from '@/components/common/NotificationContext';
import { ArrowLeft, Check, Alert, Info, Play } from '@/components/icons';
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
    <div className="min-h-screen bg-canvas text-ink px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
      <div className="max-w-5xl mx-auto space-y-12">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b-2 border-ink pb-5">
          <div>
            <p className="kicker flex items-center gap-2 mb-3">
              <span className="inline-block w-6 h-[3px] bg-arena-green" />
              Design system
            </p>
            <h1 className="font-display text-5xl sm:text-6xl leading-[0.88] tracking-wide text-ink">
              Notification & Dialog Showcase
            </h1>
            <p className="text-xs sm:text-sm text-arena-muted mt-1">
              Fix 11: Branded Arena Notification Provider & Asynchronous Confirmation Modal System
            </p>
          </div>
          <Link
            href="/dashboard"
            className="self-start sm:self-end h-10 px-4 rounded-full border border-hairline hover:border-ink text-ink font-cond text-xs font-bold uppercase tracking-[0.12em] flex items-center gap-2 transition-colors shrink-0 press"
          >
            <ArrowLeft className="w-4 h-4" /> Dashboard
          </Link>
        </div>

        {/* Section 1: Confirmation Modals */}
        <section className="space-y-4">
          <h2 className="flex items-baseline gap-3 border-b-2 border-ink pb-2 font-display text-3xl leading-none tracking-wide text-ink">
            <span className="text-arena-green">01</span>
            <span>Interactive Branded Confirmation Dialogs</span>
          </h2>
          <p className="text-sm text-arena-muted max-w-2xl">
            Non-blocking, Promise-based modal dialogs with keyboard accessibility (Escape / Enter), backdrop blur, and custom button variants.
          </p>

          <div className="flex flex-wrap gap-3 pt-2">
            <button
              id="btn-resume-confirm"
              onClick={triggerResumeAuctionConfirm}
              className="h-11 px-5 bg-arena-green text-white hover:bg-arena-green-hover font-bold text-sm uppercase tracking-[0.12em] font-cond rounded-full flex items-center gap-2 transition-colors press"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Test: Resume Auction Confirm (Fix 11 Spec)</span>
            </button>

            <button
              id="btn-end-confirm"
              onClick={triggerEndAuctionConfirm}
              className="h-11 px-5 bg-arena-rose text-white hover:brightness-110 font-bold text-sm uppercase tracking-[0.12em] font-cond rounded-full flex items-center gap-2 transition press"
            >
              <span>Test: Destructive Confirm</span>
            </button>

            <button
              id="btn-warning-confirm"
              onClick={triggerWarningConfirm}
              className="h-11 px-5 bg-ink text-white hover:bg-charcoal font-bold text-sm uppercase tracking-[0.12em] font-cond rounded-full flex items-center gap-2 transition-colors press"
            >
              <span>Test: Warning Confirm</span>
            </button>
          </div>

          {modalResult && (
            <div className="mt-2 px-4 py-3 border-l-4 border-arena-green bg-mint text-sm font-cond font-semibold uppercase tracking-[0.06em] text-ink animate-rise">
              {modalResult}
            </div>
          )}
        </section>

        {/* Section 2: Toast Notification Categories */}
        <section className="space-y-4">
          <h2 className="flex items-baseline gap-3 border-b-2 border-ink pb-2 font-display text-3xl leading-none tracking-wide text-ink">
            <span className="text-arena-green">02</span>
            <span>Toast Notification Categories (Non-blocking & De-duplicated)</span>
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-px bg-hairline-soft border border-hairline-soft">
            <button
              id="btn-toast-success"
              onClick={() =>
                notify.success(
                  'Auction Resumed',
                  'The next round has started. The first unsold player is now available for bidding.'
                )
              }
              className="group p-5 bg-canvas border-t-4 border-arena-green hover:bg-mint text-left transition-colors"
            >
              <div className="flex items-center gap-2 text-arena-green font-cond font-bold text-sm uppercase tracking-[0.12em] mb-2">
                <Check className="w-4 h-4" /> SUCCESS
              </div>
              <p className="text-xs text-arena-muted leading-relaxed">Auction resumed, bid accepted, player sold, trade accepted</p>
            </button>

            <button
              id="btn-toast-error"
              onClick={() =>
                notify.error(
                  'Bid Rejected',
                  'Insufficient purse remaining or bid increment below minimum threshold.'
                )
              }
              className="group p-5 bg-canvas border-t-4 border-arena-rose hover:bg-arena-rose/5 text-left transition-colors"
            >
              <div className="flex items-center gap-2 text-arena-rose font-cond font-bold text-sm uppercase tracking-[0.12em] mb-2">
                <Alert className="w-4 h-4" /> ERROR
              </div>
              <p className="text-xs text-arena-muted leading-relaxed">Bid rejected, authorization failure, validation error</p>
            </button>

            <button
              id="btn-toast-warning"
              onClick={() =>
                notify.warning(
                  'Anti-Sniping Triggered',
                  'Bid placed in final seconds! Lot timer extended by 10 seconds.'
                )
              }
              className="group p-5 bg-canvas border-t-4 border-ink hover:bg-arena-surface text-left transition-colors"
            >
              <div className="flex items-center gap-2 text-ink font-cond font-bold text-sm uppercase tracking-[0.12em] mb-2">
                <Alert className="w-4 h-4" /> WARNING
              </div>
              <p className="text-xs text-arena-muted leading-relaxed">Anti-sniping trigger, expiration warnings, squad limits</p>
            </button>

            <button
              id="btn-toast-info"
              onClick={() =>
                notify.info(
                  'Market Status',
                  'Transfer Market trading window is now OPEN for player exchanges.'
                )
              }
              className="group p-5 bg-canvas border-t-4 border-hairline hover:bg-arena-surface text-left transition-colors"
            >
              <div className="flex items-center gap-2 text-arena-muted font-cond font-bold text-sm uppercase tracking-[0.12em] mb-2">
                <Info className="w-4 h-4" /> INFO
              </div>
              <p className="text-xs text-arena-muted leading-relaxed">Participant events, round notices, informational updates</p>
            </button>
          </div>
        </section>

        {/* Section 3: Live Preview of Toasts and Modal */}
        <section className="space-y-4">
          <h2 className="flex items-baseline gap-3 border-b-2 border-ink pb-2 font-display text-3xl leading-none tracking-wide text-ink">
            <span className="text-arena-green">03</span>
            <span>Visual Anatomy of Arena Notification Elements</span>
          </h2>

          <div className="dot-grid p-4 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Success Preview */}
            <div className="bg-ink text-white border-l-4 border-arena-green p-4 flex items-start gap-3">
              <Check className="w-5 h-5 text-signal shrink-0" />
              <div>
                <h4 className="font-cond text-sm font-bold uppercase tracking-[0.1em] text-white">
                  Auction Resumed
                </h4>
                <p className="text-xs text-white/65 mt-1">
                  The next round has started. The first unsold player is now available for bidding.
                </p>
              </div>
            </div>

            {/* Error Preview */}
            <div className="bg-ink text-white border-l-4 border-arena-rose p-4 flex items-start gap-3">
              <Alert className="w-5 h-5 text-signal-danger shrink-0" />
              <div>
                <h4 className="font-cond text-sm font-bold uppercase tracking-[0.1em] text-white">
                  Bid Rejected
                </h4>
                <p className="text-xs text-white/65 mt-1">
                  Insufficient purse remaining: Franchise balance is $2.0M, bid requires $4.5M.
                </p>
              </div>
            </div>

            {/* Warning Preview */}
            <div className="bg-ink text-white border-l-4 border-white p-4 flex items-start gap-3">
              <Alert className="w-5 h-5 text-white shrink-0" />
              <div>
                <h4 className="font-cond text-sm font-bold uppercase tracking-[0.1em] text-white">
                  Anti-Sniping Triggered
                </h4>
                <p className="text-xs text-white/65 mt-1">
                  Bid placed in final 5 seconds! Lot timer extended by 10 seconds.
                </p>
              </div>
            </div>

            {/* Info Preview */}
            <div className="bg-ink text-white border-l-4 border-white/30 p-4 flex items-start gap-3">
              <Info className="w-5 h-5 text-white/70 shrink-0" />
              <div>
                <h4 className="font-cond text-sm font-bold uppercase tracking-[0.1em] text-white">
                  Trading Window Open
                </h4>
                <p className="text-xs text-white/65 mt-1">
                  Transfer market is now active. Atomic player exchanges and counteroffers enabled.
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
