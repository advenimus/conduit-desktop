// The website hands its session back over a conduit:// link. Any page can open that link, so a
// handoff is taken without asking only right after this app opened the sign-in page itself.

import { randomBytes } from 'node:crypto';

export const SIGN_IN_WINDOW_MS = 10 * 60 * 1000;
const KEPT_REQUESTS = 10;

export type HandoffVerdict = 'adopt' | 'ask' | 'refuse';

export interface Handoff {
  /** The state the link carries back, when the website echoes it. */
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
    const fresh = (r: SignInRequest) => this.now() - r.at < SIGN_IN_WINDOW_MS;
    let opened: boolean;
    if (handoff.state !== null) {
      const request = this.requests.find((r) => r.state === handoff.state);
      if (!request) return 'refuse';
      opened = fresh(request);
    } else {
      opened = this.requests.some(fresh);
    }
    if (!opened) return 'ask';
    if (handoff.signedInUser !== null && handoff.signedInUser !== handoff.handoffUser) return 'ask';
    return 'adopt';
  }

  /** A handoff was taken: the sign-ins this app opened are done. */
  finish(): void {
    this.requests = [];
  }
}
