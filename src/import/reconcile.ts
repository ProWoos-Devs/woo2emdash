import type { EntryItem } from "../emdash/client.ts";

/**
 * Entries that came from this store and are no longer in it: they carry a
 * WooCommerce ID the run did not see. Only meaningful after a run that read the
 * whole catalog, so the caller decides when to ask.
 *
 * Entries without a WooCommerce ID (made by hand in EmDash) are never returned,
 * and neither are entries whose WooCommerce URL belongs to another site, so a
 * second store imported into the same collections is left alone.
 */
export function removedFromStore(entries: Iterable<EntryItem>, seen: ReadonlySet<number>, storeOrigins: ReadonlySet<string>): EntryItem[] {
	const out: EntryItem[] = [];
	for (const entry of entries) {
		const wooId = entry.data.woo_id;
		if (typeof wooId !== "number" || seen.has(wooId)) continue;
		let origin: string;
		try {
			origin = new URL(String(entry.data.woo_permalink)).origin;
		} catch {
			continue;
		}
		if (storeOrigins.has(origin)) out.push(entry);
	}
	return out;
}

/** Origin of a WooCommerce permalink, undefined when it is not a usable URL. */
export function storeOrigin(permalink: unknown): string | undefined {
	try {
		return new URL(String(permalink)).origin;
	} catch {
		return undefined;
	}
}

/**
 * WooCommerce IDs are only unique inside one store. An entry found by ID whose
 * stored WooCommerce URL is on another origin belongs to a different store (or
 * to this store before it changed domains), and writing to it would replace
 * that store's product. True when the two addresses are on different origins.
 */
export function fromOtherStore(existingPermalink: unknown, incomingPermalink: unknown): boolean {
	const existing = storeOrigin(existingPermalink);
	const incoming = storeOrigin(incomingPermalink);
	return existing !== undefined && incoming !== undefined && existing !== incoming;
}
