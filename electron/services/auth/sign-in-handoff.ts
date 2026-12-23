// The website hands its session back over a conduit:// link. Any page can open that link, so a
// handoff is taken without asking only when it echoes the state of a sign-in this app opened in the
// last 10 minutes.

import { randomBytes } from 'node:crypto';

export const SIGN_IN_WINDOW_MS = 10 * 60 * 1000;
const KEPT_REQUESTS = 10;

export type HandoffVerdict = 'adopt' | 'ask' | 'refuse';

export interface Handoff {
  /** The state the link carries back; null when the link has none. */
  state: string | null;
  handoffUser: string;
  signedInUser: string | null;
}

interface SignInRequest {
  state: string;
  at: number;
}

export class SignInRequests {
  private requests: SignInRequest[] = [];

  constructor(
    private readonly now: () => number = Date.now,
    private readonly newState: () => string = () => randomBytes(16).toString('base64url'),
  ) {}

  /** Notes that this app opened the sign-in page; the state goes on the page's address. */
  begin(): string {
    const state = this.newState();
    this.requests = [...this.requests, { state, at: this.now() }].slice(-KEPT_REQUESTS);
    return state;
  }

  judge(handoff: Handoff): HandoffVerdict {
    if (handoff.state === null) return 'ask';
    const request = this.requests.find((r) => r.state === handoff.state);
    if (!request) return 'refuse';
    if (this.now() - request.at >= SIGN_IN_WINDOW_MS) return 'ask';
    if (handoff.signedInUser !== null && handoff.signedInUser !== handoff.handoffUser) return 'ask';
    return 'adopt';
  }

  /** A handoff was taken: the sign-ins this app opened are done. */
  finish(): void {
    this.requests = [];
  }
}
