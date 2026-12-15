/**
 * Target EmDash schema for a WooCommerce catalog. This is the contract other
 * tools (storefront themes, commerce plugins, exporters) can rely on; the
 * human-readable version lives in docs/target-schema.md and must stay in sync.
 *
 * Slug rules come from EmDash: /^[a-z][a-z0-9_]*$/, max 63 chars, and a reserved
 * list (id, slug, status, created_at, terms, bylines, ...). Nothing here uses them.
 */

export type FieldType =
	| "string"
	| "text"
	| "url"
	| "number"
	| "integer"
	| "boolean"
	| "datetime"
	| "select"
	| "portableText"
	| "image"
	| "reference"
	| "json"
	| "repeater";

export interface FieldDef {
	slug: string;
	label: string;
	type: FieldType;
	required?: boolean;
	unique?: boolean;
	indexed?: boolean;
	defaultValue?: unknown;
	validation?: Record<string, unknown>;
	/** Where the value comes from, for the docs and for reviewers. */
	source: string;
}

export interface CollectionDef {
	slug: string;
	label: string;
	labelSingular: string;
	description: string;
	icon: string;
	supports: string[];
	routable: boolean;
	hidden: boolean;
	hasSeo: boolean;
	fields: FieldDef[];
}

export interface TaxonomyDef {
	name: string;
	label: string;
	labelSingular: string;
	hierarchical: boolean;
	collections: string[];
	source: string;
}

export const PRODUCTS = "products";
export const VARIATIONS = "product_variations";

const STOCK_STATUS = ["instock", "outofstock", "onbackorder"];
const BACKORDERS = ["no", "notify", "yes"];
const TAX_STATUS = ["taxable", "shipping", "none"];

/** Fields shared by products and variations, in this order. */
function commerceFields(): FieldDef[] {
	return [
		{ slug: "sku", label: "SKU", type: "string", indexed: true, source: "sku" },
		{ slug: "gtin", label: "GTIN / UPC / EAN / ISBN", type: "string", source: "global_unique_id" },
		{ slug: "featured_image", label: "Featured image", type: "image", source: "images[0] (product) or image (variation), uploaded to EmDash media" },
		{ slug: "regular_price", label: "Regular price", type: "number", source: "regular_price, decimal in the store currency" },
		{ slug: "sale_price", label: "Sale price", type: "number", source: "sale_price, empty when not on sale" },
		{ slug: "price", label: "Current price", type: "number", indexed: true, source: "price, the effective price WooCommerce computed" },
		{ slug: "currency", label: "Currency", type: "string", source: "store setting woocommerce_currency (settings/general), ISO 4217" },
		{ slug: "sale_from", label: "Sale starts", type: "datetime", source: "date_on_sale_from_gmt" },
		{ slug: "sale_to", label: "Sale ends", type: "datetime", source: "date_on_sale_to_gmt" },
		{ slug: "stock_status", label: "Stock status", type: "select", validation: { options: STOCK_STATUS }, defaultValue: "instock", source: "stock_status" },
		{ slug: "manage_stock", label: "Manage stock", type: "boolean", defaultValue: false, source: "manage_stock" },
		{ slug: "stock_quantity", label: "Stock quantity", type: "integer", source: "stock_quantity" },
		{ slug: "backorders", label: "Backorders", type: "select", validation: { options: BACKORDERS }, defaultValue: "no", source: "backorders" },
		{ slug: "low_stock_amount", label: "Low stock threshold", type: "integer", source: "low_stock_amount" },
		{ slug: "weight", label: "Weight", type: "number", source: "weight" },
		{ slug: "length", label: "Length", type: "number", source: "dimensions.length" },
		{ slug: "width", label: "Width", type: "number", source: "dimensions.width" },
		{ slug: "height", label: "Height", type: "number", source: "dimensions.height" },
		{ slug: "weight_unit", label: "Weight unit", type: "string", source: "store setting woocommerce_weight_unit (settings/products)" },
		{ slug: "dimension_unit", label: "Dimension unit", type: "string", source: "store setting woocommerce_dimension_unit (settings/products)" },
		{ slug: "shipping_class", label: "Shipping class", type: "string", source: "shipping_class (slug)" },
		{ slug: "tax_status", label: "Tax status", type: "select", validation: { options: TAX_STATUS }, defaultValue: "taxable", source: "tax_status" },
		{ slug: "tax_class", label: "Tax class", type: "string", source: "tax_class" },
		{ slug: "virtual", label: "Virtual", type: "boolean", defaultValue: false, source: "virtual" },
		{ slug: "downloadable", label: "Downloadable", type: "boolean", defaultValue: false, source: "downloadable" },
		{ slug: "downloads", label: "Downloadable files", type: "json", source: "downloads, array of { id, name }; the file location is added only with --include-buyer-data" },
		{ slug: "download_limit", label: "Download limit", type: "integer", source: "download_limit, -1 means unlimited" },
		{ slug: "download_expiry", label: "Download expiry (days)", type: "integer", source: "download_expiry, -1 means never" },
	];
}

function bookkeepingFields(): FieldDef[] {
	return [
		{ slug: "woo_id", label: "WooCommerce ID", type: "integer", required: true, unique: true, indexed: true, source: "id, the key for idempotent re-runs" },
		{ slug: "woo_permalink", label: "WooCommerce URL", type: "url", source: "permalink, kept for redirects" },
		{ slug: "woo_store", label: "WooCommerce store", type: "string", indexed: true, source: "the configured store address with its installation path; WooCommerce IDs are only unique inside one store" },
		{ slug: "woo_modified", label: "Last modified in WooCommerce", type: "datetime", indexed: true, source: "date_modified_gmt, for incremental syncs" },
	];
}

export const productsCollection: CollectionDef = {
	slug: PRODUCTS,
	label: "Products",
	labelSingular: "Product",
	description: "Catalog imported from WooCommerce. One entry per product; variations live in Product variations.",
	icon: "package",
	supports: ["drafts", "revisions", "search", "seo"],
	routable: true,
	hidden: false,
	hasSeo: true,
	fields: [
		{ slug: "title", label: "Name", type: "string", required: true, source: "name" },
		{ slug: "content", label: "Description", type: "portableText", source: "description, HTML converted to Portable Text" },
		{ slug: "excerpt", label: "Short description", type: "text", source: "short_description, HTML converted to plain text" },
		{ slug: "product_type", label: "Product type", type: "select", required: true, validation: { options: ["simple", "variable", "grouped", "external"] }, defaultValue: "simple", source: "type" },
		...commerceFields(),
		{ slug: "gallery", label: "Gallery", type: "repeater", validation: { subFields: [{ slug: "image", type: "image", label: "Image" }] }, source: "images[1..], each uploaded to EmDash media" },
		{ slug: "external_url", label: "External URL", type: "url", source: "external_url (external products)" },
		{ slug: "button_text", label: "Button text", type: "string", source: "button_text (external products)" },
		{ slug: "featured", label: "Featured", type: "boolean", defaultValue: false, indexed: true, source: "featured" },
		{ slug: "catalog_visibility", label: "Catalog visibility", type: "select", validation: { options: ["visible", "catalog", "search", "hidden"] }, defaultValue: "visible", source: "catalog_visibility" },
		{ slug: "menu_order", label: "Sort order", type: "integer", defaultValue: 0, indexed: true, source: "menu_order" },
		{ slug: "sold_individually", label: "Sold individually", type: "boolean", defaultValue: false, source: "sold_individually" },
		{ slug: "purchase_note", label: "Purchase note", type: "text", source: "purchase_note, only with --include-buyer-data" },
		{ slug: "reviews_allowed", label: "Reviews allowed", type: "boolean", defaultValue: true, source: "reviews_allowed" },
		{ slug: "average_rating", label: "Average rating", type: "number", source: "average_rating" },
		{ slug: "rating_count", label: "Rating count", type: "integer", source: "rating_count" },
		{ slug: "attributes", label: "Attributes", type: "json", source: "attributes, array of { name, taxonomy, visible, variation, options[] }; taxonomy is the EmDash taxonomy name for global attributes, null for custom ones" },
		{ slug: "default_attributes", label: "Default variation attributes", type: "json", source: "default_attributes" },
		{ slug: "product_links", label: "Related products", type: "json", source: "upsells, cross_sells and grouped_products, each an ordered array of EmDash product IDs" },
		...bookkeepingFields(),
	],
};

export const variationsCollection: CollectionDef = {
	slug: VARIATIONS,
	label: "Product variations",
	labelSingular: "Product variation",
	description: "One entry per WooCommerce variation, linked to its parent product.",
	icon: "layers",
	supports: ["drafts", "revisions"],
	routable: false,
	hidden: false,
	hasSeo: false,
	fields: [
		{ slug: "title", label: "Name", type: "string", required: true, source: "name, WooCommerce builds it from the parent name and the attribute values" },
		{ slug: "product", label: "Parent product", type: "reference", required: true, validation: { targetCollection: PRODUCTS }, source: "parent_id, resolved to the EmDash product entry" },
		{ slug: "content", label: "Description", type: "portableText", source: "description" },
		{ slug: "stock_managed_by_parent", label: "Stock managed by parent", type: "boolean", defaultValue: false, source: "manage_stock equals parent" },
		...commerceFields(),
		{ slug: "attributes", label: "Attribute values", type: "json", source: "attributes, array of { name, taxonomy, option }" },
		{ slug: "menu_order", label: "Sort order", type: "integer", defaultValue: 0, indexed: true, source: "menu_order" },
		...bookkeepingFields(),
	],
};

export const catalogCollections: CollectionDef[] = [productsCollection, variationsCollection];

export const catalogTaxonomies: TaxonomyDef[] = [
	{ name: "product_category", label: "Product categories", labelSingular: "Product category", hierarchical: true, collections: [PRODUCTS], source: "product_cat" },
	{ name: "product_tag", label: "Product tags", labelSingular: "Product tag", hierarchical: false, collections: [PRODUCTS], source: "product_tag" },
	{ name: "product_brand", label: "Brands", labelSingular: "Brand", hierarchical: true, collections: [PRODUCTS], source: "product_brand (WooCommerce 9.6 and later)" },
];

/**
 * EmDash taxonomy name for a WooCommerce global attribute taxonomy.
 * WooCommerce allows hyphens (pa_plug-type); EmDash slugs do not.
 */
export function attributeTaxonomyName(wooTaxonomy: string): string {
	const name = wooTaxonomy
		.toLowerCase()
		.replace(/[^a-z0-9_]+/g, "_")
		.replace(/^_+/, "")
		.replace(/_+$/, "");
	return name.startsWith("pa_") ? name : `pa_${name}`;
}

export function attributeTaxonomy(attr: { name: string; slug: string }): TaxonomyDef {
	return {
		name: attributeTaxonomyName(attr.slug),
		label: attr.name,
		labelSingular: attr.name,
		hierarchical: false,
		collections: [PRODUCTS, VARIATIONS],
		source: `global attribute ${attr.slug}`,
	};
}

/**
 * WooCommerce attribute taxonomies that would share one EmDash taxonomy name,
 * such as pa_plug-type and pa_plug_type. Their terms would be mixed in one
 * taxonomy, so the caller stops before writing anything.
 */
export function attributeNameCollisions(wooTaxonomies: string[]): string[] {
	const byName = new Map<string, string[]>();
	for (const slug of wooTaxonomies) {
		const name = attributeTaxonomyName(slug);
		byName.set(name, [...(byName.get(name) ?? []), slug]);
	}
	return [...byName].filter(([, slugs]) => slugs.length > 1).map(([name, slugs]) => `WooCommerce attributes ${slugs.join(" and ")} would both become the EmDash taxonomy ${name}. Rename one of them in WooCommerce.`);
}
