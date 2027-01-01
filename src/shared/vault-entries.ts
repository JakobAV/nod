import { z } from 'zod';

const vaultLoginEntrySchema = z.object({
  kind: z.literal('login'),
  id: z.string(),
  label: z.string(),
  origin: z.string(),
  usernameHint: z.string(),
  identifierLabel: z.string().optional(),
  updatedAt: z.string(),
});
const vaultCardEntrySchema = z.object({
  kind: z.literal('card'),
  id: z.string(),
  label: z.string(),
  brand: z.string(),
  last4: z.string(),
  expiryMonth: z.number(),
  expiryYear: z.number(),
  updatedAt: z.string(),
});
export const vaultListSchema = z.array(
  z.discriminatedUnion('kind', [
    vaultLoginEntrySchema.extend({
      username: z.string(),
      unreadable: z.literal(true).optional(),
    }),
    vaultCardEntrySchema,
  ]),
);
export type VaultLoginEntry = z.infer<typeof vaultLoginEntrySchema>;
export type VaultCardEntry = z.infer<typeof vaultCardEntrySchema>;
export type VaultEntry = VaultLoginEntry | VaultCardEntry;
export type VaultListEntry = z.infer<typeof vaultListSchema>[number];
