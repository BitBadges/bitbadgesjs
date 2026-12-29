/**
 * Lightweight catalog of PaymentRequestV2 / PaymentLinkV1 example descriptors.
 *
 * Split from `payment-request-examples.ts` so discovery surfaces
 * (`builder/standards.ts`, `cli/commands/build.ts`) do not eagerly pull in
 * `zod` (`core/payment-requests-v2.ts`) or `ethers` (`address-converter/converter.ts`)
 * at module evaluation time.
 */
export const PAYMENT_REQUEST_EXAMPLES = [
  { id: 'specific', description: 'One named payer pays once.' },
  { id: 'anyone', description: 'First eligible public payer pays once; recipients are excluded.' },
  { id: 'one', description: 'One of two eligible payers settles a shared obligation.' },
  { id: 'all', description: 'Each named payer owes an independent share.' },
  { id: 'threshold', description: 'Two distinct payers from a three-person roster.' },
  { id: 'installments', description: 'One payer owes two independently timed payments.' },
  { id: 'partial', description: 'One payer settles a target in integer payout quanta.' },
  { id: 'target', description: 'Public contributors share an integer-quantum target.' },
  { id: 'link', description: 'Reusable fixed payments with no finite completion target.' }
] as const;
