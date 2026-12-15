'use client';

import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useRef,
  useEffect,
} from 'react';
import { Close, Check, Alert, Info, Trash, Play } from '@/components/icons';

export type NotificationType = 'success' | 'error' | 'warning' | 'info';

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  description?: string;
  duration?: number; // ms, default 5000 (0 means persistent)
  dedupKey?: string;
  timestamp: number;
}

export type ConfirmVariant = 'primary' | 'destructive' | 'warning' | 'success';

export interface ConfirmOptions {
  title: string;
  description: string | React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  variant?: ConfirmVariant;
  icon?: React.ReactNode;
}

interface NotificationContextValue {
  success: (title: string, description?: string, options?: Partial<NotificationItem>) => string;
  error: (title: string, description?: string, options?: Partial<NotificationItem>) => string;
  warning: (title: string, description?: string, options?: Partial<NotificationItem>) => string;
  info: (title: string, description?: string, options?: Partial<NotificationItem>) => string;
  dismiss: (id: string) => void;
  clearAll: () => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const recentKeysRef = useRef<Map<string, number>>(new Map());

  // Confirm dialog state
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    options: ConfirmOptions;
    resolve: (value: boolean) => void;
    isLoading?: boolean;
  } | null>(null);

  const confirmButtonRef = useRef<HTMLButtonElement>(null);

  // Auto-dismiss cleanup
  const dismiss = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearAll = useCallback(() => {
    setNotifications([]);
  }, []);

  // Dispatch notification with de-duplication
  const notify = useCallback(
    (type: NotificationType, title: string, description?: string, options?: Partial<NotificationItem>): string => {
      const now = Date.now();
      const dedupKey = options?.dedupKey || `${type}:${title}:${description || ''}`;

      // Check if same notification was shown within the last 2 seconds
      const lastShown = recentKeysRef.current.get(dedupKey);
      if (lastShown && now - lastShown < 2000) {
        return '';
      }
      recentKeysRef.current.set(dedupKey, now);

      // Clean up old keys
      if (recentKeysRef.current.size > 50) {
        recentKeysRef.current.forEach((time, k) => {
          if (now - time > 10000) recentKeysRef.current.delete(k);
        });
      }

      const id = options?.id || `${now}-${Math.random().toString(36).substring(2, 9)}`;
      const duration = options?.duration !== undefined ? options.duration : 5000;

      const item: NotificationItem = {
        id,
        type,
        title,
        description,
        duration,
        dedupKey,
        timestamp: now,
      };

      setNotifications((prev) => [item, ...prev.slice(0, 5)]); // Keep max 6 active

      if (duration > 0) {
        setTimeout(() => {
          dismiss(id);
        }, duration);
      }

      return id;
    },
    [dismiss]
  );

  const success = useCallback(
    (title: string, description?: string, options?: Partial<NotificationItem>) =>
      notify('success', title, description, options),
    [notify]
  );

  const error = useCallback(
    (title: string, description?: string, options?: Partial<NotificationItem>) =>
      notify('error', title, description, options),
    [notify]
  );

  const warning = useCallback(
    (title: string, description?: string, options?: Partial<NotificationItem>) =>
      notify('warning', title, description, options),
    [notify]
  );

  const info = useCallback(
    (title: string, description?: string, options?: Partial<NotificationItem>) =>
      notify('info', title, description, options),
    [notify]
  );

  // Listen for global custom event dispatches
  useEffect(() => {
    const handleCustomNotify = (e: Event) => {
      const customEvent = e as CustomEvent<{
        type: NotificationType;
        title: string;
        description?: string;
        options?: Partial<NotificationItem>;
      }>;
      if (customEvent.detail) {
        const { type, title, description, options } = customEvent.detail;
        notify(type, title, description, options);
      }
    };

    window.addEventListener('arena:notify', handleCustomNotify);
    return () => window.removeEventListener('arena:notify', handleCustomNotify);
  }, [notify]);

  // Promise-based confirm dialog
  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      setConfirmDialog({
        isOpen: true,
        options,
        resolve: (val: boolean) => {
          setConfirmDialog(null);
          resolve(val);
        },
      });
    });
  }, []);

  // Keyboard accessibility for confirm modal
  useEffect(() => {
    if (!confirmDialog?.isOpen) return;

    // Focus confirm button on open
    setTimeout(() => {
      confirmButtonRef.current?.focus();
    }, 50);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        confirmDialog.resolve(false);
      } else if (e.key === 'Enter' && !confirmDialog.isLoading) {
        // Only trigger if not already handling focus on a button
        if (document.activeElement?.tagName !== 'BUTTON') {
          e.preventDefault();
          confirmDialog.resolve(true);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmDialog]);

  return (
    <NotificationContext.Provider
      value={{
        success,
        error,
        warning,
        info,
        dismiss,
        clearAll,
        confirm,
      }}
    >
      {children}

      {/* Toast Notification Container (Top Right on desktop, top full-width on mobile) */}
      <div
        className="fixed top-4 right-4 z-[9999] flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2rem)] sm:w-96 pointer-events-none"
        aria-live="polite"
        role="region"
        aria-label="Application Notifications"
      >
        {notifications.map((n) => {
          const typeStyles = {
            success: {
              border: 'border-l-arena-green',
              badge: 'bg-arena-green/20 text-arena-green border-arena-green/40',
              icon: <Check className="w-5 h-5 text-signal shrink-0" />,
              progress: 'bg-arena-green',
            },
            error: {
              border: 'border-l-arena-rose',
              badge: 'bg-arena-rose/20 text-arena-rose border-arena-rose/40',
              icon: <Alert className="w-5 h-5 text-signal-danger shrink-0" />,
              progress: 'bg-arena-rose',
            },
            warning: {
              border: 'border-l-white',
              badge: 'bg-arena-gold/20 text-arena-gold border-arena-gold/40',
              icon: <Alert className="w-5 h-5 text-white shrink-0" />,
              progress: 'bg-white',
            },
            info: {
              border: 'border-l-white/30',
              badge: 'bg-arena-cyan/20 text-arena-cyan border-arena-cyan/40',
              icon: <Info className="w-5 h-5 text-white/70 shrink-0" />,
              progress: 'bg-white/50',
            },
          }[n.type];

          return (
            <div
              key={n.id}
              className={`pointer-events-auto relative overflow-hidden bg-ink text-white border-l-4 p-4 pr-3 animate-rise ${typeStyles.border}`}
            >
              <div className="flex items-start gap-3">
                {typeStyles.icon}
                <div className="flex-1 min-w-0 pr-2">
                  <div className="flex items-center gap-2">
                    <h4 className="font-cond text-sm font-bold uppercase tracking-[0.1em] text-white truncate">
                      {n.title}
                    </h4>
                  </div>
                  {n.description && (
                    <p className="text-xs text-white/65 mt-1 leading-snug break-words">
                      {n.description}
                    </p>
                  )}
                </div>
                <button
                  onClick={() => dismiss(n.id)}
                  className="text-white/50 hover:text-white transition-colors p-1 rounded-full hover:bg-white/10 shrink-0"
                  aria-label="Dismiss notification"
                >
                  <Close className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Countdown progress bar */}
              {n.duration && n.duration > 0 && (
                <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-white/10 overflow-hidden">
                  <div
                    className={`h-full ${typeStyles.progress}`}
                    style={{
                      animation: `shrinkWidth ${n.duration}ms linear forwards`,
                    }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Branded Arena Confirmation Modal */}
      {confirmDialog?.isOpen && (
        <div
          className="fixed inset-0 z-[10000] bg-ink/80 flex items-center justify-center p-4 animate-fade-in"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-modal-title"
          aria-describedby="confirm-modal-desc"
        >
          <div
            className={`w-full max-w-md bg-canvas border-t-4 p-6 sm:p-7 relative animate-rise ${
              confirmDialog.options.variant === 'destructive'
                ? 'border-arena-rose'
                : confirmDialog.options.variant === 'warning'
                ? 'border-ink'
                : 'border-arena-green'
            }`}
          >
            {/* Top Icon Banner */}
            <div className="flex items-center gap-3.5 mb-4">
              {confirmDialog.options.variant === 'destructive' ? (
                <div className="w-11 h-11 rounded-full bg-arena-rose flex items-center justify-center text-white shrink-0">
                  <Trash className="w-5 h-5" />
                </div>
              ) : confirmDialog.options.variant === 'warning' ? (
                <div className="w-11 h-11 rounded-full bg-ink flex items-center justify-center text-white shrink-0">
                  <Alert className="w-5 h-5" />
                </div>
              ) : (
                <div className="w-11 h-11 rounded-full bg-arena-green flex items-center justify-center text-white shrink-0">
                  <Play className="w-5 h-5 fill-current" />
                </div>
              )}
              <div>
                <h3
                  id="confirm-modal-title"
                  className="font-display text-3xl leading-none tracking-wide text-ink"
                >
                  {confirmDialog.options.title}
                </h3>
                <span className="kicker">
                  Auction Arena Authorization
                </span>
              </div>
            </div>

            {/* Description / Content */}
            <div id="confirm-modal-desc" className="text-sm text-charcoal leading-relaxed my-5 space-y-2">
              {typeof confirmDialog.options.description === 'string' ? (
                <p>{confirmDialog.options.description}</p>
              ) : (
                confirmDialog.options.description
              )}
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-2 mt-6 pt-4 border-t border-hairline-soft">
              <button
                type="button"
                onClick={() => confirmDialog.resolve(false)}
                className="h-10 px-5 rounded-full border border-hairline hover:border-ink text-ink text-sm font-bold uppercase tracking-[0.12em] font-cond transition-colors press"
              >
                {confirmDialog.options.cancelText || 'Cancel'}
              </button>

              <button
                ref={confirmButtonRef}
                type="button"
                onClick={() => confirmDialog.resolve(true)}
                className={
                  confirmDialog.options.variant === 'destructive'
                    ? 'h-10 px-5 rounded-full bg-arena-rose text-white font-bold text-sm uppercase tracking-[0.12em] font-cond hover:brightness-110 transition press'
                    : confirmDialog.options.variant === 'warning'
                    ? 'h-10 px-5 rounded-full bg-ink text-white font-bold text-sm uppercase tracking-[0.12em] font-cond hover:bg-charcoal transition-colors press'
                    : 'h-10 px-6 rounded-full bg-arena-green text-white font-bold text-sm uppercase tracking-[0.12em] font-cond hover:bg-arena-green-hover transition-colors press'
                }
              >
                {confirmDialog.options.confirmText || 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </NotificationContext.Provider>
  );
}

export function useNotification() {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotification must be used within a NotificationProvider');
  }
  return context;
}

export function useConfirm() {
  const { confirm } = useNotification();
  return confirm;
}

// Global toast shorthand
export const toast = {
  success: (title: string, description?: string, options?: Partial<NotificationItem>) => {
    // When called outside React component tree if ever needed, logs gracefully
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('arena:notify', { detail: { type: 'success', title, description, options } })
      );
    }
  },
  error: (title: string, description?: string, options?: Partial<NotificationItem>) => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('arena:notify', { detail: { type: 'error', title, description, options } })
      );
    }
  },
  warning: (title: string, description?: string, options?: Partial<NotificationItem>) => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('arena:notify', { detail: { type: 'warning', title, description, options } })
      );
    }
  },
  info: (title: string, description?: string, options?: Partial<NotificationItem>) => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('arena:notify', { detail: { type: 'info', title, description, options } })
      );
    }
  },
};
