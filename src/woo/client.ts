import type { WooConfig } from "../config.ts";

/**
 * Filled in by `all()` when a listing was read to its end. `complete` is true
 * only when WooCommerce proved it: both pagination headers on every page, every
 * page read, the same totals on every page, no id twice, and as many ids as
 * the announced total. Anything that
 * acts on what is MISSING from a listing must check it first.
 */
export interface ListingCheck {
	complete: boolean;
	reason?: string;
}

/** Minimal WooCommerce REST API (wc/v3) reader. Read permission is all it needs. */
export class WooClient {
	private readonly base: string;
	private readonly auth: string;

	constructor(cfg: WooConfig) {
		this.base = `${cfg.url}/wp-json/wc/v3`;
		this.auth = "Basic " + Buffer.from(`${cfg.consumerKey}:${cfg.consumerSecret}`).toString("base64");
	}

	async get<T>(path: string, params: Record<string, string | number> = {}): Promise<{ data: T; totalPages: number; total: number; hasTotalPages: boolean; hasTotal: boolean }> {
		const url = new URL(`${this.base}/${path.replace(/^\//, "")}`);
		for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
		const res = await fetch(url, { redirect: "error", headers: { Authorization: this.auth, Accept: "application/json" } });
		if (!res.ok) {
			let detail = "";
			try {
				const body = (await res.json()) as { code?: string; message?: string };
				detail = body.message ? ` (${body.code ?? "error"}: ${body.message})` : "";
			} catch {
				/* not JSON */
			}
			throw new Error(`WooCommerce ${res.status} on ${url.pathname}${detail}`);
		}
		return {
			data: (await res.json()) as T,
			totalPages: Number(res.headers.get("x-wp-totalpages") ?? "1"),
			total: Number(res.headers.get("x-wp-total") ?? "0"),
			hasTotalPages: /^\d+$/.test(res.headers.get("x-wp-totalpages") ?? ""),
			hasTotal: /^\d+$/.test(res.headers.get("x-wp-total") ?? ""),
		};
	}

	/**
	 * Iterate every item of a paginated collection endpoint, 100 per request.
	 * Without a page count from the server it keeps reading until a page comes
	 * back short. Pass `check` to learn whether the listing was provably whole.
	 */
	async *all<T>(path: string, params: Record<string, string | number> = {}, limit?: number, check?: ListingCheck): AsyncGenerator<T> {
		const perPage = 100;
		const ids = new Set<unknown>();
		let page = 1;
		let yielded = 0;
		let read = 0;
		let problem: string | undefined;
		let first: { total: number; totalPages: number } | undefined;
		if (check) {
			check.complete = false;
			check.reason = "the listing was not read to its end";
		}
		for (;;) {
			const { data, totalPages, total, hasTotalPages, hasTotal } = await this.get<T[]>(path, { ...params, per_page: perPage, page });
			if (!hasTotalPages || !hasTotal) problem ??= "WooCommerce sent no pagination headers";
			// The counts of the first page are the reference. If they move, products were added or removed
			// while the pages were being read, and the pages no longer add up to one consistent listing.
			else if (!first) first = { total, totalPages };
			else if (first.total !== total || first.totalPages !== totalPages) problem ??= `the catalog changed while it was being read (${first.total} items on ${first.totalPages} pages at the start, ${total} on ${totalPages} at page ${page})`;
			for (const item of data) {
				const id = (item as { id?: unknown } | null)?.id;
				if (id !== undefined) {
					if (ids.has(id)) problem ??= `id ${String(id)} was listed twice`;
					ids.add(id);
				}
				read += 1;
				yield item;
				yielded += 1;
				if (limit !== undefined && yielded >= limit) return;
			}
			const last = hasTotalPages ? page >= totalPages : data.length < perPage;
			if (last || data.length === 0) {
				if (hasTotalPages && page < totalPages) problem ??= `page ${page} of ${totalPages} came back empty`;
				if (hasTotal && read !== total) problem ??= `${read} items were read, WooCommerce announced ${total}`;
				break;
			}
			page += 1;
		}
		if (check) {
			check.complete = problem === undefined;
			if (problem === undefined) delete check.reason;
			else check.reason = problem;
		}
	}

	/** Returns null when the endpoint does not exist on this store (older WooCommerce). */
	async optional<T>(path: string, params: Record<string, string | number> = {}): Promise<T | null> {
		try {
			return (await this.get<T>(path, params)).data;
		} catch (e) {
			if (e instanceof Error && /WooCommerce 404/.test(e.message)) return null;
			throw e;
		}
	}
}
