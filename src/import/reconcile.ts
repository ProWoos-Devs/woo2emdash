import type { EntryItem } from "../emdash/client.ts";

/**
 * Identity of a WooCommerce installation: the address given to the importer,
 * with its path. Two shops on one domain (`/` and `/shop2`) differ here, which
 * the origin of a product URL cannot tell.
 */
export function storeKey(wooUrl: string): string {
	const url = new URL(wooUrl);
	return url.origin + url.pathname.replace(/\/+$/, "");
}

/**
 * Which store an entry belongs to, seen from the store being imported.
 *
 * Entries written since `woo_store` exists carry the store's identity and are
 * compared on it. Older entries only have their WooCommerce URL, so for them
 * the origin of that URL is all there is; they get the identity on their next
 * update. "unknown" means the entry gives nothing to compare.
 */
export function entryStore(entry: EntryItem, key: string, incomingPermalink: unknown): "same" | "other" | "unknown" {
	const stored = entry.data.woo_store;
	if (typeof stored === "string" && stored !== "") return stored === key ? "same" : "other";
	const existing = storeOrigin(entry.data.woo_permalink);
	const incoming = storeOrigin(incomingPermalink);
	if (existing === undefined || incoming === undefined) return "unknown";
	return existing === incoming ? "same" : "other";
}

/** What to call the store an entry came from, for messages. */
export function entryStoreName(entry: EntryItem): string {
	const stored = entry.data.woo_store;
	return typeof stored === "string" && stored !== "" ? stored : (storeOrigin(entry.data.woo_permalink) ?? "an unknown address");
}

/**
 * Entries that came from this store and are no longer in it: they carry a
 * WooCommerce ID the run did not see. Only meaningful after a run that read the
 * whole catalog, so the caller decides when to ask.
 *
 * Entries without a WooCommerce ID (made by hand in EmDash) are never returned,
 * and neither are entries of another store: an entry counts as this store's
 * when it carries this store's identity, or, for entries from before that
 * field existed, when its WooCommerce URL is on one of this store's origins.
 */
export function removedFromStore(entries: Iterable<EntryItem>, seen: ReadonlySet<number>, key: string, storeOrigins: ReadonlySet<string>): EntryItem[] {
	const out: EntryItem[] = [];
	for (const entry of entries) {
		const wooId = entry.data.woo_id;
		if (typeof wooId !== "number" || seen.has(wooId)) continue;
		const stored = entry.data.woo_store;
		if (typeof stored === "string" && stored !== "") {
			if (stored === key) out.push(entry);
			continue;
		}
		const origin = storeOrigin(entry.data.woo_permalink);
		if (origin !== undefined && storeOrigins.has(origin)) out.push(entry);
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
