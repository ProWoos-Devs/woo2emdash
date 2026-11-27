/** The subset of wc/v3 product fields the importer reads. Source: WooCommerce REST API docs, Product properties. */
export interface WooImage {
	id: number;
	src: string;
	name: string;
	alt: string;
}

export interface WooTermRef {
	id: number;
	name: string;
	slug: string;
}

export interface WooAttribute {
	id: number;
	name: string;
	slug?: string;
	position: number;
	visible: boolean;
	variation: boolean;
	options: string[];
}

export interface WooProduct {
	id: number;
	name: string;
	slug: string;
	permalink: string;
	date_created_gmt: string;
	date_modified_gmt: string;
	type: "simple" | "grouped" | "external" | "variable" | string;
	status: "draft" | "pending" | "private" | "publish" | string;
	post_password?: string;
	post_status?: string;
	featured: boolean;
	catalog_visibility: "visible" | "catalog" | "search" | "hidden";
	description: string;
	short_description: string;
	sku: string;
	global_unique_id?: string;
	price: string;
	regular_price: string;
	sale_price: string;
	date_on_sale_from_gmt: string | null;
	date_on_sale_to_gmt: string | null;
	virtual: boolean;
	downloadable: boolean;
	downloads: unknown[];
	download_limit: number;
	download_expiry: number;
	external_url: string;
	button_text: string;
	tax_status: "taxable" | "shipping" | "none";
	tax_class: string;
	manage_stock: boolean;
	stock_quantity: number | null;
	stock_status: "instock" | "outofstock" | "onbackorder";
	backorders: "no" | "notify" | "yes";
	low_stock_amount: number | null;
	sold_individually: boolean;
	weight: string;
	dimensions: { length: string; width: string; height: string };
	shipping_class: string;
	reviews_allowed: boolean;
	average_rating: string;
	rating_count: number;
	upsell_ids: number[];
	cross_sell_ids: number[];
	parent_id: number;
	purchase_note: string;
	categories: WooTermRef[];
	tags: WooTermRef[];
	brands?: WooTermRef[];
	images: WooImage[];
	attributes: WooAttribute[];
	default_attributes: Array<{ id: number; name: string; option: string }>;
	variations: number[];
	grouped_products: number[];
	menu_order: number;
	meta_data: Array<{ id: number; key: string; value: unknown }>;
	/** Added by WC Multilang 1.3.0+ (language code, empty when none). */
	wcml_language?: string;
	/** Added by WC Multilang 1.3.0+: { lang: product id } including this product. */
	wcml_translations?: Record<string, number>;
}

export interface WooCategory {
	id: number;
	name: string;
	slug: string;
	parent: number;
	description: string;
	count: number;
}

export interface WooGlobalAttribute {
	id: number;
	name: string;
	slug: string; // e.g. pa_color
	type: string;
	order_by: string;
	has_archives: boolean;
}

export interface WooSetting {
	id: string;
	value: unknown;
}

export interface WooVariation {
	id: number;
	name?: string;
	permalink: string;
	date_created_gmt: string;
	date_modified_gmt: string;
	description: string;
	sku: string;
	global_unique_id?: string;
	price: string;
	regular_price: string;
	sale_price: string;
	date_on_sale_from_gmt: string | null;
	date_on_sale_to_gmt: string | null;
	status: string;
	virtual: boolean;
	downloadable: boolean;
	downloads: unknown[];
	download_limit: number;
	download_expiry: number;
	tax_status: "taxable" | "shipping" | "none";
	tax_class: string;
	manage_stock: boolean | "parent";
	stock_quantity: number | null;
	stock_status: "instock" | "outofstock" | "onbackorder";
	backorders: "no" | "notify" | "yes";
	low_stock_amount: number | null;
	weight: string;
	dimensions: { length: string; width: string; height: string };
	shipping_class: string;
	image: WooImage | null;
	attributes: Array<{ id: number; name: string; slug?: string; option: string }>;
	menu_order: number;
	parent_id: number;
}

export interface WooTerm {
	id: number;
	name: string;
	slug: string;
	parent?: number;
	description?: string;
	count?: number;
}
