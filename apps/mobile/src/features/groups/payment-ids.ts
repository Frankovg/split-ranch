/**
 * Client-generated ids for the payments recorded from settle-up suggestions. The API is
 * idempotent on the id, so a retry of the same payment must reuse it (never recording it
 * twice), while a different payment must get a new one.
 */

/** The parts of a suggestion that identify a payment attempt. */
export interface PaymentAttempt {
  fromMemberId: string;
  toMemberId: string;
  /** What the suggestion owed when the payment was recorded. */
  owedCents: number;
  /** What is being paid (all of it, or part). */
  amountCents: number;
}

function attemptKey(a: PaymentAttempt): string {
  return `${a.fromMemberId}-${a.toMemberId}-${a.owedCents}-${a.amountCents}`;
}

export class PaymentIds {
  private readonly ids = new Map<string, string>();

  constructor(private readonly newId: () => string) {}

  /** The same id for the same attempt until it is `recorded`; a new one for anything else. */
  idFor(attempt: PaymentAttempt): string {
    const key = attemptKey(attempt);
    let id = this.ids.get(key);
    if (id === undefined) {
      id = this.newId();
      this.ids.set(key, id);
    }
    return id;
  }

  /** Recorded: an identical suggestion later on (e.g. after a cancel) is a new payment. */
  recorded(attempt: PaymentAttempt): void {
    this.ids.delete(attemptKey(attempt));
  }
}
