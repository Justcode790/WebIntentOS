import type { GatewayFailureCode } from '@/types/domain';

/**
 * The operational knowledge base behind payment diagnosis. Keeping it as data
 * rather than prompt text means the explanation a user sees is deterministic
 * and reviewable - the LLM never invents a failure reason.
 */
export interface FailureProfile {
  code: GatewayFailureCode;
  gatewayCode: string;
  message: string;
  methods: string[];
  weight: number;
  remediation: string;
  category: 'issuer' | 'instrument' | 'risk' | 'infrastructure' | 'customer';
  /** Can the same instrument plausibly succeed on a retry? */
  retriable: boolean;
  /** Who owns the fix. Drives the "what should I do" line in the UI. */
  owner: 'customer' | 'merchant' | 'gateway' | 'issuing_bank';
}

export const FAILURE_PROFILES: readonly FailureProfile[] = [
  { code: 'insufficient_funds', gatewayCode: '51', message: 'Issuing bank declined: insufficient funds in the account', methods: ['card', 'upi', 'netbanking'], weight: 26, remediation: 'Ask the customer to retry with a different instrument or after funding the account. No action needed on our side.', category: 'issuer', retriable: false, owner: 'customer' },
  { code: 'do_not_honour', gatewayCode: '05', message: 'Issuing bank declined the transaction without a specific reason (do not honour)', methods: ['card'], weight: 18, remediation: 'Generic issuer decline — the bank gave no machine-readable reason. Advise the customer to contact their bank or retry with another card or UPI.', category: 'issuer', retriable: true, owner: 'issuing_bank' },
  { code: 'card_expired', gatewayCode: '54', message: 'The card has expired', methods: ['card'], weight: 8, remediation: 'Prompt the customer to update their saved card.', category: 'instrument', retriable: false, owner: 'customer' },
  { code: 'invalid_cvv', gatewayCode: '82', message: 'CVV verification failed', methods: ['card'], weight: 7, remediation: 'Customer entry error. Ask them to re-enter the security code.', category: 'customer', retriable: true, owner: 'customer' },
  { code: 'risk_blocked', gatewayCode: 'RISK_01', message: 'Blocked by gateway risk engine: velocity rule triggered', methods: ['card', 'wallet'], weight: 9, remediation: 'Review the risk score. If the customer is legitimate, request a velocity allowlist from the gateway.', category: 'risk', retriable: false, owner: 'merchant' },
  { code: 'bank_timeout', gatewayCode: '91', message: 'Issuing bank did not respond within the timeout window', methods: ['netbanking', 'upi', 'card'], weight: 12, remediation: 'Transient. Safe to ask the customer to retry — but verify no duplicate capture occurred first.', category: 'infrastructure', retriable: true, owner: 'issuing_bank' },
  { code: 'upi_collect_expired', gatewayCode: 'U69', message: 'UPI collect request expired before the customer approved it', methods: ['upi'], weight: 11, remediation: 'Customer did not approve in time. Re-initiate the collect request.', category: 'customer', retriable: true, owner: 'customer' },
  { code: 'limit_exceeded', gatewayCode: '61', message: 'Transaction amount exceeds the per-transaction limit on the instrument', methods: ['card', 'upi', 'netbanking'], weight: 5, remediation: 'Suggest splitting the order or using a different instrument with a higher limit.', category: 'instrument', retriable: false, owner: 'customer' },
  { code: 'network_error', gatewayCode: 'NET_02', message: 'Network error while contacting the acquirer', methods: ['card', 'upi', 'netbanking', 'wallet'], weight: 3, remediation: 'Infrastructure fault on the gateway side. Retry is safe.', category: 'infrastructure', retriable: true, owner: 'gateway' },
  { code: 'authentication_failed', gatewayCode: '3DS_F', message: '3-D Secure authentication was not completed', methods: ['card'], weight: 1, remediation: 'Customer abandoned or failed the OTP step. Ask them to retry and complete authentication.', category: 'customer', retriable: true, owner: 'customer' },
];

const byCode = new Map(FAILURE_PROFILES.map((p) => [p.code, p]));

export function failureProfile(code: string | null | undefined): FailureProfile | undefined {
  return code ? byCode.get(code as GatewayFailureCode) : undefined;
}

export const CATEGORY_LABELS: Record<FailureProfile['category'], string> = {
  issuer: 'Issuing bank decline',
  instrument: 'Payment instrument problem',
  risk: 'Risk engine block',
  infrastructure: 'Infrastructure fault',
  customer: 'Customer-side action needed',
};

export const OWNER_LABELS: Record<FailureProfile['owner'], string> = {
  customer: 'The customer',
  merchant: 'Our operations team',
  gateway: 'The payment gateway',
  issuing_bank: "The customer's bank",
};
