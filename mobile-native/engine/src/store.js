import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';

/**
 * Bots, the server list and settings, kept as one small JSON file.
 *
 * Deliberately not SQLite: on a phone the dataset is tens of rows, and a file
 * that can be copied out with `adb pull` is easier to trust than an opaque
 * database. Writes go through a temporary file so a kill mid-write cannot
 * leave a truncated file behind.
 */
export class Store {
  constructor(file) {
    this.file = file;
    this.data = {
      bots: [],
      settings: {},
      servers: null,
      serversCheckedAt: null,
      // When the published server address was last fetched from the repository.
      // Separate from serversCheckedAt: two files, two refresh clocks.
      defaultsCheckedAt: null
    };
    this.saving = null;
  }

  async load() {
    await mkdir(path.dirname(this.file), { recursive: true });
    try {
      const raw = await readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.data = {
        bots: Array.isArray(parsed.bots) ? parsed.bots : [],
        settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
        servers: parsed.servers ?? null,
        serversCheckedAt: parsed.serversCheckedAt ?? null,
        defaultsCheckedAt: parsed.defaultsCheckedAt ?? null
      };
    } catch (error) {
      if (error.code !== 'ENOENT') {
        // A corrupt file must not brick the app: keep a copy and start clean.
        await rename(this.file, `${this.file}.broken`).catch(() => {});
      }
      this.data = {
        bots: [],
        settings: {},
        servers: null,
        serversCheckedAt: null,
        defaultsCheckedAt: null
      };
    }
    return this.data;
  }

  save() {
    // Serialise writes; two saves in the same tick would otherwise race.
    this.saving = (this.saving ?? Promise.resolve()).then(async () => {
      const temporary = `${this.file}.tmp`;
      await writeFile(temporary, JSON.stringify(this.data, null, 2), 'utf8');
      await rename(temporary, this.file);
    });
    return this.saving;
  }

  listBots() {
    return this.data.bots;
  }

  getBot(id) {
    return this.data.bots.find((bot) => bot.id === id) ?? null;
  }

  async upsertBot(bot) {
    const index = this.data.bots.findIndex((item) => item.id === bot.id);
    if (index >= 0) this.data.bots[index] = { ...this.data.bots[index], ...bot };
    else this.data.bots.push(bot);
    await this.save();
    return this.getBot(bot.id);
  }

  async removeBot(id) {
    this.data.bots = this.data.bots.filter((bot) => bot.id !== id);
    await this.save();
  }

  getSettings() {
    return this.data.settings;
  }

  async setSettings(settings) {
    this.data.settings = { ...this.data.settings, ...settings };
    await this.save();
    return this.data.settings;
  }

  /** Record the moment the published address was last read from the network. */
  async markDefaultsChecked(at) {
    this.data.defaultsCheckedAt = at ?? new Date().toISOString();
    await this.save();
  }

  async setServers(list, checkedAt) {
    this.data.servers = list;
    this.data.serversCheckedAt = checkedAt ?? new Date().toISOString();
    await this.save();
  }

  /**
   * Which servers this build should suggest. `assets/servers.json` is generated
   * from the repository at build time; a list saved at runtime (after a refresh)
   * always wins, and the user can of course type their own address instead.
   */
  getServers() {
    return this.data.servers ?? [];
  }
}
