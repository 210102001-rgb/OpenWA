import { createContext, useContext } from 'react';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface Toast {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
  duration?: number;
  /** Stable, non-rendered key for de-duplicating recurring toasts. Independent of the (translated) title. */
  dedupeKey?: string;
  /** Concrete fix step for a known failure (friendly-error catalog), rendered under the message. */
  hint?: string;
  /** Original technical error text, hidden behind the expandable "technical detail" toggle. */
  technical?: string;
}

export interface ToastErrorDetail {
  hint?: string;
  technical?: string;
}

export interface ToastContextValue {
  toasts: Toast[];
  addToast: (toast: Omit<Toast, 'id'>) => void;
  removeToast: (id: string) => void;
  success: (title: string, message?: string) => void;
  error: (title: string, message?: string, detail?: ToastErrorDetail) => void;
  warning: (title: string, message?: string, detail?: ToastErrorDetail) => void;
  info: (title: string, message?: string) => void;
}

export const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
}
