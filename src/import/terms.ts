import type { EmDashClient } from "../emdash/client.ts";
import { log } from "../log.ts";
import { attributeTaxonomyName } from "../schema/catalog.ts";
import type { WooClient } from "../woo/client.ts";
import type { WooGlobalAttribute, WooTerm } from "../woo/types.ts";

interface TermRef {
	slug: string;
	id: string;
	/** Name of the EmDash term. EmDash terms cannot carry a WooCommerce ID, so the name is what tells whose term it is. */
	label?: string;
}

// Allocate from the entire source taxonomy, including terms outside a limited run.
// Reserve natural slugs first so a generated suffix cannot steal another term's slug.
// A slug EmDash already holds is only reused by the source term of the same name:
// that applies to the plain slug and to every suffixed candidate alike.
export function assignSlugs(terms: WooTerm[], existing: Map<string, { label?: string | undefined }>): Map<number, string> {
	const groups = new Map<string, WooTerm[]>();
	for (const term of terms.sort((a, b) => a.id - b.id)) {
		const slug = termSlug(term);
		const group = groups.get(slug) ?? [];
		group.push(term);
		groups.set(slug, group);
	}
	const reserved = new Set(groups.keys());
	const result = new Map<number, string>();
	for (const [base, group] of groups) {
		// The plain slug goes to the term already holding it in EmDash (matched by
		// name). When EmDash has no term with that slug, the oldest source term
		// takes it. When EmDash holds it under another name, every term is suffixed.
		const held = existing.get(base);
		const owner = held ? group.find((term) => term.name === held.label) : group[0];
		if (owner) result.set(owner.id, base);
		for (const term of group) {
			if (term === owner) continue;
			let slug = `${base}-${term.id}`;
			while (reserved.has(slug) || heldByAnother(existing, slug, term)) slug += `-${term.id}`;
			reserved.add(slug);
			result.set(term.id, slug);
		}
	}
	return result;
}

function heldByAnother(existing: Map<string, { label?: string | undefined }>, slug: string, term: WooTerm): boolean {
	const held = existing.get(slug);
	return held !== undefined && held.label !== undefined && held.label !== term.name;
}

/**
 * Creates EmDash terms on demand, only for terms that imported products
 * reference (plus their ancestors), and remembers the mapping so entries can
 * be assigned by slug.
 *
 * Why on demand: multilingual WooCommerce stores hold one copy of every term
 * per language, all sharing a slug. Importing one language must not drag the
 * other languages' terms along. A term is matched to an existing EmDash term
 * by slug, so re-runs reuse what is there.
 */
export class TermSync {
	private readonly woo: WooClient;
	private readonly emdash: EmDashClient;
	private readonly dryRun: boolean;
	private readonly locale: string | undefined;
	/** taxonomy -> all WooCommerce terms by id (read once per taxonomy) */
	private readonly wooTerms = new Map<string, Map<number, WooTerm>>();
	/** taxonomy -> all WooCommerce terms by lowercased name (attributes are referenced by name) */
	private readonly wooByName = new Map<string, Map<string, WooTerm>>();
	/** taxonomy -> EmDash terms by slug */
	private readonly emdashTerms = new Map<string, Map<string, TermRef>>();
	/** taxonomy -> woo term id -> EmDash term */
	private readonly resolved = new Map<string, Map<number, TermRef>>();
	private readonly sourceSlugs = new Map<string, Map<number, string>>();
	/** taxonomy -> woo term id -> in-flight resolution, so concurrent callers share one create */
	private readonly inflight = new Map<string, Map<number, Promise<TermRef | undefined>>>();
	/** woo attribute taxonomy slug (pa_color) -> EmDash taxonomy name (pa_color) */
	readonly attributeTaxonomies = new Map<string, string>();
	created = 0;

	constructor(woo: WooClient, emdash: EmDashClient, dryRun: boolean, locale?: string) {
		this.woo = woo;
		this.emdash = emdash;
		this.dryRun = dryRun;
		this.locale = locale;
	}

	/** Reads the store's term lists once. Nothing is written here. */
	async load(): Promise<void> {
		await this.loadTaxonomy("product_category", "products/categories");
		await this.loadTaxonomy("product_tag", "products/tags");
		const brands = await this.woo.optional<unknown[]>("products/brands", { per_page: 1 });
		if (brands !== null) await this.loadTaxonomy("product_brand", "products/brands");
		else log.warn("No products/brands endpoint on this store, product_brand stays empty.");
		for await (const attr of this.woo.all<WooGlobalAttribute>("products/attributes")) {
			const name = attributeTaxonomyName(attr.slug);
			this.attributeTaxonomies.set(attr.slug, name);
			await this.loadTaxonomy(name, `products/attributes/${attr.id}/terms`);
		}
	}

	attributeTaxonomy = (wooSlug: string): string | null => this.attributeTaxonomies.get(wooSlug) ?? null;

	/** EmDash slug for a WooCommerce term id, creating the term (and its ancestors) when needed. */
	async ensureById(taxonomy: string, wooId: number): Promise<string | undefined> {
		const term = this.wooTerms.get(taxonomy)?.get(wooId);
		if (!term) throw new Error(`Missing WooCommerce term in ${taxonomy}: ${wooId}`);
		return (await this.ensure(taxonomy, term))?.slug;
	}

	/** Same, for attribute options, which WooCommerce reports by name. */
	async ensureByName(taxonomy: string, name: string): Promise<string | undefined> {
		const term = this.wooByName.get(taxonomy)?.get(name.trim().toLowerCase());
		if (!term) throw new Error(`Missing WooCommerce term in ${taxonomy}: ${name}`);
		return (await this.ensure(taxonomy, term))?.slug;
	}

	private async loadTaxonomy(taxonomy: string, wooPath: string): Promise<void> {
		const byId = new Map<number, WooTerm>();
		const byName = new Map<string, WooTerm>();
		for await (const t of this.woo.all<WooTerm>(wooPath)) {
			byId.set(t.id, t);
			if (!byName.has(t.name.trim().toLowerCase())) byName.set(t.name.trim().toLowerCase(), t);
		}
		this.wooTerms.set(taxonomy, byId);
		this.wooByName.set(taxonomy, byName);
		const existingTerms = await this.emdash.terms(taxonomy, this.locale);
		const existing = new Map(existingTerms.map((t) => [t.slug, { label: t.label, id: t.id }]));
		this.emdashTerms.set(taxonomy, new Map([...existing].map(([slug, term]) => [slug, { slug, id: term.id, label: term.label }])));
		this.resolved.set(taxonomy, new Map());
		this.sourceSlugs.set(taxonomy, assignSlugs([...byId.values()], existing));
		this.inflight.set(taxonomy, new Map());
		log.info(`${taxonomy}: ${byId.size} terms in WooCommerce, ${existing.size} already in EmDash`);
	}

	/**
	 * Callers run concurrently (a product's categories are resolved with
	 * Promise.all), so one term must never be created twice: the first call
	 * for a term id does the work and later ones await the same promise.
	 */
	private ensure(taxonomy: string, term: WooTerm): Promise<TermRef | undefined> {
		const done = this.resolved.get(taxonomy)?.get(term.id);
		if (done) return Promise.resolve(done);
		const flights = this.inflight.get(taxonomy)!;
		let p = flights.get(term.id);
		if (!p) {
			p = this.ensureNow(taxonomy, term).finally(() => flights.delete(term.id));
			flights.set(term.id, p);
		}
		return p;
	}

	private async ensureNow(taxonomy: string, term: WooTerm): Promise<TermRef | undefined> {

		let parent: TermRef | undefined;
		if (term.parent) {
			const parentTerm = this.wooTerms.get(taxonomy)?.get(term.parent);
			if (parentTerm) parent = await this.ensure(taxonomy, parentTerm);
		}

		const existing = this.emdashTerms.get(taxonomy)!;
		const slugs = this.sourceSlugs.get(taxonomy)!;
		let slug = slugs.get(term.id)!;
		let ref = existing.get(slug);
		if (!ref) {
			if (this.dryRun) {
				ref = { slug, id: `dry-run:${slug}` };
				existing.set(slug, ref);
				this.created += 1;
				this.resolved.get(taxonomy)!.set(term.id, ref);
				return ref;
			}
			// A slug that turns out to be taken is reused only when the term holding it
			// has this term's name (another process created it meanwhile). Otherwise it
			// belongs to something else, and the next free suffix is tried.
			const reserved = new Set(slugs.values());
			for (let attempt = 0; attempt < 5 && !ref; attempt += 1) {
				ref = await this.create(taxonomy, slug, term, parent);
				if (ref) break;
				await this.reload(taxonomy);
				const held = existing.get(slug);
				if (held && !heldByAnother(existing, slug, term)) {
					ref = held;
					break;
				}
				do { slug += `-${term.id}`; } while (reserved.has(slug) || heldByAnother(existing, slug, term));
				ref = existing.get(slug);
			}
			if (!ref) throw new Error(`${taxonomy}: could not create term ${term.slug} (${term.id})`);
			existing.set(slug, ref);
			this.created += 1;
		}
		this.resolved.get(taxonomy)!.set(term.id, ref);
		return ref;
	}

	private async reload(taxonomy: string): Promise<void> {
		const existing = this.emdashTerms.get(taxonomy)!;
		for (const t of await this.emdash.terms(taxonomy, this.locale)) {
			if (!existing.has(t.slug)) existing.set(t.slug, { slug: t.slug, id: t.id, label: t.label });
		}
	}

	/** Returns undefined when EmDash reports the slug as already taken (409). */
	private async create(taxonomy: string, slug: string, term: WooTerm, parent: TermRef | undefined): Promise<TermRef | undefined> {
		if (this.dryRun) return { slug, id: `dry-run:${slug}` };
		const body: Record<string, unknown> = { slug, label: term.name };
		if (this.locale) body.locale = this.locale;
		if (parent) body.parentId = parent.id;
		if (term.description) body.description = term.description;
		try {
			const made = await this.emdash.createTerm(taxonomy, body);
			return { slug: made.slug, id: made.id, label: term.name };
		} catch (e) {
			if (e instanceof Error && /\b409\b|CONFLICT/.test(e.message)) return undefined;
			throw e;
		}
	}
}

/** WooCommerce percent-encodes non-Latin slugs; EmDash wants a plain slug. */
function termSlug(term: WooTerm): string {
	let s = term.slug;
	try {
		s = decodeURIComponent(s);
	} catch {
		/* keep as is */
	}
	s = s
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return s || `term-${term.id}`;
}
