import type { EmDashConfig } from "../config.ts";

/**
 * Thin client for the documented EmDash REST API (/_emdash/api). Kept independent
 * of the `emdash` npm package on purpose, that package drags the whole CMS and its
 * Astro peer dependencies into any tool that imports it.
 *
 * Auth: Bearer API token when given. On localhost with no token, the dev bypass
 * endpoint issues a session cookie (the same trick the official CLI uses). It
 * returns 403 on production sites, so it cannot be abused there.
 */
export class EmDashClient {
	private readonly base: string;
	private readonly origin: string;
	private readonly token: string | undefined;
	private cookie: string | null = null;
	private bypassPromise: Promise<void> | null = null;

	constructor(cfg: EmDashConfig) {
		this.base = `${cfg.url}/_emdash/api`;
		this.origin = new URL(cfg.url).origin;
		this.token = cfg.token;
	}

	private async devBypass(): Promise<void> {
		const res = await fetch(`${this.base}/auth/dev-bypass`, { redirect: "manual" });
		const setCookie = res.headers.get("set-cookie");
		const match = setCookie?.match(/^([^=]+=[^;]+)/);
		if (match) this.cookie = match[1] ?? null;
		if (res.body) await res.text().catch(() => undefined);
		if (!this.cookie) {
			if (res.status === 409) {
				throw new Error(
					`EmDash dev bypass refused (HTTP 409): the site has not been set up yet. Finish the setup wizard at ${this.origin}/_emdash/admin/setup, or on a local test site open ${this.base}/setup/dev-bypass?content=0 once to skip it.`,
				);
			}
			throw new Error(
				`EmDash dev bypass gave no session (HTTP ${res.status}). Pass --emdash-token for a non-local site.`,
			);
		}
	}

	private async headers(method: string): Promise<Headers> {
		const h = new Headers({ Accept: "application/json" });
		if (this.token) {
			h.set("Authorization", `Bearer ${this.token}`);
		} else {
			if (!this.cookie) {
				this.bypassPromise ??= this.devBypass();
				await this.bypassPromise;
			}
			if (this.cookie) h.set("Cookie", this.cookie);
		}
		if (method !== "GET") {
			// CSRF header EmDash expects on mutations, plus Origin for Astro's own check.
			h.set("X-EmDash-Request", "1");
			h.set("Origin", this.origin);
		}
		return h;
	}

	/**
	 * Retries on 429, 502, 503, 504 and network failures with exponential
	 * backoff. Cloudflare's free Workers plan answers 503 (error 1102) when a
	 * request runs past its CPU budget; a retry often lands under it.
	 */
	async request<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown, attempts = 5): Promise<T> {
		let lastError: Error | undefined;
		for (let attempt = 1; attempt <= attempts; attempt += 1) {
			try {
				return await this.requestOnce<T>(method, path, body);
			} catch (e) {
				const err = e instanceof Error ? e : new Error(String(e));
				const retryable = /^EmDash (429|502|503|504) /.test(err.message) || /fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i.test(err.message);
				if (!retryable || attempt === attempts) throw err;
				lastError = err;
				this.retries += 1;
				await new Promise((r) => setTimeout(r, Math.min(8000, 500 * 2 ** (attempt - 1)) + Math.random() * 250));
			}
		}
		throw lastError ?? new Error("request failed");
	}

	/** Number of retried requests in this process, for the run summary. */
	retries = 0;

	private async requestOnce<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
		const h = await this.headers(method);
		let payload: BodyInit | null = null;
		if (body instanceof FormData) {
			payload = body;
		} else if (body !== undefined) {
			h.set("Content-Type", "application/json");
			payload = JSON.stringify(body);
		}
		const res = await fetch(`${this.base}${path}`, { method, headers: h, body: payload, redirect: "error" });
		const text = await res.text();
		let json: { success?: boolean; data?: T; error?: { code?: string; message?: string } } = {};
		try {
			json = text ? JSON.parse(text) : {};
		} catch {
			throw new Error(`EmDash ${res.status} on ${method} ${path}: non-JSON response`);
		}
		if (!res.ok || json.success === false) {
			const err = json.error ?? {};
			throw new Error(`EmDash ${res.status} on ${method} ${path}: ${err.code ?? "error"} ${err.message ?? text.slice(0, 200)}`);
		}
		return json.data as T;
	}

	// Schema
	async collections() {
		const d = await this.request<{ items: Array<{ slug: string; label: string }> }>("GET", "/schema/collections");
		return d.items;
	}
	async fields(collection: string) {
		type F = { slug: string; type: string; unique?: boolean; indexed?: boolean };
		const d = await this.request<{ items?: F[]; fields?: F[] }>(
			"GET",
			`/schema/collections/${encodeURIComponent(collection)}/fields`,
		);
		return d.items ?? d.fields ?? [];
	}
	createCollection(body: Record<string, unknown>) {
		return this.request<{ slug: string }>("POST", "/schema/collections", body);
	}
	createField(collection: string, body: Record<string, unknown>) {
		return this.request<{ slug: string }>("POST", `/schema/collections/${encodeURIComponent(collection)}/fields`, body);
	}

	async collectionInfo(slug: string) {
		const d = await this.request<{ item: { slug: string; urlPattern?: string | null; routable?: boolean } }>(
			"GET",
			`/schema/collections/${encodeURIComponent(slug)}`,
		);
		return d.item;
	}
	async *allEntries(collection: string, locale?: string): AsyncGenerator<EntryItem> {
		let cursor: string | undefined;
		do {
			const qs = new URLSearchParams({ limit: "100" });
			if (cursor) qs.set("cursor", cursor);
			if (locale) qs.set("locale", locale);
			const d = await this.request<{ items: EntryItem[]; nextCursor?: string | null }>("GET", `/content/${encodeURIComponent(collection)}?${qs}`);
			for (const it of d.items) yield it;
			cursor = d.nextCursor ?? undefined;
		} while (cursor);
	}

	// Taxonomies
	async taxonomies() {
		const d = await this.request<{
			taxonomies: Array<{ name: string; label: string; hierarchical: boolean; collections?: string[] }>;
		}>("GET", "/taxonomies");
		return d.taxonomies;
	}
	createTaxonomy(body: Record<string, unknown>) {
		return this.request<{ name: string }>("POST", "/taxonomies", body);
	}

	/** Every term of a taxonomy, flattened (hierarchical taxonomies come back nested under `children`). */
	async terms(taxonomy: string, locale?: string) {
		type T = { id: string; slug: string; label: string; children?: T[] };
		const qs = locale ? `?${new URLSearchParams({ locale })}` : "";
		const d = await this.request<{ terms?: T[]; items?: T[] }>("GET", `/taxonomies/${encodeURIComponent(taxonomy)}/terms${qs}`);
		const out: Array<{ id: string; slug: string; label: string }> = [];
		const walk = (list: T[]) => {
			for (const t of list) {
				out.push({ id: t.id, slug: t.slug, label: t.label });
				if (t.children?.length) walk(t.children);
			}
		};
		walk(d.terms ?? d.items ?? []);
		return out;
	}
	async createTerm(taxonomy: string, body: Record<string, unknown>) {
		const d = await this.request<{ item?: { id: string; slug: string }; term?: { id: string; slug: string }; id?: string; slug?: string }>(
			"POST",
			`/taxonomies/${encodeURIComponent(taxonomy)}/terms`,
			body,
		);
		const t = d.item ?? d.term ?? (d.id && d.slug ? { id: d.id, slug: d.slug } : undefined);
		if (!t) throw new Error(`Unexpected term response for ${taxonomy}/${String(body.slug)}: ${JSON.stringify(d).slice(0, 200)}`);
		return t;
	}

	// Content
	async findByField(collection: string, field: string, value: string | number, locale?: string) {
		const qs = new URLSearchParams({ limit: "2", fieldFilters: JSON.stringify({ [field]: value }) });
		if (locale) qs.set("locale", locale);
		const d = await this.request<{ items: EntryItem[] }>("GET", `/content/${encodeURIComponent(collection)}?${qs}`);
		// Updating whichever came first would leave the other stale, and nothing says which one is right.
		if (d.items.length > 1) {
			throw new Error(`${collection} has more than one entry with ${field} = ${String(value)} (${d.items.map((i) => i.slug).join(", ")}). Remove the duplicate in EmDash, then run again.`);
		}
		return d.items[0];
	}
	async getEntry(collection: string, id: string) {
		const d = await this.request<{ item: EntryItem; _rev?: string }>("GET", `/content/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`);
		return { item: d.item, rev: d._rev };
	}
	async createEntry(collection: string, body: Record<string, unknown>) {
		const d = await this.request<{ item: EntryItem; _rev?: string }>("POST", `/content/${encodeURIComponent(collection)}`, body);
		return { item: d.item, rev: d._rev };
	}
	/** Pass `_rev` in the body to make the save conditional: EmDash answers 409 when the entry changed since that token was issued. */
	async updateEntry(collection: string, id: string, body: Record<string, unknown>) {
		const d = await this.request<{ item: EntryItem; _rev?: string }>("PUT", `/content/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`, body);
		return { item: d.item, rev: d._rev };
	}
	/** Returns the entry's new revision token. With `rev`, publishes only if the entry is still at that revision. */
	async publishEntry(collection: string, id: string, rev?: string) {
		const d = await this.request<{ _rev?: string } | undefined>("POST", `/content/${encodeURIComponent(collection)}/${encodeURIComponent(id)}/publish`, rev ? { _rev: rev } : undefined);
		return d?._rev;
	}
	async unpublishEntry(collection: string, id: string, rev?: string) {
		const d = await this.request<{ _rev?: string } | undefined>("POST", `/content/${encodeURIComponent(collection)}/${encodeURIComponent(id)}/unpublish`, rev ? { _rev: rev } : undefined);
		return d?._rev;
	}

	// Media
	async uploadMedia(bytes: Uint8Array, filename: string, contentType: string) {
		const form = new FormData();
		form.append("file", new Blob([bytes as BlobPart], { type: contentType }), filename);
		const d = await this.request<{ item: MediaUploadItem; deduplicated?: boolean }>("POST", "/media", form);
		return { ...d.item, deduplicated: d.deduplicated === true };
	}
}

export interface EntryItem {
	id: string;
	slug: string;
	status: string;
	data: Record<string, unknown>;
	publishedAt?: string | null;
	/** Revision currently live, null when the entry was never published. */
	liveRevisionId?: string | null;
	/** Revision holding unpublished edits. Null or equal to the live one when there are none. */
	draftRevisionId?: string | null;
}

/** True when the entry carries saved edits that are not live yet. */
export function hasPendingDraft(item: EntryItem): boolean {
	return Boolean(item.draftRevisionId) && item.draftRevisionId !== item.liveRevisionId;
}

export interface MediaUploadItem {
	id: string;
	filename: string;
	mimeType: string;
	url: string;
	width?: number;
	height?: number;
}
