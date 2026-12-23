// Copied from Infinitary (MIT, see ../../LICENSE):
// src/core/browser/privateSites.ts at commit 205dcebba.
// Differs from the source: Without the channels of Settings.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  normalizePrivateSite,
  type PrivateSiteChange,
  privateSiteSchema,
} from "../../shared/privateSites";
import { z } from "zod";

/**
 * The captain's private sites list (docs/task-browser.md, "Private sites"):
 * the names and suffixes task browsers on every computer may reach on a
 * private network. The home keeps it in one file and is its one writer; a
 * computer that runs work reads it from the home as a browser opens
 * (`inf:work:private-sites`) and keeps no copy. Only the captain adds an
 * entry - in Settings, or by the captain's click on the app's Allow card.
 */

const fileSchema = z.object({ version: z.literal(1), sites: z.array(privateSiteSchema) });

export class PrivateSites {
  private readonly listeners = new Set<(sites: string[]) => void>();

  constructor(private readonly file: string) {}

  onChange(listener: (sites: string[]) => void): void {
    this.listeners.add(listener);
  }

  /** Every entry, in the order the captain added them; an unreadable file lists none. */
  list(): string[] {
    try {
      const parsed = fileSchema.safeParse(JSON.parse(readFileSync(this.file, "utf8")));
      return parsed.success ? parsed.data.sites : [];
    } catch {
      return [];
    }
  }

  /** Add a name or suffix the captain typed or allowed; one already listed stays once. */
  add(input: string): PrivateSiteChange {
    const checked = normalizePrivateSite(input);
    if (!checked.ok) return checked;
    const sites = this.list();
    if (!sites.includes(checked.site)) {
      sites.push(checked.site);
      this.write(sites);
      this.changed(sites);
    }
    return { ok: true, sites };
  }

  remove(site: string): PrivateSiteChange {
    const sites = this.list();
    const kept = sites.filter((listed) => listed !== site);
    if (kept.length !== sites.length) {
      this.write(kept);
      this.changed(kept);
    }
    return { ok: true, sites: kept };
  }

  private changed(sites: string[]): void {
    for (const listener of this.listeners) listener([...sites]);
  }

  private write(sites: string[]): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify({ version: 1, sites })}\n`, { mode: 0o600 });
    renameSync(temp, this.file);
  }
}
