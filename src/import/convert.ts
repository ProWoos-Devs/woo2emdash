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

function put(data: Data, key: string, value: unknown): void {
	if (value !== undefined) data[key] = value;
}

function commerceData(p: WooProduct | WooVariation, units: StoreUnits): Data {
	const d: Data = {};
	put(d, "sku", str(p.sku));
	put(d, "gtin", str(p.global_unique_id));
	put(d, "regular_price", num(p.regular_price));
	put(d, "sale_price", num(p.sale_price));
	put(d, "price", num(p.price));
	put(d, "currency", units.currency);
	put(d, "sale_from", gmtDate(p.date_on_sale_from_gmt));
	put(d, "sale_to", gmtDate(p.date_on_sale_to_gmt));
	put(d, "stock_status", p.stock_status);
	put(d, "manage_stock", p.manage_stock);
	put(d, "stock_quantity", int(p.stock_quantity));
	put(d, "backorders", p.backorders);
	put(d, "low_stock_amount", int(p.low_stock_amount));
	put(d, "weight", num(p.weight));
	put(d, "length", num(p.dimensions?.length));
	put(d, "width", num(p.dimensions?.width));
	put(d, "height", num(p.dimensions?.height));
	put(d, "weight_unit", units.weightUnit);
	put(d, "dimension_unit", units.dimensionUnit);
	put(d, "shipping_class", str(p.shipping_class));
	put(d, "tax_status", p.tax_status);
	put(d, "tax_class", str(p.tax_class));
	put(d, "virtual", p.virtual);
	put(d, "downloadable", p.downloadable);
	if (p.downloads.length > 0) d.downloads = p.downloads;
	put(d, "download_limit", int(p.download_limit));
	put(d, "download_expiry", int(p.download_expiry));
	return d;
}

export function productData(
	p: WooProduct,
	units: StoreUnits,
	attributeTaxonomy: (wooSlug: string) => string | null,
	featured: MediaValue | undefined,
	gallery: MediaValue[],
): Data {
	const d: Data = {
		title: p.name,
		content: toPortableText(p.description),
		product_type: ["simple", "variable", "grouped", "external"].includes(p.type) ? p.type : "simple",
		...commerceData(p, units),
		featured: p.featured,
		catalog_visibility: p.catalog_visibility,
		menu_order: p.menu_order,
		sold_individually: p.sold_individually,
		reviews_allowed: p.reviews_allowed,
		woo_id: p.id,
		woo_permalink: p.permalink,
	};
	put(d, "excerpt", str(stripHtml(p.short_description)));
	put(d, "featured_image", featured);
	if (gallery.length > 0) d.gallery = gallery.map((image) => ({ image }));
	put(d, "external_url", str(p.external_url));
	put(d, "button_text", str(p.button_text));
	put(d, "purchase_note", str(stripHtml(p.purchase_note ?? "")));
	put(d, "average_rating", num(p.average_rating));
	put(d, "rating_count", int(p.rating_count));
	if (p.attributes.length > 0) {
		const attrs: AttributeJson[] = p.attributes.map((a) => ({
			name: a.name,
			taxonomy: a.id > 0 && a.slug ? attributeTaxonomy(a.slug) : null,
			woo_taxonomy: a.id > 0 && a.slug ? a.slug : null,
			visible: a.visible,
			variation: a.variation,
			options: a.options,
		}));
		d.attributes = attrs;
	}
	if (p.default_attributes.length > 0) d.default_attributes = p.default_attributes;
	put(d, "woo_modified", gmtDate(p.date_modified_gmt));
	return d;
}

export function variationData(
	v: WooVariation,
	parentTitle: string,
	parentEntryId: string,
	units: StoreUnits,
	attributeTaxonomy: (wooSlug: string) => string | null,
	featured: MediaValue | undefined,
): Data {
	const options = v.attributes.map((a) => a.option).filter(Boolean);
	const d: Data = {
		title: str(v.name) ?? (options.length ? `${parentTitle} - ${options.join(", ")}` : `${parentTitle} #${v.id}`),
		product: parentEntryId,
		content: toPortableText(v.description),
		...commerceData(v, units),
		menu_order: v.menu_order,
		woo_id: v.id,
		woo_permalink: v.permalink,
	};
	put(d, "featured_image", featured);
	if (v.attributes.length > 0) {
		d.attributes = v.attributes.map((a) => ({
			name: a.name,
			taxonomy: a.id > 0 && a.slug ? attributeTaxonomy(a.slug) : null,
			woo_taxonomy: a.id > 0 && a.slug ? a.slug : null,
			option: a.option,
		}));
	}
	put(d, "woo_modified", gmtDate(v.date_modified_gmt));
	return d;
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
