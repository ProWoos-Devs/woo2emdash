import type { Cli } from "../config.ts";
import { EmDashClient, type EntryItem } from "../emdash/client.ts";
import { entrySlug, gmtDate, productData, productLanguage, variationData, type StoreUnits } from "../import/convert.ts";
import { EntryWriter, PendingDraftError } from "../import/entries.ts";
import { hasImageBlock, relinkImages } from "../import/images.ts";
import { holdBackFailedMedia, MediaImporter, type MediaValue } from "../import/media.ts";
import { entryStore, entryStoreName, removedFromStore, storeKey } from "../import/reconcile.ts";
import { TermSync } from "../import/terms.ts";
import { log } from "../log.ts";
import { PRODUCTS, VARIATIONS } from "../schema/catalog.ts";
import { targetProblems } from "./schema.ts";
import { WooClient, type ListingCheck } from "../woo/client.ts";
import type { WooProduct, WooSetting, WooVariation } from "../woo/types.ts";

interface Pending {
	product: WooProduct;
	entryId: string;
	publish: boolean;
	/** Cross references still to write in the second pass: a linked product did not exist yet, or the entry was skipped. */
	linksDeferred: boolean;
}

const linkIds = (p: WooProduct) => [...new Set([...p.upsell_ids, ...p.cross_sell_ids, ...p.grouped_products])];

/** Linked WooCommerce product ids with no EmDash entry, by relationship, as text for the report. Empty when all resolved. */
export function missingLinks(p: Pick<WooProduct, "upsell_ids" | "cross_sell_ids" | "grouped_products">, resolved: Map<number, string>): string {
	const parts: string[] = [];
	for (const [label, ids] of [["upsells", p.upsell_ids], ["cross-sells", p.cross_sell_ids], ["grouped products", p.grouped_products]] as const) {
		const missing = ids.filter((id) => !resolved.has(id));
		if (missing.length > 0) parts.push(`${label} ${missing.join(", ")}`);
	}
	return parts.join("; ");
}

function productLinks(p: WooProduct, resolved: Map<number, string>) {
	const resolve = (ids: number[]) => ids.map((id) => resolved.get(id)).filter((id): id is string => Boolean(id));
	return { upsells: resolve(p.upsell_ids), cross_sells: resolve(p.cross_sell_ids), grouped_products: resolve(p.grouped_products) };
}

async function storeUnits(woo: WooClient): Promise<StoreUnits> {
	const settings = [
		...((await woo.optional<WooSetting[]>("settings/general")) ?? []),
		...((await woo.optional<WooSetting[]>("settings/products")) ?? []),
	];
	const get = (id: string) => {
		const v = settings.find((s) => s.id === id)?.value;
		return typeof v === "string" && v !== "" ? v : undefined;
	};
	return {
		currency: get("woocommerce_currency"),
		weightUnit: get("woocommerce_weight_unit"),
		dimensionUnit: get("woocommerce_dimension_unit"),
	};
}

/**
 * EmDash replaces only the taxonomies named in a save, so every taxonomy the
 * importer manages is always named: an empty list is what removes the last
 * tag, category or attribute value on a re-run. A taxonomy WooCommerce did not
 * report at all (brands on older stores) is left out and stays as it is.
 */
export async function termAssignments(p: WooProduct, terms: TermSync): Promise<Record<string, string[]>> {
	const out: Record<string, string[]> = {};
	for (const taxonomy of terms.attributeTaxonomies.values()) out[taxonomy] = [];
	const add = async (taxonomy: string, slugs: Promise<string | undefined>[]) => {
		out[taxonomy] = (await Promise.all(slugs)).filter((s): s is string => Boolean(s));
	};
	await add("product_category", p.categories.map((c) => terms.ensureById("product_category", c.id)));
	await add("product_tag", p.tags.map((t) => terms.ensureById("product_tag", t.id)));
	if (p.brands) await add("product_brand", p.brands.map((b) => terms.ensureById("product_brand", b.id)));
	for (const a of p.attributes) {
		if (a.id === 0 || !a.slug) continue;
		const taxonomy = terms.attributeTaxonomy(a.slug);
		if (!taxonomy) continue;
		await add(taxonomy, a.options.map((o) => terms.ensureByName(taxonomy, o)));
	}
	return out;
}

/** Same rule for variations: an attribute set to "any" or removed clears its taxonomy. */
export async function variationTerms(v: WooVariation, terms: TermSync): Promise<Record<string, string[]>> {
	const out: Record<string, string[]> = {};
	for (const taxonomy of terms.attributeTaxonomies.values()) out[taxonomy] = [];
	for (const a of v.attributes) {
		if (a.id === 0 || !a.slug || !a.option) continue;
		const taxonomy = terms.attributeTaxonomy(a.slug);
		const slug = taxonomy ? await terms.ensureByName(taxonomy, a.option) : undefined;
		if (taxonomy && slug) out[taxonomy] = [slug];
	}
	return out;
}

export async function runImport(cli: Cli): Promise<boolean> {
	const dryRun = cli.flags.dryRun;
	const wooCfg = cli.woo();
	const emdashCfg = cli.emdash();
	const woo = new WooClient(wooCfg);
	const emdash = new EmDashClient(emdashCfg);
	const mediaOrigins = new Set([new URL(wooCfg.url).origin, ...cli.flags.mediaOrigins]);
	const media = cli.flags.skipMedia ? undefined : new MediaImporter(emdash, mediaOrigins, dryRun);
	const locale = cli.flags.locale;
	const writer = new EntryWriter(emdash, dryRun, locale, cli.flags.publishPendingDrafts);
	const terms = new TermSync(woo, emdash, dryRun, locale);
	let relinkedImages = 0;
	let linkedTranslations = 0;
	const errors: string[] = [];
	let conflicts = 0;
	let mediaIncomplete = 0;
	// What the store holds right now, for spotting entries whose source is gone.
	const seenProducts = new Set<number>();
	const seenVariations = new Set<number>();
	const storeOrigins = new Set<string>();
	let variationsComplete = !cli.flags.skipVariations;
	// Set when a variation listing came back unusable. Not set by --skip-variations, which is a choice and not a fault.
	let variationsIncompleteReason = "";
	const productListing: ListingCheck = { complete: false };
	let storeChecked = false;
	let descriptionsKept = 0;
	// Which WooCommerce installation this is: the configured address with its path, stored on every entry.
	const store = storeKey(wooCfg.url);
	const otherStore = (what: string, existing: EntryItem) =>
		new Error(`${what} is already in EmDash for another WooCommerce store (${entryStoreName(existing)}), left untouched. WooCommerce IDs are only unique inside one store, so each store needs its own EmDash site. If this is the same store at a new address, re-run with --allow-other-store.`);
	const convertOptions = { buyerData: cli.flags.includeBuyerData };

	log.step(`${dryRun ? "Dry run: " : ""}importing ${wooCfg.url} into ${emdashCfg.url}${cli.flags.lang ? ` (language ${cli.flags.lang})` : ""}`);

	const problems = await targetProblems(emdash, woo);
	if (problems.length > 0) {
		for (const problem of problems) log.error(problem);
		log.error(`The EmDash site is not ready for this import (${problems.length} problems). Run "schema apply" with the store connected; it adds what is missing and names what it cannot change. Nothing was written.`);
		return false;
	}

	const units = await storeUnits(woo);
	log.info(`store currency ${units.currency ?? "?"}, weight ${units.weightUnit ?? "?"}, dimensions ${units.dimensionUnit ?? "?"}`);

	log.step("Terms");
	await terms.load();

	log.step("Products");
	const pending: Pending[] = [];
	let seen = 0;
	const productParams: Record<string, string> = { status: "any" };
	if (cli.flags.lang) productParams.lang = cli.flags.lang; // server-side filter with WC Multilang 1.3.0+, ignored elsewhere
	if (cli.flags.since) {
		productParams.modified_after = new Date(cli.flags.since).toISOString();
		log.info(`only products modified after ${productParams.modified_after}`);
	}
	for await (const p of woo.all<WooProduct>("products", productParams, undefined, productListing)) {
		if (cli.flags.lang && productLanguage(p) !== cli.flags.lang.toLowerCase()) continue;
		if (cli.flags.limit !== undefined && seen >= cli.flags.limit) break;
		seen += 1;
		seenProducts.add(p.id);
		try {
			storeOrigins.add(new URL(p.permalink).origin);
		} catch {
			/* no usable permalink */
		}
		// Before the first write: a target that already holds another store's catalog is not written to at all.
		if (!storeChecked && !cli.flags.allowOtherStore) {
			storeChecked = true;
			const present: EntryItem[] = [];
			for await (const entry of emdash.allEntries(PRODUCTS, locale)) {
				if (typeof entry.data.woo_id === "number" && entryStore(entry, store, p.permalink) !== "unknown") present.push(entry);
				if (present.length >= 100) break;
			}
			if (present.length > 0 && !present.some((entry) => entryStore(entry, store, p.permalink) === "same")) {
				log.error(`This EmDash site already holds a catalog imported from ${entryStoreName(present[0]!)}, and this store is ${store}. WooCommerce IDs are only unique inside one store, so a second store would overwrite the first. Use a separate EmDash site, or re-run with --allow-other-store if this is the same store at a new address. Nothing was written.`);
				return false;
			}
		}
		const currentVisibility = p.post_status;
		const publish = p.status === "publish" && !p.post_password && currentVisibility !== "private" && currentVisibility !== "draft";
		try {
			const [first, ...rest] = p.images;
			const existing = await writer.find(PRODUCTS, p.id);
			if (existing && !cli.flags.allowOtherStore && entryStore(existing, store, p.permalink) === "other") throw otherStore(`WooCommerce ID ${p.id}`, existing);
			const featured = media ? await media.image(first) : existing?.data.featured_image as MediaValue | undefined;
			const gallery: MediaValue[] = media
				? (await Promise.all(rest.map((img) => media.image(img)))).filter((m): m is MediaValue => Boolean(m))
				: ((existing?.data.gallery ?? []) as Array<{ image: MediaValue }>).map((item) => item.image);
			const data = productData(p, units, terms.attributeTaxonomy, featured, gallery, convertOptions);
			data.woo_store = store;
			let failedImages = media ? p.images.filter((img) => media.hasFailed(img)).length : 0;
			let contentFailed = false;
			// Links to products that already exist go into this one write. The rest wait for the second pass.
			const wanted = linkIds(p);
			const resolvedLinks = await writer.resolveReferences(wanted);
			const linksDeferred = resolvedLinks.size < wanted.length;
			if (!linksDeferred) data.product_links = productLinks(p, resolvedLinks);
			if (Array.isArray(data.content) && data.content.length > 0) {
				if (media) {
					const r = await relinkImages(data.content, media);
					data.content = r.blocks;
					relinkedImages += r.relinked;
					failedImages += r.failed;
					contentFailed = r.failed > 0;
				} else if (hasImageBlock(data.content)) {
					// Without media the images cannot be uploaded: keep the description EmDash has, with its uploaded images.
					if (!existing) throw new Error("--skip-media cannot create a product with description images. Remove --skip-media or omit those images.");
					delete data.content;
					descriptionsKept += 1;
				}
			}
			// A failed download is not a removal: keep what the entry already has and retry on the next run.
			const held = existing && media
				? holdBackFailedMedia(data, { featured_image: media.hasFailed(first), gallery: rest.some((img) => media.hasFailed(img)), content: contentFailed })
				: [];
			let translationOf: string | undefined;
			if (locale && p.wcml_translations) {
				for (const [lang, wooId] of Object.entries(p.wcml_translations)) {
					if (wooId === p.id || lang.toLowerCase() === locale.toLowerCase()) continue;
					const sibling = await writer.findAnyLocale(PRODUCTS, wooId);
					if (sibling) {
						translationOf = sibling.id;
						linkedTranslations += 1;
						break;
					}
				}
			}
			const entry = await writer.upsert({
				collection: PRODUCTS,
				wooId: p.id,
				slug: entrySlug(p.slug, p.id),
				data,
				publish,
				createdAt: gmtDate(p.date_created_gmt),
				taxonomies: await termAssignments(p, terms),
				translationOf,
			});
			pending.push({ product: p, entryId: entry.id, publish, linksDeferred });
			if (failedImages > 0) {
				mediaIncomplete += 1;
				const msg = `product ${p.id} ${p.name}: ${failedImages} images could not be transferred${held.length > 0 ? `, kept as they were in EmDash: ${held.join(", ")}` : ""}. Re-run the import to retry.`;
				errors.push(msg);
				log.error(msg);
			}
			log.info(`${p.type.padEnd(8)} ${p.id} ${p.name}${cli.flags.skipMedia ? "" : ` (${p.images.length} images)`}`);
		} catch (e) {
			if (e instanceof PendingDraftError) {
				conflicts += 1;
				// Its variations are separate entries and still follow WooCommerce.
				pending.push({ product: p, entryId: e.entryId, publish, linksDeferred: false });
			} else {
				// Its variations are not read in this run, so they cannot be told from removed ones.
				variationsComplete = false;
			}
			const msg = `product ${p.id} ${p.name}: ${e instanceof Error ? e.message : String(e)}`;
			errors.push(msg);
			log.error(msg);
		}
	}

	let variationsDone = 0;
	if (!cli.flags.skipVariations) {
		log.step("Variations");
		for (const { product, entryId, publish } of pending) {
			if (product.variations.length === 0) continue;
			let listed: WooVariation[];
			try {
				listed = [];
				const listing: ListingCheck = { complete: false };
				for await (const v of woo.all<WooVariation>(`products/${product.id}/variations`, { status: "any" }, undefined, listing)) listed.push(v);
				// The parent names its children. A listing that does not match that list cannot prove a variation is gone.
				const declared = new Set(product.variations);
				const matches = listed.length === declared.size && listed.every((v) => declared.has(v.id));
				if (!listing.complete || !matches) {
					variationsComplete = false;
					variationsIncompleteReason ||= `variations of product ${product.id}: ${listing.reason ?? "the listing does not match the product's own list of variations"}`;
				}
			} catch (e) {
				variationsComplete = false;
				variationsIncompleteReason ||= `the variations of product ${product.id} could not be listed`;
				const msg = `variations of ${product.id} ${product.name}: ${e instanceof Error ? e.message : String(e)}`;
				errors.push(msg);
				log.error(msg);
				continue;
			}
			for (const v of listed) {
				seenVariations.add(v.id);
				try {
					const existing = await writer.find(VARIATIONS, v.id);
					if (existing && !cli.flags.allowOtherStore && entryStore(existing, store, v.permalink) === "other") throw otherStore(`WooCommerce variation ID ${v.id}`, existing);
					const featured = media ? await media.image(v.image ?? undefined) : existing?.data.featured_image as MediaValue | undefined;
					const data = variationData(v, product.name, units, terms.attributeTaxonomy, featured, convertOptions);
					data.woo_store = store;
					let failedImages = media?.hasFailed(v.image) ? 1 : 0;
					let contentFailed = false;
					if (Array.isArray(data.content) && data.content.length > 0 && media) {
						const r = await relinkImages(data.content, media);
						data.content = r.blocks;
						relinkedImages += r.relinked;
						failedImages += r.failed;
						contentFailed = r.failed > 0;
					} else if (!media && hasImageBlock(data.content)) {
						// Same rule as for products: never write WooCommerce image addresses over uploaded ones.
						if (!existing) throw new Error("--skip-media cannot create a variation with description images. Remove --skip-media or omit those images.");
						delete data.content;
						descriptionsKept += 1;
					}
					const held = existing && media ? holdBackFailedMedia(data, { featured_image: media.hasFailed(v.image), content: contentFailed }) : [];
					await writer.upsert({
						collection: VARIATIONS,
						wooId: v.id,
						slug: `${entrySlug(product.slug, product.id)}-${v.id}`,
						data,
						references: { product: [entryId] },
						publish: publish && v.status === "publish",
						createdAt: gmtDate(v.date_created_gmt),
						taxonomies: await variationTerms(v, terms),
					});
					variationsDone += 1;
					if (failedImages > 0) {
						mediaIncomplete += 1;
						const msg = `variation ${v.id} of ${product.name}: ${failedImages} images could not be transferred${held.length > 0 ? `, kept as they were in EmDash: ${held.join(", ")}` : ""}. Re-run the import to retry.`;
						errors.push(msg);
						log.error(msg);
					}
				} catch (e) {
					if (e instanceof PendingDraftError) conflicts += 1;
					const msg = `variation ${v.id} of ${product.name}: ${e instanceof Error ? e.message : String(e)}`;
					errors.push(msg);
					log.error(msg);
				}
			}
			log.info(`${product.variations.length} variations of ${product.name}`);
		}
	}

	log.step("Cross references");
	let linked = 0;
	let incompleteLinks = 0;
	const deferred = pending.filter((item) => item.linksDeferred);
	const resolved = await writer.resolveReferences([...new Set(deferred.flatMap(({ product }) => linkIds(product)))]);
	for (const { product, entryId, publish } of deferred) {
		const data = { product_links: productLinks(product, resolved) };
		try {
			await writer.patch(PRODUCTS, entryId, data, publish);
			linked += 1;
			const missing = missingLinks(product, resolved);
			if (missing) {
				incompleteLinks += 1;
				log.warn(`product ${product.id} ${product.name}: linked products not in EmDash, left out: ${missing}`);
			}
		} catch (e) {
			const msg = `references of ${product.name}: ${e instanceof Error ? e.message : String(e)}`;
			errors.push(msg);
			log.error(msg);
		}
	}

	// Entries whose product or variation is gone from WooCommerce. Only a run that
	// read the whole catalog can tell: a filtered or failed listing proves nothing.
	let removedPublished = 0;
	let unpublished = 0;
	const fullCatalog = cli.flags.limit === undefined && !cli.flags.since && (!cli.flags.lang || Boolean(locale));
	if (fullCatalog && !productListing.complete) {
		// Acting on what is missing from a listing needs proof that the listing was whole.
		const msg = `Removed products and variations were not checked: the product listing could not be verified as complete (${productListing.reason ?? "unknown reason"}).`;
		if (cli.flags.unpublishRemoved) {
			errors.push(msg);
			log.error(msg);
		} else {
			log.warn(msg);
		}
	} else if (fullCatalog) {
		log.step("Removed in WooCommerce");
		const scopes: Array<[string, Set<number>]> = [[PRODUCTS, seenProducts]];
		if (variationsComplete) {
			scopes.push([VARIATIONS, seenVariations]);
		} else if (cli.flags.skipVariations) {
			log.info("variations not checked (--skip-variations)");
		} else {
			// A product that failed is already in the error list. An unusable variation listing is not, and with
			// --unpublish-removed the run must not look successful when part of what was asked for was skipped.
			const msg = `Removed variations were not checked: ${variationsIncompleteReason || "a product failed, so its variations were not read"}.`;
			if (cli.flags.unpublishRemoved && variationsIncompleteReason) {
				errors.push(msg);
				log.error(msg);
			} else {
				log.warn(msg);
			}
		}
		for (const [collection, seenIds] of scopes) {
			const entries: EntryItem[] = [];
			for await (const entry of emdash.allEntries(collection, locale)) entries.push(entry);
			for (const entry of removedFromStore(entries, seenIds, store, storeOrigins)) {
				if (entry.status !== "published") continue;
				removedPublished += 1;
				const label = `${collection} entry "${entry.slug}" (WooCommerce ID ${String(entry.data.woo_id)})`;
				if (!cli.flags.unpublishRemoved) {
					log.warn(`${label} is published but no longer in WooCommerce`);
				} else if (dryRun) {
					log.info(`would move ${label} to draft`);
				} else {
					try {
						const { rev } = await emdash.getEntry(collection, entry.id);
						await emdash.unpublishEntry(collection, entry.id, rev);
						unpublished += 1;
						log.info(`moved ${label} to draft, it is no longer in WooCommerce`);
					} catch (e) {
						const msg = `${label}: ${e instanceof Error ? e.message : String(e)}`;
						errors.push(msg);
						log.error(msg);
					}
				}
			}
		}
	} else if (cli.flags.unpublishRemoved) {
		log.warn("--unpublish-removed needs a run over the whole catalog. Nothing was checked because of --limit, --since, or --lang without --locale.");
	}

	log.step("Summary");
	log.ok(
		`${dryRun ? "Would write" : "Wrote"} ${pending.length} products (${writer.created} created, ${writer.updated} updated in total), ${variationsDone} variations, ${terms.created} new terms, ${linked} products with cross references written in a second pass${locale ? `, ${linkedTranslations} linked as translations` : ""}.`,
	);
	if (incompleteLinks > 0) log.warn(`${incompleteLinks} products link to products that are not in EmDash (not imported in this run, filtered out, or deleted in WooCommerce). Those links were left out, see the warnings above.`);
	if (removedPublished > 0) {
		if (cli.flags.unpublishRemoved) log.ok(`${dryRun ? "Would move" : "Moved"} ${dryRun ? removedPublished : unpublished} entries that are no longer in WooCommerce to draft.`);
		else log.warn(`${removedPublished} published entries are no longer in WooCommerce, see the warnings above. Re-run with --unpublish-removed to move them to draft.`);
	}
	if (!dryRun) log.ok(`Existing entries: ${writer.republished} republished, ${writer.unchanged} unchanged, ${conflicts} left untouched because of unpublished edits.`);
	if (descriptionsKept > 0) log.warn(`${descriptionsKept} descriptions with images were left as they are in EmDash because of --skip-media. Run without it to bring their text up to date.`);
	if (media && !dryRun) log.ok(`Images: ${media.uploaded} uploaded, ${media.reused} already present, ${media.failed} failed, ${relinkedImages} inside descriptions repointed.${mediaIncomplete > 0 ? ` ${mediaIncomplete} entries are missing images until a re-run succeeds.` : ""}`);
	if (emdash.retries > 0) log.warn(`${emdash.retries} requests had to be retried (EmDash answered 429/5xx). On Cloudflare's free Workers plan that is the 10 ms CPU limit; the paid plan allows 30 s.`);
	if (errors.length > 0) {
		log.error(`${errors.length} errors:`);
		for (const e of errors) log.error(`  ${e}`);
	}
	return errors.length === 0;
}
