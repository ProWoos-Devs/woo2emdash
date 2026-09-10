import { writeFile } from "node:fs/promises";
import type { Cli } from "../config.ts";
import { EmDashClient, type EntryItem } from "../emdash/client.ts";
import { log } from "../log.ts";
import { PRODUCTS } from "../schema/catalog.ts";

interface Redirect {
	source: string;
	destination: string;
	type: number;
	groupName: string;
}

/**
 * Builds a redirect map from the WooCommerce product URLs (kept in
 * `woo_permalink`) to the EmDash product URLs. Output uses the EmDash seed
 * file `redirects` format, so it can be pasted into a seed or converted to
 * Cloudflare or Astro redirects.
 */
export async function redirects(cli: Cli): Promise<void> {
	const emdashCfg = cli.emdash();
	const client = new EmDashClient(emdashCfg);
	const locale = cli.flags.locale;

	let pattern = cli.flags.pattern;
	if (!pattern) {
		const col = await client.collectionInfo(PRODUCTS);
		pattern = col.urlPattern ?? `/${PRODUCTS}/{slug}`;
		if (!col.urlPattern) log.warn(`The ${PRODUCTS} collection has no URL pattern yet, assuming ${pattern}. Pass --pattern to override.`);
	}
	if (!pattern.includes("{slug}")) throw new Error("--pattern must contain {slug}");

	const out: Redirect[] = [];
	let skipped = 0;
	let drafts = 0;
	for await (const item of client.allEntries(PRODUCTS, locale)) {
		// Drafts never had a public URL in WooCommerce (their permalink is a ?p= preview link).
		if (item.status !== "published") {
			drafts += 1;
			continue;
		}
		const permalink = item.data.woo_permalink;
		if (typeof permalink !== "string") {
			skipped += 1;
			continue;
		}
		let source: string;
		try {
			const u = new URL(permalink);
			source = u.pathname + (u.search || "");
		} catch {
			skipped += 1;
			continue;
		}
		const destination = pattern.replace("{slug}", item.slug);
		if (source === destination) continue;
		out.push({ source, destination, type: 301, groupName: "woocommerce" });
	}
	out.sort((a, b) => a.source.localeCompare(b.source));

	const json = JSON.stringify({ redirects: out }, null, 2) + "\n";
	const notes = [drafts ? `${drafts} drafts left out` : "", skipped ? `${skipped} entries without a WooCommerce URL skipped` : ""].filter(Boolean).join(", ");
	if (cli.flags.out) {
		await writeFile(cli.flags.out, json, "utf8");
		log.ok(`Wrote ${out.length} redirects to ${cli.flags.out}${notes ? ` (${notes})` : ""}.`);
	} else {
		process.stdout.write(json);
		log.ok(`${out.length} redirects${notes ? ` (${notes})` : ""}.`);
	}
}

export type { EntryItem };
