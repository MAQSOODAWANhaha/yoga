"use client";

import { X } from "lucide-react";
import { Dialog } from "radix-ui";
import type { ReactNode } from "react";

export function AppDialog({
  open,
  onOpenChange,
  title,
  description,
  closeLabel = "关闭",
  preventClose = false,
  maxWidthClass = "max-w-[30rem]",
  footer,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  closeLabel?: string;
  preventClose?: boolean;
  maxWidthClass?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (preventClose && !next) return;
        onOpenChange(next);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="ui-overlay fixed inset-0 z-[100] bg-ink/50 backdrop-blur-[2px]" />
        <Dialog.Content
          onEscapeKeyDown={(event) => { if (preventClose) event.preventDefault(); }}
          onPointerDownOutside={(event) => { if (preventClose) event.preventDefault(); }}
          onInteractOutside={(event) => { if (preventClose) event.preventDefault(); }}
          className={`ui-dialog fixed left-1/2 top-1/2 z-[110] flex max-h-[calc(100dvh-2rem)] w-[min(calc(100%-2rem),100vw)] ${maxWidthClass} -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[var(--radius-md)] bg-white text-ink shadow-[var(--shadow-pop)] focus:outline-none`}
        >
          <header className="flex items-start justify-between gap-3 border-b border-[var(--divider)] px-4 py-3.5 sm:gap-4 sm:px-6 sm:py-4">
            <div className="min-w-0">
              <Dialog.Title className="font-[family-name:var(--display-font)] text-lg font-semibold leading-snug text-ink">
                {title}
              </Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-0.5 text-xs leading-5 text-muted">
                  {description}
                </Dialog.Description>
              ) : (
                <Dialog.Description className="sr-only">
                  {typeof title === "string" ? title : "对话框内容"}
                </Dialog.Description>
              )}
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label={closeLabel}
                disabled={preventClose}
                className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-muted text-muted transition-colors hover:bg-surface-container hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                <X size={17} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </header>
          <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">{children}</div>
          {footer && (
            <footer className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[var(--divider)] bg-white px-4 py-3.5 sm:px-6">
              {footer}
            </footer>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function AppDrawer({
  open,
  onOpenChange,
  title,
  subtitle,
  icon,
  closeLabel = "关闭",
  preventClose = false,
  maxWidthClass = "sm:max-w-[38rem]",
  footer,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  closeLabel?: string;
  preventClose?: boolean;
  maxWidthClass?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (preventClose && !next) return;
        onOpenChange(next);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="ui-overlay fixed inset-0 z-[100] bg-ink/50 backdrop-blur-[2px]" />
        <Dialog.Content
          onEscapeKeyDown={(event) => { if (preventClose) event.preventDefault(); }}
          onPointerDownOutside={(event) => { if (preventClose) event.preventDefault(); }}
          onInteractOutside={(event) => { if (preventClose) event.preventDefault(); }}
          className={`ui-drawer fixed inset-y-0 right-0 z-[110] flex w-full ${maxWidthClass} flex-col border-l border-[var(--divider)] bg-paper text-ink shadow-[var(--shadow-pop)] focus:outline-none max-sm:inset-y-auto max-sm:bottom-0 max-sm:left-0 max-sm:max-h-[92dvh] max-sm:max-w-none max-sm:rounded-t-2xl max-sm:border-l-0 max-sm:border-t`}
        >
          <header className="flex items-center justify-between gap-3 border-b border-[var(--divider)] bg-white px-5 py-4">
            <div className="flex min-w-0 items-center gap-3">
              {icon && (
                <span className="grid size-9 shrink-0 place-items-center rounded-[var(--radius-sm)] bg-primary-soft text-primary">
                  {icon}
                </span>
              )}
              <div className="min-w-0">
                <Dialog.Title className="truncate font-[family-name:var(--display-font)] text-base font-semibold text-ink">
                  {title}
                </Dialog.Title>
                {subtitle ? (
                  <Dialog.Description className="truncate text-xs text-muted">
                    {subtitle}
                  </Dialog.Description>
                ) : (
                  <Dialog.Description className="sr-only">
                    {typeof title === "string" ? title : "侧边抽屉"}
                  </Dialog.Description>
                )}
              </div>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label={closeLabel}
                disabled={preventClose}
                className="grid size-9 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </header>
          <div className="grid flex-1 content-start gap-5 overflow-y-auto p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:p-5">
            {children}
          </div>
          {footer && (
            <footer className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[var(--divider)] bg-white px-4 py-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:px-5">
              {footer}
            </footer>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
