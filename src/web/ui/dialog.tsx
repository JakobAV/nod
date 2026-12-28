import { AlertDialog as AlertDialogPrimitive } from '@base-ui/react/alert-dialog';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { clsx as cn } from 'clsx';
import type { ComponentProps } from 'react';
import { Button } from './button';
import { XIcon } from './core-icons';
import './dialog.css';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogTitle = DialogPrimitive.Title;
export const DialogDescription = DialogPrimitive.Description;
export const DialogClose = DialogPrimitive.Close;
export const AlertDialog = AlertDialogPrimitive.Root;
export const AlertDialogTrigger = AlertDialogPrimitive.Trigger;

export function DialogContent({
  className,
  children,
  closeButton = true,
  bare = false,
  ...props
}: Omit<DialogPrimitive.Popup.Props, 'className'> & {
  className?: string;
  closeButton?: boolean;
  bare?: boolean;
}) {
  return (
    <DialogPrimitive.Portal className="dialog-portal">
      <DialogPrimitive.Backdrop className="dialog-overlay" forceRender />
      <DialogPrimitive.Popup
        {...props}
        className={cn('dialog-content', bare && 'dialog-bare', className)}
      >
        {children}
        {closeButton && (
          <DialogPrimitive.Close
            render={<Button variant="ghost" square className="dialog-close" aria-label="Close" />}
          >
            <XIcon />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
}

export function DialogActions({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn('dialog-actions', className)} />;
}
