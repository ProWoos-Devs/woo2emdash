import type { CollectionDef, TaxonomyDef } from "./catalog.ts";

/** A field as the EmDash schema API reports it. The flags are compared only when the site reports them. */
export interface RemoteField {
	slug: string;
	type: string;
	unique?: boolean;
	indexed?: boolean;
}

export interface RemoteTaxonomy {
	name: string;
	collections?: string[];
}

/**
 * What stops an import into this collection: fields the importer writes that
 * are missing (a site set up by an older version), fields of another type, and
 * a lookup field without the index or uniqueness the idempotent re-run depends
 * on. `schema apply` adds missing fields; it never changes existing ones.
 */
export function collectionProblems(def: CollectionDef, remote: RemoteField[]): string[] {
	const bySlug = new Map(remote.map((f) => [f.slug, f]));
	const problems: string[] = [];
	for (const f of def.fields) {
		const have = bySlug.get(f.slug);
		const name = `${def.slug}.${f.slug}`;
		if (!have) {
			problems.push(`${name} is missing`);
			continue;
		}
		if (have.type !== f.type) problems.push(`${name} is of type ${have.type}, the importer writes ${f.type}`);
		if (f.indexed && have.indexed === false) problems.push(`${name} is not indexed`);
		if (f.unique && have.unique === false) problems.push(`${name} is not unique`);
	}
	return problems;
}

/** Taxonomies the import will write to that are missing or not attached to the collections they are used on. */
export function taxonomyProblems(defs: TaxonomyDef[], remote: RemoteTaxonomy[]): string[] {
	const byName = new Map(remote.map((t) => [t.name, t]));
	const problems: string[] = [];
	for (const def of defs) {
		const have = byName.get(def.name);
		if (!have) {
			problems.push(`taxonomy ${def.name} is missing`);
			continue;
		}
		if (!have.collections) continue;
		for (const c of def.collections) {
			if (!have.collections.includes(c)) problems.push(`taxonomy ${def.name} is not attached to ${c}`);
		}
	}
	return problems;
}
