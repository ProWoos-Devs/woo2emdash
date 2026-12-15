import { gutenbergToPortableText, htmlToPortableText } from "@emdash-cms/gutenberg-to-portable-text";
import type { WooProduct, WooVariation } from "../woo/types.ts";
import type { MediaValue } from "./media.ts";

/** WooCommerce descriptions are either Gutenberg block markup or classic HTML. */
export function toPortableText(html: string): unknown[] {
	const trimmed = html.trim();
	if (trimmed === "") return [];
	return trimmed.includes("<!-- wp:") ? gutenbergToPortableText(trimmed) : htmlToPortableText(trimmed);
}

export function stripHtml(html: string): string {
	return html
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
		.replace(/<[^>]+>/g, "")
		.replace(/&nbsp;/g, " ")
		.replace(/&amp;/g, "&")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#0?39;/g, "'")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

export function num(v: string | number | null | undefined): number | undefined {
	if (v === null || v === undefined || v === "") return undefined;
	const n = typeof v === "number" ? v : Number.parseFloat(v);
	return Number.isFinite(n) ? n : undefined;
}

export function int(v: number | string | null | undefined): number | undefined {
	const n = num(v);
	return n === undefined ? undefined : Math.trunc(n);
}

/** wc/v3 GMT dates come without a zone suffix, e.g. 2026-03-22T10:11:12. */
export function gmtDate(v: string | null | undefined): string | undefined {
	if (!v) return undefined;
	const iso = /Z$|[+-]\d\d:\d\d$/.test(v) ? v : `${v}Z`;
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function str(v: string | null | undefined): string | undefined {
	return v === null || v === undefined || v === "" ? undefined : v;
}

/**
 * Language of a product. WC Multilang 1.3.0+ reports it in `wcml_language`;
 * older stores and other plugins fall back to the permalink's first path segment.
 */
export function productLanguage(p: { permalink: string; wcml_language?: string | undefined }): string {
	if (typeof p.wcml_language === "string" && p.wcml_language !== "") return p.wcml_language.toLowerCase();
	return languagePrefix(p.permalink);
}

export function languagePrefix(permalink: string): string {
	try {
		const first = new URL(permalink).pathname.split("/").filter(Boolean)[0] ?? "";
		return /^[a-z]{2}(-[a-z]{2})?$/i.test(first) ? first.toLowerCase() : "(none)";
	} catch {
		return "(none)";
	}
}

export interface StoreUnits {
	currency: string | undefined;
	weightUnit: string | undefined;
	dimensionUnit: string | undefined;
}

/** Attribute descriptor stored in the `attributes` JSON field. */
export interface AttributeJson {
	name: string;
	taxonomy: string | null;
	woo_taxonomy: string | null;
	visible: boolean;
	variation: boolean;
	options: string[];
}

type Data = Record<string, unknown>;

// Missing API fields are omitted from a partial update. An explicitly empty
// WooCommerce value clears the corresponding field in EmDash.
function mapped<T, R>(value: T | undefined, convert: (value: T) => R | undefined): R | null | undefined {
	return value === undefined ? undefined : convert(value) ?? null;
}

/** Options that change what is copied. */
export interface ConvertOptions {
	/**
	 * Copy what WooCommerce only shows to buyers: the location of downloadable
	 * files and the purchase note. Off by default, because published EmDash
	 * content is readable by anyone the storefront serves it to.
	 */
	buyerData?: boolean;
}

/** Downloadable files without their location: the id and display name only. */
function publicDownloads(downloads: unknown[] | undefined): unknown[] | undefined {
	return downloads?.map((d) => {
		const file = (d && typeof d === "object" ? d : {}) as { id?: unknown; name?: unknown };
		return { id: file.id ?? null, name: file.name ?? null };
	});
}

function commerceData(p: WooProduct | WooVariation, units: StoreUnits, options: ConvertOptions): Data {
	return {
		sku: mapped(p.sku, str),
		gtin: mapped(p.global_unique_id, str),
		regular_price: mapped(p.regular_price, num),
		sale_price: mapped(p.sale_price, num),
		price: mapped(p.price, num),
		currency: units.currency,
		sale_from: mapped(p.date_on_sale_from_gmt, gmtDate),
		sale_to: mapped(p.date_on_sale_to_gmt, gmtDate),
		stock_status: p.stock_status,
		manage_stock: p.manage_stock === "parent" ? false : p.manage_stock,
		stock_quantity: mapped(p.stock_quantity, int),
		backorders: p.backorders,
		low_stock_amount: mapped(p.low_stock_amount, int),
		weight: mapped(p.weight, num),
		length: mapped(p.dimensions?.length, num),
		width: mapped(p.dimensions?.width, num),
		height: mapped(p.dimensions?.height, num),
		weight_unit: units.weightUnit,
		dimension_unit: units.dimensionUnit,
		shipping_class: mapped(p.shipping_class, str),
		tax_status: p.tax_status,
		tax_class: mapped(p.tax_class, str),
		virtual: p.virtual,
		downloadable: p.downloadable,
		downloads: options.buyerData ? p.downloads : publicDownloads(p.downloads),
		download_limit: mapped(p.download_limit, int),
		download_expiry: mapped(p.download_expiry, int),
	};
}

export function productData(
	p: WooProduct,
	units: StoreUnits,
	attributeTaxonomy: (wooSlug: string) => string | null,
	featured: MediaValue | undefined,
	gallery: MediaValue[],
	options: ConvertOptions = {},
): Data {
	const attributes: AttributeJson[] = p.attributes.map((a) => ({
		name: a.name,
		taxonomy: a.id > 0 && a.slug ? attributeTaxonomy(a.slug) : null,
		woo_taxonomy: a.id > 0 && a.slug ? a.slug : null,
		visible: a.visible,
		variation: a.variation,
		options: a.options,
	}));
	return {
		title: p.name,
		content: toPortableText(p.description),
		product_type: ["simple", "variable", "grouped", "external"].includes(p.type) ? p.type : "simple",
		...commerceData(p, units, options),
		featured: p.featured,
		catalog_visibility: p.catalog_visibility,
		menu_order: p.menu_order,
		sold_individually: p.sold_individually,
		reviews_allowed: p.reviews_allowed,
		woo_id: p.id,
		woo_permalink: p.permalink,
		woo_modified: mapped(p.date_modified_gmt, gmtDate),
		excerpt: mapped(p.short_description, (html) => str(stripHtml(html))),
		featured_image: featured ?? null,
		gallery: gallery.map((image) => ({ image })),
		external_url: mapped(p.external_url, str),
		button_text: mapped(p.button_text, str),
		// Written as null without the option, so a note stored by an earlier version is cleared.
		purchase_note: options.buyerData ? mapped(p.purchase_note, (html) => str(stripHtml(html))) : null,
		average_rating: mapped(p.average_rating, num),
		rating_count: mapped(p.rating_count, int),
		attributes,
		default_attributes: p.default_attributes,
	};
}

export function variationData(
	v: WooVariation,
	parentTitle: string,
	units: StoreUnits,
	attributeTaxonomy: (wooSlug: string) => string | null,
	featured: MediaValue | undefined,
	convert: ConvertOptions = {},
): Data {
	const options = v.attributes.map((a) => a.option).filter(Boolean);
	return {
		title: str(v.name) ?? (options.length ? `${parentTitle} - ${options.join(", ")}` : `${parentTitle} #${v.id}`),
		content: toPortableText(v.description),
		...commerceData(v, units, convert),
		stock_managed_by_parent: v.manage_stock === "parent",
		menu_order: v.menu_order,
		woo_id: v.id,
		woo_permalink: v.permalink,
		woo_modified: mapped(v.date_modified_gmt, gmtDate),
		featured_image: featured ?? null,
		attributes: v.attributes.map((a) => ({
			name: a.name,
			taxonomy: a.id > 0 && a.slug ? attributeTaxonomy(a.slug) : null,
			woo_taxonomy: a.id > 0 && a.slug ? a.slug : null,
			option: a.option,
		})),
	};
}

/** WooCommerce percent-encodes non-ASCII slugs; EmDash wants a plain one. */
export function entrySlug(wooSlug: string, fallbackId: number): string {
	let s = wooSlug;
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
		.replace(/^-+|-+$/g, "")
		.slice(0, 180);
	return s || `product-${fallbackId}`;
}
