import { stripColors } from '../../lib/friendly.js';

export interface AuthWatcherOptions {
  password: string | null;
  enabled: boolean;
  sendChat(text: string): void;
  log(note: string): void;
}

/**
 * Watches server chat for AuthMe-style prompts and answers them once.
 * Handles the usual variants: /register <pass> <pass>, /login <pass>,
 * and servers that ask for the password as a normal chat line.
 */
export class AuthWatcher {
  private registered = false;
  private loggedIn = false;
  private lastSentAt = 0;

  constructor(private readonly options: AuthWatcherOptions) {}

  handleMessage(rawMessage: string): void {
    if (!this.options.enabled || !this.options.password) return;
    const text = stripColors(rawMessage).toLowerCase();
    if (!text) return;

    // Never fire the same command twice in a second, some servers echo prompts.
    if (Date.now() - this.lastSentAt < 1_500) return;

    const wantsRegister = /register|registration|\/reg\b/.test(text) && !this.registered;
    const wantsLogin = !wantsRegister && /\/login|\blogin\b|log in/.test(text) && !this.loggedIn;

    if (wantsRegister) {
      this.registered = true;
      this.emit(`/register ${this.options.password} ${this.options.password}`);
      this.options.log('Answered the server registration prompt');
      return;
    }

    if (wantsLogin) {
      this.loggedIn = true;
      this.emit(`/login ${this.options.password}`);
      this.options.log('Answered the server login prompt');
    }
  }

  /** Some servers only accept the password with no command prefix. */
  sendPlainPassword(): void {
    if (!this.options.enabled || !this.options.password) return;
    if (this.loggedIn || this.registered) return;
    this.emit(this.options.password);
  }

  private emit(text: string): void {
    this.lastSentAt = Date.now();
    this.options.sendChat(text);
  }
}
