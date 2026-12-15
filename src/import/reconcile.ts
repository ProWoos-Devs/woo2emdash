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
