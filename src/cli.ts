#!/usr/bin/env node
import { HELP, parseCli } from "./config.ts";
import { log } from "./log.ts";
import { analyze } from "./commands/analyze.ts";
import { schemaApply, schemaShow } from "./commands/schema.ts";
import { runImport } from "./commands/import.ts";
import { redirects } from "./commands/redirects.ts";

async function main(): Promise<number> {
	const cli = parseCli(process.argv.slice(2));
	const [cmd, sub] = cli.command;
	if (cli.flags.help || !cmd) {
		process.stdout.write(HELP);
		return cli.flags.help ? 0 : 1;
	}
	switch (`${cmd} ${sub ?? ""}`.trim()) {
		case "analyze":
			await analyze(cli);
			return 0;
		case "schema show":
			schemaShow(cli);
			return 0;
		case "schema apply":
			await schemaApply(cli);
			return 0;
		case "import":
			return (await runImport(cli)) ? 0 : 1;
		case "redirects":
			await redirects(cli);
			return 0;
		default:
			log.error(`Unknown command: ${cli.command.join(" ")}`);
			process.stdout.write(HELP);
			return 1;
	}
}

main()
	.then((code) => { process.exitCode = code; })
	.catch((e: unknown) => {
		log.error(e instanceof Error ? e.message : String(e));
		process.exitCode = 1;
	});
