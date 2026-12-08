'use client';
import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  className, children, showClose = true, ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & { showClose?: boolean }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        // `--scrim` is themed: near-black in dark mode, a soft slate wash in light,
        // so the dialog reads as raised in both rather than punching a hole.
        style={{ background: 'var(--scrim)' }}
        className="fixed inset-0 z-50 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0"
      />
      <DialogPrimitive.Content
        className={cn(
          'fixed z-50 left-1/2 top-[12vh] w-[min(46rem,calc(100vw-2rem))] -translate-x-1/2',
          'rounded-xl border border-border bg-surface shadow-2xl shadow-black/60 outline-none',
          className,
        )}
        {...props}
      >
        {children}
        {showClose ? (
          <DialogPrimitive.Close className="absolute right-3 top-3 rounded-md p-1 text-fg-subtle transition-colors hover:bg-surface-hi hover:text-fg">
            <X className="size-4" />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export const DialogTitle = DialogPrimitive.Title;
export const DialogDescription = DialogPrimitive.Description;

/** Right-hand sheet used for entity drawers. */
export function SheetContent({ className, children, ...props }: React.ComponentProps<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        style={{ background: 'var(--scrim)' }}
        className="fixed inset-0 z-40 backdrop-blur-[1px]"
      />
      <DialogPrimitive.Content
        className={cn(
          'fixed right-0 top-0 z-50 flex h-dvh w-[min(34rem,100vw)] flex-col',
          'border-l border-border bg-surface shadow-2xl shadow-black/60 outline-none',
          className,
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close className="absolute right-3 top-3 rounded-md p-1 text-fg-subtle transition-colors hover:bg-surface-hi hover:text-fg">
          <X className="size-4" />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
