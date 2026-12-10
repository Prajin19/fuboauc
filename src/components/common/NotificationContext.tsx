'use client';

import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useRef,
  useEffect,
} from 'react';
import {
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Info,
  X,
  Play,
  RotateCcw,
  Trash2,
  ShieldAlert,
} from 'lucide-react';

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
              border: 'border-arena-green/50 bg-canvas',
              badge: 'bg-arena-green/20 text-arena-green border-arena-green/40',
              icon: <CheckCircle2 className="w-5 h-5 text-arena-green shrink-0" />,
              progress: 'bg-arena-green',
            },
            error: {
              border: 'border-arena-rose/50 bg-canvas',
              badge: 'bg-arena-rose/20 text-arena-rose border-arena-rose/40',
              icon: <AlertCircle className="w-5 h-5 text-arena-rose shrink-0" />,
              progress: 'bg-arena-rose',
            },
            warning: {
              border: 'border-arena-gold/50 bg-canvas',
              badge: 'bg-arena-gold/20 text-arena-gold border-arena-gold/40',
              icon: <AlertTriangle className="w-5 h-5 text-arena-gold shrink-0" />,
              progress: 'bg-arena-gold',
            },
            info: {
              border: 'border-arena-cyan/50 bg-canvas',
              badge: 'bg-arena-cyan/20 text-arena-cyan border-arena-cyan/40',
              icon: <Info className="w-5 h-5 text-arena-cyan shrink-0" />,
              progress: 'bg-arena-cyan',
            },
          }[n.type];

          return (
            <div
              key={n.id}
              className={`pointer-events-auto relative overflow-hidden rounded-xl border p-4 backdrop-blur-md transition-all duration-300 animate-in slide-in-from-top-2 sm:slide-in-from-right-4 fade-in ${typeStyles.border}`}
            >
              <div className="flex items-start gap-3">
                {typeStyles.icon}
                <div className="flex-1 min-w-0 pr-2">
                  <div className="flex items-center gap-2">
                    <h4 className="text-xs font-black uppercase tracking-wider text-ink truncate">
                      {n.title}
                    </h4>
                  </div>
                  {n.description && (
                    <p className="text-[11px] text-arena-muted mt-1 leading-snug break-words">
                      {n.description}
                    </p>
                  )}
                </div>
                <button
                  onClick={() => dismiss(n.id)}
                  className="text-arena-muted hover:text-ink transition-colors p-1 rounded-full hover:bg-ink/5 shrink-0"
                  aria-label="Dismiss notification"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Countdown progress bar */}
              {n.duration && n.duration > 0 && (
                <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-ink/5 overflow-hidden">
                  <div
                    className={`h-full ${typeStyles.progress} opacity-70`}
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
          className="fixed inset-0 z-[10000] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-modal-title"
          aria-describedby="confirm-modal-desc"
        >
          <div className="w-full max-w-md bg-canvas border border-arena-cardBorder rounded-2xl p-6 relative animate-in zoom-in-95 duration-150">
            {/* Top Icon Banner */}
            <div className="flex items-center gap-3.5 mb-4">
              {confirmDialog.options.variant === 'destructive' ? (
                <div className="w-10 h-10 rounded-xl bg-arena-rose/20 border border-arena-rose/40 flex items-center justify-center text-arena-rose shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
              ) : confirmDialog.options.variant === 'warning' ? (
                <div className="w-10 h-10 rounded-xl bg-arena-gold/20 border border-arena-gold/40 flex items-center justify-center text-arena-gold shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
              ) : (
                <div className="w-10 h-10 rounded-xl bg-arena-green/20 border border-arena-green/40 flex items-center justify-center text-arena-green shrink-0">
                  <Play className="w-5 h-5 fill-current" />
                </div>
              )}
              <div>
                <h3
                  id="confirm-modal-title"
                  className="text-base font-black uppercase tracking-wider text-ink"
                >
                  {confirmDialog.options.title}
                </h3>
                <span className="text-[10px] text-arena-muted font-mono uppercase tracking-widest">
                  Auction Arena Authorization
                </span>
              </div>
            </div>

            {/* Description / Content */}
            <div id="confirm-modal-desc" className="text-xs text-arena-muted leading-relaxed my-4 space-y-2">
              {typeof confirmDialog.options.description === 'string' ? (
                <p>{confirmDialog.options.description}</p>
              ) : (
                confirmDialog.options.description
              )}
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-3 mt-6 pt-4 border-t border-arena-cardBorder/60">
              <button
                type="button"
                onClick={() => confirmDialog.resolve(false)}
                className="px-4 py-2.5 rounded-full bg-arena-surface hover:bg-arena-cardBorder border border-arena-cardBorder text-arena-muted hover:text-ink text-xs font-bold uppercase tracking-wider transition-all"
              >
                {confirmDialog.options.cancelText || 'Cancel'}
              </button>

              <button
                ref={confirmButtonRef}
                type="button"
                onClick={() => confirmDialog.resolve(true)}
                className={
                  confirmDialog.options.variant === 'destructive'
                    ? 'px-5 py-2.5 rounded-full bg-arena-rose text-white font-black text-xs uppercase tracking-wider hover:brightness-110 active:scale-95 transition-all'
                    : confirmDialog.options.variant === 'warning'
                    ? 'px-5 py-2.5 rounded-full bg-arena-gold text-arena-dark font-black text-xs uppercase tracking-wider shadow-gold-glow hover:opacity-80 active:scale-95 transition-all'
                    : 'px-6 py-2.5 rounded-full bg-arena-green text-arena-dark font-black text-xs uppercase tracking-wider hover:brightness-110 active:scale-95 transition-all'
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
