import { hasPendingDraft, type EmDashClient, type EntryItem } from "../emdash/client.ts";
import { PRODUCTS } from "../schema/catalog.ts";

/**
 * A published entry holds edits that were saved in EmDash and never published.
 * Updating it would publish those edits together with the WooCommerce data, so
 * the importer leaves the entry alone unless told otherwise.
 */
export class PendingDraftError extends Error {
	readonly entryId: string;
	constructor(collection: string, wooId: number, entryId: string) {
		super(
			`${collection} entry for WooCommerce ID ${wooId} has unpublished edits in EmDash, left untouched. Publish or discard them in the EmDash admin, or re-run with --publish-pending-drafts to publish them with the update (also the way to finish an interrupted import).`,
		);
		this.name = "PendingDraftError";
		this.entryId = entryId;
	}
}

function isConflict(e: unknown): boolean {
	return e instanceof Error && /^EmDash 409 .*CONFLICT/.test(e.message);
}

function withoutKeys(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(withoutKeys);
	if (value && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const k of Object.keys(value).sort()) {
			const v = (value as Record<string, unknown>)[k];
			if (k !== "_key" && v !== undefined && v !== null) out[k] = withoutKeys(v);
		}
		return out;
	}
	return value ?? null;
}

/**
 * The fields of `next` that differ from `current`. Portable Text block keys are
 * generated on every conversion, so they are ignored: an unchanged description
 * must not count as an edit.
 */
export function changedFields(next: Record<string, unknown>, current: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(next)) {
		if (v === undefined) continue;
		if (JSON.stringify(withoutKeys(v)) !== JSON.stringify(withoutKeys(current[k]))) out[k] = v;
	}
	return out;
}

/**
 * Idempotent writes keyed on the `woo_id` field. Each collection's entries are
 * looked up by indexed field filter, so re-runs update instead of duplicating.
 *
 * EmDash keeps a save on a published entry as a draft until it is published.
 * Every save and publish here carries the entry's revision token, so an edit
 * made in EmDash while the import runs is reported instead of overwritten.
 */
export class EntryWriter {
	private readonly known = new Map<string, Map<number, EntryItem>>();
	/** Latest revision token per entry id, for the second-pass patch. */
	private readonly revs = new Map<string, string | undefined>();
	created = 0;
	updated = 0;
	/** Publish calls made for entries that already existed. */
	republished = 0;
	/** Existing entries whose WooCommerce data matched what EmDash already had. */
	unchanged = 0;

	private readonly client: EmDashClient;
	private readonly dryRun: boolean;
	private readonly locale: string | undefined;
	private readonly publishPendingDrafts: boolean;

	constructor(client: EmDashClient, dryRun: boolean, locale?: string, publishPendingDrafts = false) {
		this.client = client;
		this.dryRun = dryRun;
		this.locale = locale;
		this.publishPendingDrafts = publishPendingDrafts;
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
			let created: { item: EntryItem; rev: string | undefined };
			try {
				created = await this.client.createEntry(opts.collection, body);
			} catch (e) {
				// Slug taken by an unrelated entry (multilingual duplicates, earlier manual content): retry with a unique slug.
				if (e instanceof Error && /slug/i.test(e.message)) {
					body.slug = `${opts.slug}-${opts.wooId}`;
					created = await this.client.createEntry(opts.collection, body);
				} else {
					throw e;
				}
			}
			let { item, rev } = created;
			if (opts.publish) {
				rev = await this.client.publishEntry(opts.collection, item.id, rev);
				item = { ...item, status: "published" };
			}
			this.created += 1;
			this.revs.set(item.id, rev);
			this.remember(opts.collection, opts.wooId, item);
			return item;
		}

		// The list lookup above returns live data only. The detail read adds the
		// draft state and the revision token every following write is tied to.
		const detail = await this.client.getEntry(opts.collection, existing.id);
		const current = detail.item;
		if (current.status === "published" && hasPendingDraft(current) && !this.publishPendingDrafts) {
			throw new PendingDraftError(opts.collection, opts.wooId, existing.id);
		}

		const body: Record<string, unknown> = { data: changedFields(opts.data, current.data), skipRevision: true };
		if (detail.rev) body._rev = detail.rev;
		if (this.locale) body.locale = this.locale;
		// The only suffix the importer adds itself is the WooCommerce ID, on a slug collision at creation.
		if (existing.slug !== opts.slug && existing.slug !== `${opts.slug}-${opts.wooId}`) body.slug = opts.slug;
		if (opts.taxonomies) body.taxonomies = opts.taxonomies;
		if (opts.references) body.references = opts.references;
		try {
			let saved: { item: EntryItem; rev: string | undefined };
			try {
				saved = await this.client.updateEntry(opts.collection, existing.id, body);
			} catch (e) {
				if (body.slug && !isConflict(e) && e instanceof Error && /slug/i.test(e.message)) {
					delete body.slug;
					saved = await this.client.updateEntry(opts.collection, existing.id, body);
				} else {
					throw e;
				}
			}
			let rev = saved.rev ?? detail.rev;
			let status = current.status;
			const staged = hasPendingDraft(saved.item);
			if (opts.publish && (status !== "published" || staged)) {
				rev = await this.client.publishEntry(opts.collection, existing.id, rev);
				status = "published";
				this.republished += 1;
			} else if (!opts.publish && status === "published") {
				rev = await this.client.unpublishEntry(opts.collection, existing.id, rev);
				status = "draft";
			} else if (saved.item.draftRevisionId === current.draftRevisionId) {
				this.unchanged += 1;
			}
			this.updated += 1;
			const merged = { ...saved.item, status };
			this.revs.set(existing.id, rev);
			this.remember(opts.collection, opts.wooId, merged);
			return merged;
		} catch (e) {
			if (isConflict(e)) throw new Error(`changed in EmDash while the import was running, left as it is now. Re-run the import to update it. (${(e as Error).message})`);
			throw e;
		}
	}

	/**
	 * Second-pass update of a few fields on an entry this run already wrote (cross
	 * references to entries that did not exist yet in the first pass). Tied to the
	 * revision the first pass left, so an edit made in between is not overwritten.
	 */
	async patch(collection: string, id: string, data: Record<string, unknown>, publish: boolean): Promise<void> {
		if (this.dryRun) return;
		const body: Record<string, unknown> = { data, skipRevision: true };
		const rev = this.revs.get(id);
		if (rev) body._rev = rev;
		if (this.locale) body.locale = this.locale;
		try {
			const saved = await this.client.updateEntry(collection, id, body);
			let next = saved.rev ?? rev;
			if (publish && hasPendingDraft(saved.item)) next = await this.client.publishEntry(collection, id, next);
			this.revs.set(id, next);
		} catch (e) {
			if (isConflict(e)) throw new Error(`changed in EmDash while the import was running, left as it is now. Re-run the import to update it. (${(e as Error).message})`);
			throw e;
		}
	}
}
