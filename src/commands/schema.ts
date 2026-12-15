import type { Cli } from "../config.ts";
import { EmDashClient } from "../emdash/client.ts";
import { log } from "../log.ts";
import { collectionProblems, taxonomyProblems } from "../schema/check.ts";
import {
	attributeNameCollisions,
	attributeTaxonomy,
	catalogCollections,
	catalogTaxonomies,
	type CollectionDef,
	type FieldDef,
	type TaxonomyDef,
} from "../schema/catalog.ts";
import { WooClient } from "../woo/client.ts";
import type { WooGlobalAttribute } from "../woo/types.ts";

export function schemaShow(cli: Cli): void {
	if (cli.flags.json) {
		console.log(JSON.stringify({ collections: catalogCollections, taxonomies: catalogTaxonomies }, null, 2));
		return;
	}
	for (const c of catalogCollections) {
		console.log(`Collection ${c.slug}  (${c.label}, routable ${c.routable}, seo ${c.hasSeo})`);
		for (const f of c.fields) {
			const flags = [f.required && "required", f.unique && "unique", f.indexed && "indexed"].filter(Boolean).join(" ");
			console.log(`  ${f.slug.padEnd(20)} ${f.type.padEnd(13)} ${flags.padEnd(24)} <- ${f.source}`);
		}
	}
	for (const t of catalogTaxonomies) {
		console.log(`Taxonomy ${t.name}  (${t.hierarchical ? "hierarchical" : "flat"}, on ${t.collections.join(", ")}) <- ${t.source}`);
	}
	console.log("Taxonomy pa_<attribute>  one flat taxonomy per WooCommerce global attribute, created by schema apply when a store is connected");
}

function fieldBody(f: FieldDef, sortOrder: number): Record<string, unknown> {
	const body: Record<string, unknown> = { slug: f.slug, label: f.label, type: f.type, sortOrder };
	if (f.required !== undefined) body.required = f.required;
	if (f.unique !== undefined) body.unique = f.unique;
	if (f.indexed !== undefined) body.indexed = f.indexed;
	if (f.defaultValue !== undefined) body.defaultValue = f.defaultValue;
	if (f.validation !== undefined) body.validation = f.validation;
	return body;
}

async function applyCollection(client: EmDashClient, def: CollectionDef, existing: Set<string>, dryRun: boolean, mismatches: string[]) {
	let created = 0;
	if (!existing.has(def.slug)) {
		log.info(`${dryRun ? "would create" : "creating"} collection ${def.slug}`);
		if (!dryRun) {
			await client.createCollection({
				slug: def.slug,
				label: def.label,
				labelSingular: def.labelSingular,
				description: def.description,
				icon: def.icon,
				supports: def.supports,
				routable: def.routable,
				hidden: def.hidden,
				hasSeo: def.hasSeo,
				source: "import:woocommerce",
			});
		}
	}
	const have = new Set<string>();
	if (!dryRun || existing.has(def.slug)) {
		// A failed read must stop here: treating it as "no fields yet" would try to create all of them again.
		const current = await client.fields(def.slug);
		for (const f of current) have.add(f.slug);
		for (const problem of collectionProblems(def, current)) {
			if (!problem.endsWith("is missing")) mismatches.push(problem);
		}
	}
	let i = 0;
	for (const f of def.fields) {
		i += 10;
		if (have.has(f.slug)) continue;
		log.info(`  ${dryRun ? "would add" : "adding"} field ${def.slug}.${f.slug} (${f.type})`);
		if (!dryRun) await client.createField(def.slug, fieldBody(f, i));
		created += 1;
	}
	return created;
}

async function applyTaxonomy(client: EmDashClient, def: TaxonomyDef, existing: Set<string>, dryRun: boolean) {
	if (existing.has(def.name)) return 0;
	log.info(`${dryRun ? "would create" : "creating"} taxonomy ${def.name} (${def.hierarchical ? "hierarchical" : "flat"})`);
	if (!dryRun) {
		await client.createTaxonomy({
			name: def.name,
			label: def.label,
			labelSingular: def.labelSingular,
			hierarchical: def.hierarchical,
			collections: def.collections,
		});
	}
	return 1;
}

export async function schemaApply(cli: Cli): Promise<void> {
	const dryRun = cli.flags.dryRun;
	const emdashCfg = cli.emdash();
	const client = new EmDashClient(emdashCfg);
	log.step(`${dryRun ? "Checking" : "Applying"} catalog schema on ${emdashCfg.url}`);

	const existingCollections = new Set((await client.collections()).map((c) => c.slug));
	const remoteTaxonomies = await client.taxonomies();
	const existingTaxonomies = new Set(remoteTaxonomies.map((t) => t.name));

	let fields = 0;
	const mismatches: string[] = [];
	for (const def of catalogCollections) fields += await applyCollection(client, def, existingCollections, dryRun, mismatches);

	const taxonomies: TaxonomyDef[] = [...catalogTaxonomies];
	let wooConnected = false;
	try {
		const woo = new WooClient(cli.woo());
		const attributes: WooGlobalAttribute[] = [];
		for await (const a of woo.all<WooGlobalAttribute>("products/attributes")) attributes.push(a);
		const collisions = attributeNameCollisions(attributes.map((a) => a.slug));
		if (collisions.length > 0) throw new Error(collisions.join(" "));
		for (const a of attributes) taxonomies.push(attributeTaxonomy(a));
		wooConnected = true;
	} catch (e) {
		if (e instanceof Error && /connection missing/.test(e.message)) {
			log.warn("No WooCommerce connection given, attribute taxonomies (pa_*) are skipped. Re-run with the store connected before importing.");
		} else {
			throw e;
		}
	}
	let created = 0;
	for (const t of taxonomies) created += await applyTaxonomy(client, t, existingTaxonomies, dryRun);
	mismatches.push(...taxonomyProblems(taxonomies.filter((t) => existingTaxonomies.has(t.name)), remoteTaxonomies));

	log.ok(
		`${dryRun ? "Would add" : "Added"} ${fields} fields and ${created} taxonomies${wooConnected ? "" : " (static set only)"}. Collections present: ${catalogCollections.map((c) => c.slug).join(", ")}.`,
	);
	if (mismatches.length > 0) {
		for (const m of mismatches) log.error(m);
		throw new Error(`${mismatches.length} parts of the existing schema differ from what the importer writes. schema apply only adds what is missing, so change or delete them in the EmDash admin and run it again.`);
	}
}

/**
 * Everything the import needs from the target, checked before anything is
 * uploaded: both collections with every field the importer writes, and the
 * taxonomies for this store. Returns what is wrong, empty when ready.
 */
export async function targetProblems(client: EmDashClient, woo: WooClient): Promise<string[]> {
	const problems: string[] = [];
	const collections = new Set((await client.collections()).map((c) => c.slug));
	for (const def of catalogCollections) {
		if (!collections.has(def.slug)) problems.push(`collection ${def.slug} is missing`);
		else problems.push(...collectionProblems(def, await client.fields(def.slug)));
	}
	const taxonomies: TaxonomyDef[] = [...catalogTaxonomies];
	const attributes: WooGlobalAttribute[] = [];
	for await (const a of woo.all<WooGlobalAttribute>("products/attributes")) attributes.push(a);
	problems.push(...attributeNameCollisions(attributes.map((a) => a.slug)));
	for (const a of attributes) taxonomies.push(attributeTaxonomy(a));
	problems.push(...taxonomyProblems(taxonomies, await client.taxonomies()));
	return problems;
}
