import { isIPv4 } from "node:net";
import { parseArgs } from "node:util";

export interface WooConfig {
	url: string;
	consumerKey: string;
	consumerSecret: string;
}

export interface EmDashConfig {
	url: string;
	token: string | undefined;
}

export interface Cli {
	command: string[];
	flags: {
		json: boolean;
		dryRun: boolean;
		help: boolean;
		lang: string | undefined;
		locale: string | undefined;
		out: string | undefined;
		pattern: string | undefined;
		since: string | undefined;
		limit: number | undefined;
		skipMedia: boolean;
		mediaOrigins: string[];
		skipVariations: boolean;
		publishPendingDrafts: boolean;
		includeBuyerData: boolean;
		unpublishRemoved: boolean;
		allowOtherStore: boolean;
	};
	woo: () => WooConfig;
	emdash: () => EmDashConfig;
}

const OPTIONS = {
	"woo-url": { type: "string" },
	"woo-key": { type: "string" },
	"woo-secret": { type: "string" },
	"emdash-url": { type: "string" },
	"emdash-token": { type: "string" },
	lang: { type: "string" },
	locale: { type: "string" },
	out: { type: "string" },
	pattern: { type: "string" },
	since: { type: "string" },
	limit: { type: "string" },
	json: { type: "boolean", default: false },
	"dry-run": { type: "boolean", default: false },
	"media-origin": { type: "string", multiple: true },
	"skip-media": { type: "boolean", default: false },
	"skip-variations": { type: "boolean", default: false },
	"publish-pending-drafts": { type: "boolean", default: false },
	"include-buyer-data": { type: "boolean", default: false },
	"unpublish-removed": { type: "boolean", default: false },
	"allow-other-store": { type: "boolean", default: false },
	help: { type: "boolean", short: "h", default: false },
} as const;

/** Only an explicitly configured loopback service may receive credentials over HTTP. */
export function serviceUrl(input: string): URL {
	const url = new URL(input);
	const host = url.hostname;
	const loopback = host === "localhost" || host === "[::1]" || (isIPv4(host) && host.startsWith("127."));
	if (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) {
		throw new Error("Use HTTPS for remote connections. HTTP is supported on loopback only.");
	}
	if (url.username || url.password || url.search || url.hash) {
		throw new Error("Service URLs must not contain credentials, a query, or a fragment.");
	}
	return url;
}

/** An ISO 8601 date that exists: JavaScript alone reads 2026-02-31 as March 3. */
export function isRealDate(input: string): boolean {
	const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(input);
	if (!m || Number.isNaN(new Date(input).getTime())) return false;
	const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const check = new Date(Date.UTC(y, mo - 1, d));
	return check.getUTCFullYear() === y && check.getUTCMonth() === mo - 1 && check.getUTCDate() === d;
}

export function parseCli(argv: string[]): Cli {
	const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
	const env = process.env;

	const woo = (): WooConfig => {
		const url = values["woo-url"] ?? env.WOO_URL;
		const consumerKey = values["woo-key"] ?? env.WOO_CONSUMER_KEY;
		const consumerSecret = values["woo-secret"] ?? env.WOO_CONSUMER_SECRET;
		if (!url || !consumerKey || !consumerSecret) {
			throw new Error(
				"WooCommerce connection missing. Pass --woo-url, --woo-key and --woo-secret, or set WOO_URL, WOO_CONSUMER_KEY and WOO_CONSUMER_SECRET.",
			);
		}
		return { url: serviceUrl(url).href.replace(/\/+$/, ""), consumerKey, consumerSecret };
	};

	const emdash = (): EmDashConfig => ({
		url: serviceUrl(values["emdash-url"] ?? env.EMDASH_URL ?? "http://127.0.0.1:4321").href.replace(/\/+$/, ""),
		token: values["emdash-token"] ?? env.EMDASH_TOKEN,
	});

	if (values.since !== undefined && !isRealDate(values.since)) {
		throw new Error("--since must be an ISO 8601 date, e.g. 2026-09-01 or 2026-09-01T00:00:00Z.");
	}
	const limitRaw = values.limit;
	const limit = limitRaw === undefined ? undefined : Number(limitRaw);
	if (limitRaw !== undefined && (!/^[1-9]\d*$/.test(limitRaw) || !Number.isSafeInteger(limit))) {
		throw new Error("--limit must be a positive whole number.");
	}

	return {
		command: positionals,
		flags: {
			json: values.json,
			dryRun: values["dry-run"],
			help: values.help,
			lang: values.lang,
			locale: values.locale,
			out: values.out,
			pattern: values.pattern,
			since: values.since,
			limit,
			skipMedia: values["skip-media"],
			mediaOrigins: (values["media-origin"] ?? []).map((input) => {
				const url = serviceUrl(input);
				if (url.pathname !== "/") throw new Error("--media-origin expects an origin without a path.");
				return url.origin;
			}),
			skipVariations: values["skip-variations"],
			publishPendingDrafts: values["publish-pending-drafts"],
			includeBuyerData: values["include-buyer-data"],
			unpublishRemoved: values["unpublish-removed"],
			allowOtherStore: values["allow-other-store"],
		},
		woo,
		emdash,
	};
}

export const HELP = `woo2emdash <command> [options]

Commands
  analyze          Read the WooCommerce catalog and report what would be imported
  schema show      Print the target EmDash schema (collections, fields, taxonomies)
  schema apply     Create the target schema in EmDash, skipping anything that already exists
  import           Copy terms, products, variations and images into EmDash (safe to re-run)
  redirects        Write a redirect map from the old WooCommerce product URLs to the EmDash ones

Connection (flags override environment variables)
  --woo-url <url>          WOO_URL              Store URL, e.g. https://shop.example.com
  --woo-key <ck_...>       WOO_CONSUMER_KEY     WooCommerce REST API consumer key (Read permission is enough)
  --woo-secret <cs_...>    WOO_CONSUMER_SECRET  WooCommerce REST API consumer secret
  --emdash-url <url>       EMDASH_URL           EmDash site URL (default http://127.0.0.1:4321)
  --emdash-token <token>   EMDASH_TOKEN         EmDash API token. Omitted on localhost, the dev bypass is used.

Options
  --lang <code>            Only products whose permalink starts with /<code>/ (multilingual stores)
  --locale <code>          Store entries and terms under this EmDash locale (must be configured on the site)
  --out <file>             redirects: write the map to this file instead of stdout
  --pattern <pattern>      redirects: destination pattern, e.g. /products/{slug} (default: the collection's URL pattern)
  --since <date>           import: only products modified in WooCommerce after this date (incremental runs)
  --limit <n>              Stop after n products (for quick checks)
  --dry-run                Report what would happen without writing to EmDash
  --media-origin <origin>   Trust an additional image CDN origin (repeatable)
  --skip-media             Do not download or upload images
  --skip-variations        Import products only
  --include-buyer-data     import: also copy download file locations and purchase notes (left out by default, published content is public)
  --unpublish-removed      import: move published entries that are no longer in WooCommerce to draft (full-catalog runs only; reported either way)
  --allow-other-store      import: write even though the EmDash entries came from another WooCommerce address (a store that moved to a new domain)
  --publish-pending-drafts import: also update published entries that hold unpublished edits, and publish those edits with the update
  --json                   Machine-readable output
  -h, --help               This text
`;
