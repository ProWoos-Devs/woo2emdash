import type { EmDashClient, EntryItem } from "../emdash/client.ts";
import { PRODUCTS } from "../schema/catalog.ts";

/**
 * Idempotent writes keyed on the `woo_id` field. Each collection's entries are
 * looked up by indexed field filter, so re-runs update instead of duplicating.
 */
export class EntryWriter {
	private readonly known = new Map<string, Map<number, EntryItem>>();
	created = 0;
	updated = 0;

	private readonly client: EmDashClient;
	private readonly dryRun: boolean;
	private readonly locale: string | undefined;

	constructor(client: EmDashClient, dryRun: boolean, locale?: string) {
		this.client = client;
		this.dryRun = dryRun;
		this.locale = locale;
	}

	entryFor(collection: string, wooId: number): EntryItem | undefined {
		return this.known.get(collection)?.get(wooId);
	}

	private remember(collection: string, wooId: number, item: EntryItem) {
		let m = this.known.get(collection);
		if (!m) {
			m = new Map();
			this.known.set(collection, m);
		}
		m.set(wooId, item);
	}

	/** Lookup ignoring the run's locale, for finding a translation sibling imported in another language. */
	async findAnyLocale(collection: string, wooId: number): Promise<EntryItem | undefined> {
		return this.client.findByField(collection, "woo_id", wooId);
	}

	async find(collection: string, wooId: number): Promise<EntryItem | undefined> {
		const cached = this.entryFor(collection, wooId);
		if (cached) return cached;
		const found = await this.client.findByField(collection, "woo_id", wooId, this.locale);
		if (found) this.remember(collection, wooId, found);
		return found;
	}

	async resolveReferences(wooIds: number[]): Promise<Map<number, string>> {
		const entries = await Promise.all(wooIds.map(async (wooId) => [wooId, await this.find(PRODUCTS, wooId)] as const));
		return new Map(entries.flatMap(([wooId, item]) => item ? [[wooId, item.id] as const] : []));
	}

	/**
	 * Create or update one entry. `publish` mirrors WooCommerce's publish status;
	 * everything else lands as a draft.
	 */
	async upsert(opts: {
		collection: string;
		wooId: number;
		slug: string;
		data: Record<string, unknown>;
		publish: boolean;
		createdAt?: string | undefined;
		taxonomies?: Record<string, string[]> | undefined;
		/** Reference fields, by field slug. EmDash stores these as relations and rejects them inside `data`. */
		references?: Record<string, string[]> | undefined;
		/** EmDash entry id (any locale) this entry is a translation of. Only used on create. */
		translationOf?: string | undefined;
	}): Promise<EntryItem> {
		const existing = await this.find(opts.collection, opts.wooId);
		if (this.dryRun) {
			const item: EntryItem = existing ?? { id: `dry-run:${opts.collection}:${opts.wooId}`, slug: opts.slug, status: "draft", data: {} };
			if (existing) this.updated += 1;
			else this.created += 1;
			this.remember(opts.collection, opts.wooId, item);
			return item;
		}

		if (!existing) {
			// Always create as a draft and publish explicitly: the create endpoint's
			// own publish behaviour was not consistent across entries in testing.
			const body: Record<string, unknown> = { data: opts.data, slug: opts.slug, status: "draft" };
			if (this.locale) body.locale = this.locale;
			if (opts.translationOf) body.translationOf = opts.translationOf;
			if (opts.createdAt) {
				body.createdAt = opts.createdAt;
				if (opts.publish) body.publishedAt = opts.createdAt;
			}
			if (opts.taxonomies) body.taxonomies = opts.taxonomies;
			if (opts.references) body.references = opts.references;
			let item: EntryItem;
			try {
				item = await this.client.createEntry(opts.collection, body);
			} catch (e) {
				// Slug taken by an unrelated entry (multilingual duplicates, earlier manual content): retry with a unique slug.
				if (e instanceof Error && /slug/i.test(e.message)) {
					body.slug = `${opts.slug}-${opts.wooId}`;
					item = await this.client.createEntry(opts.collection, body);
				} else {
					throw e;
				}
			}
			if (opts.publish) {
				await this.client.publishEntry(opts.collection, item.id);
				item = { ...item, status: "published" };
			}
			this.created += 1;
			this.remember(opts.collection, opts.wooId, item);
			return item;
		}

		const body: Record<string, unknown> = { data: opts.data, skipRevision: true };
		if (this.locale) body.locale = this.locale;
		if (existing.slug !== opts.slug && !existing.slug.startsWith(`${opts.slug}-`)) body.slug = opts.slug;
		if (opts.taxonomies) body.taxonomies = opts.taxonomies;
		if (opts.references) body.references = opts.references;
		let item: EntryItem;
		try {
			item = await this.client.updateEntry(opts.collection, existing.id, body);
		} catch (e) {
			if (body.slug && e instanceof Error && /slug/i.test(e.message)) {
				delete body.slug;
				item = await this.client.updateEntry(opts.collection, existing.id, body);
			} else {
				throw e;
			}
		}
		let status = existing.status;
		if (opts.publish && status !== "published") {
			await this.client.publishEntry(opts.collection, existing.id);
			status = "published";
		} else if (!opts.publish && status === "published") {
			await this.client.unpublishEntry(opts.collection, existing.id);
			status = "draft";
		}
		this.updated += 1;
		const merged = { ...item, status };
		this.remember(opts.collection, opts.wooId, merged);
		return merged;
	}

	/** Second-pass update of a few fields (used for cross references once every id is known). */
	async patch(collection: string, id: string, data: Record<string, unknown>, publish: boolean): Promise<void> {
		if (this.dryRun) return;
		const body: Record<string, unknown> = { data, skipRevision: true };
		if (this.locale) body.locale = this.locale;
		await this.client.updateEntry(collection, id, body);
		if (publish) await this.client.publishEntry(collection, id);
	}
}
