import { stripColors } from './friendly.js';

/**
 * Answers AuthMe-style `/login` and `/register` prompts.
 *
 * Only acts when the bot has a password saved and automatic login is on. Each
 * answer is sent once; servers that echo the prompt twice do not get a second
 * command 300 ms later.
 */
export class AuthWatcher {
  constructor({ password, enabled, sendChat, log = () => {} }) {
    this.password = password;
    this.enabled = enabled;
    this.sendChat = sendChat;
    this.log = log;
    this.registered = false;
    this.loggedIn = false;
    this.lastSentAt = 0;
  }

  handleMessage(raw) {
    if (!this.enabled || !this.password) return;
    const text = stripColors(raw).toLowerCase();
    if (!text) return;
    if (Date.now() - this.lastSentAt < 1_500) return;

    const wantsRegister = !this.registered && /register|registration|\/reg\b/.test(text);
    const wantsLogin = !wantsRegister && !this.loggedIn && /\/login|\blogin\b|log in/.test(text);

    if (wantsRegister) {
      this.registered = true;
      this.emit(`/register ${this.password} ${this.password}`);
      this.log('Answered the server registration prompt');
      return;
    }
    if (wantsLogin) {
      this.loggedIn = true;
      this.emit(`/login ${this.password}`);
      this.log('Answered the server login prompt');
    }
  }

  sendPlainPassword() {
    if (!this.enabled || !this.password) return;
    if (this.loggedIn || this.registered) return;
    this.emit(this.password);
  }

  emit(text) {
    this.lastSentAt = Date.now();
    this.sendChat(text);
  }
}
