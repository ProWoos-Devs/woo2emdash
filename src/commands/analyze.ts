import type { Cli } from "../config.ts";
import { log } from "../log.ts";
import { WooClient } from "../woo/client.ts";
import type { WooCategory, WooGlobalAttribute, WooProduct, WooSetting } from "../woo/types.ts";
import { productLanguage } from "../import/convert.ts";

interface Report {
	store: { url: string; currency: string | null; weightUnit: string | null; dimensionUnit: string | null };
	products: {
		counted: number;
		total: number;
		byType: Record<string, number>;
		byStatus: Record<string, number>;
		byLanguagePrefix: Record<string, number>;
		withVariations: number;
		variationsTotal: number;
		withAttributes: number;
		withGallery: number;
		imagesTotal: number;
		onSale: number;
		withSku: number;
	};
	taxonomies: { categories: number; tags: number; brands: number | null; globalAttributes: Array<{ slug: string; name: string }> };
	warnings: string[];
}


const bump = (rec: Record<string, number>, key: string) => {
	rec[key] = (rec[key] ?? 0) + 1;
};

export async function analyze(cli: Cli): Promise<void> {
	const woo = new WooClient(cli.woo());
	const wooCfg = cli.woo();
	log.step(`Analyzing ${wooCfg.url}`);

	const settings = [
		...((await woo.optional<WooSetting[]>("settings/general")) ?? []),
		...((await woo.optional<WooSetting[]>("settings/products")) ?? []),
	];
	const setting = (id: string) => {
		const v = settings.find((s) => s.id === id)?.value;
		return typeof v === "string" ? v : null;
	};
	const store = {
		url: wooCfg.url,
		currency: setting("woocommerce_currency"),
		weightUnit: setting("woocommerce_weight_unit"),
		dimensionUnit: setting("woocommerce_dimension_unit"),
	};
	const warnings: string[] = [];
	if (!store.currency) warnings.push("Could not read woocommerce_currency from settings/general; the key may lack settings access.");

	const products: Report["products"] = {
		counted: 0,
		total: 0,
		byType: {},
		byStatus: {},
		byLanguagePrefix: {},
		withVariations: 0,
		variationsTotal: 0,
		withAttributes: 0,
		withGallery: 0,
		imagesTotal: 0,
		onSale: 0,
		withSku: 0,
	};
	products.total = (await woo.get<unknown[]>("products", { per_page: 1, status: "any" })).total;

	const params: Record<string, string> = { status: "any", _fields: "id,type,status,permalink,variations,attributes,images,sale_price,sku,wcml_language" };
	if (cli.flags.lang) params.lang = cli.flags.lang; // honored by WC Multilang 1.3.0+, ignored elsewhere
	let languageField = 0;
	// The limit counts products of the requested language, as in import: a store
	// that ignores the lang parameter returns the other languages first.
	for await (const p of woo.all<WooProduct>("products", params)) {
		if (typeof p.wcml_language === "string") languageField += 1;
		const prefix = productLanguage(p);
		if (cli.flags.lang && prefix !== cli.flags.lang.toLowerCase()) continue;
		if (cli.flags.limit !== undefined && products.counted >= cli.flags.limit) break;
		products.counted += 1;
		bump(products.byType, p.type);
		bump(products.byStatus, p.status);
		bump(products.byLanguagePrefix, prefix);
		if (p.variations.length > 0) {
			products.withVariations += 1;
			products.variationsTotal += p.variations.length;
		}
		if (p.attributes.length > 0) products.withAttributes += 1;
		if (p.images.length > 1) products.withGallery += 1;
		products.imagesTotal += p.images.length;
		if (p.sale_price !== "") products.onSale += 1;
		if (p.sku !== "") products.withSku += 1;
	}

	const categories = (await woo.get<WooCategory[]>("products/categories", { per_page: 1 })).total;
	const tags = (await woo.get<unknown[]>("products/tags", { per_page: 1 })).total;
	const brandsRes = await woo.optional<unknown[]>("products/brands", { per_page: 1 });
	const brands = brandsRes === null ? null : (await woo.get<unknown[]>("products/brands", { per_page: 1 })).total;
	if (brands === null) warnings.push("No products/brands endpoint on this store (WooCommerce before 9.6); the product_brand taxonomy will stay empty.");
	const globalAttributes: Array<{ slug: string; name: string }> = [];
	for await (const a of woo.all<WooGlobalAttribute>("products/attributes")) globalAttributes.push({ slug: a.slug, name: a.name });

	if (languageField === 0 && Object.keys(products.byLanguagePrefix).some((k) => k !== "(none)")) {
		warnings.push("Language is inferred from permalink prefixes. Stores running WC Multilang 1.3.0+ report it directly (wcml_language).");
	}
	const languages = Object.keys(products.byLanguagePrefix).filter((k) => k !== "(none)");
	if (languages.length > 1 && !cli.flags.lang) {
		warnings.push(
			`Products carry ${languages.length} language prefixes (${languages.join(", ")}). Each language is a separate WooCommerce product, so import one language at a time with --lang, or expect duplicates.`,
		);
	}
	for (const t of ["grouped", "simple", "variable", "external"]) {
		if (!products.byType[t]) warnings.push(`No ${t} products in this store, that type stays untested here.`);
	}

	const report: Report = { store, products, taxonomies: { categories, tags, brands, globalAttributes }, warnings };

	if (cli.flags.json) {
		console.log(JSON.stringify(report, null, 2));
		return;
	}
	const fmt = (rec: Record<string, number>) =>
		Object.entries(rec)
			.sort((a, b) => b[1] - a[1])
			.map(([k, v]) => `${k} ${v}`)
			.join(", ");
	console.log(`Store            ${store.url}`);
	console.log(`Currency         ${store.currency ?? "?"}   weight ${store.weightUnit ?? "?"}   dimensions ${store.dimensionUnit ?? "?"}`);
	console.log(`Products         ${products.counted} counted${cli.flags.lang ? ` in language ${cli.flags.lang}` : ""}${cli.flags.limit !== undefined ? ` (stopped at --limit ${cli.flags.limit})` : ""}, ${products.total} in the whole store`);
	console.log(`  by type        ${fmt(products.byType)}`);
	console.log(`  by status      ${fmt(products.byStatus)}`);
	console.log(`  by language    ${fmt(products.byLanguagePrefix)}`);
	console.log(`  variations     ${products.variationsTotal} across ${products.withVariations} products`);
	console.log(`  attributes     ${products.withAttributes} products carry attributes`);
	console.log(`  images         ${products.imagesTotal} total, ${products.withGallery} products with a gallery`);
	console.log(`  on sale        ${products.onSale}`);
	console.log(`  with SKU       ${products.withSku}`);
	console.log(`Categories       ${categories}`);
	console.log(`Tags             ${tags}`);
	console.log(`Brands           ${brands ?? "endpoint missing"}`);
	console.log(`Global attrs     ${globalAttributes.length}${globalAttributes.length ? "  (" + globalAttributes.map((a) => a.slug).join(", ") + ")" : ""}`);
	for (const w of warnings) log.warn(w);
}
