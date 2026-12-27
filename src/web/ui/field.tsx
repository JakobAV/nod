import { createContext, type ReactNode } from 'react';
import { Field as FieldPrimitive } from '@base-ui/react/field';

export const FieldLabel = createContext<string | undefined>(undefined);

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <FieldPrimitive.Root className="field">
      <FieldPrimitive.Label className="field-label">{label}</FieldPrimitive.Label>
      <FieldLabel value={label}>{children}</FieldLabel>
      {hint && (
        <FieldPrimitive.Description className="field-hint">{hint}</FieldPrimitive.Description>
      )}
    </FieldPrimitive.Root>
  );
}
