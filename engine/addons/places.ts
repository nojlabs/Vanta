/**
 * Vanta's file and command tools.
 * Each chat is set to This Mac or This PC. Files and commands go to that computer through its own Open Terminal,
 * or, for the computer Vanta runs on, straight from here when no Open Terminal is set up. Looking at files runs without asking. Changing files, running
 * commands and anything with a private-looking name asks first, and so do web searches once a chat has used files.
 */
import { Type } from "../type.mjs";
import { here as thisOne } from "../here.mjs";
import { HOST } from "../host.mjs";
import * as fs from "node:fs";
import * as path from "node:path";

const SETTINGS = process.env.VANTA_SETTINGS_FILE || "";
const KEYS = process.env.VANTA_KEYS_FOLDER || ""; // pc.key.json and mac.key.json: address and key
const OWN_TOOLS = ["read", "bash", "edit", "write", "grep", "find", "ls"];
const WEB = /^(web_search|source_check|fetch_content|code_search|get_search_content)$|claude/;
const PRIVATE = /[\\/]\.?vanta(?:-fresh)?(?![\w-])|passw|secret|token|credential|wallet|cookie|login data|private|api[ _-]?key|\bkeys?\b|_key|\.(env|pem|key|kdbx|ppk|pfx|p12)\b|id_(rsa|ed25519)|[\\/]\.(ssh|aws|gnupg)\b|[\\/]library[\\/](keychains|mail|messages|safari|accounts)\b/i;
const PICTURES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };
const LIMIT = 12000;

const json = (file: string) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return {}; } };
const short = (s: string, n = 1500) => (s.length > n ? s.slice(0, n) + `\n… and ${s.length - n} more characters` : s);
const say = (text: string, details: any = {}) => ({ content: [{ type: "text" as const, text: short(text, LIMIT) }], details });
/** A whole drive, or a whole home folder. */
const wide = (p: string) => /^([a-z]:)?[\\/]*$|^\.?$|^~[\\/]*$|^([a-z]:)?[\\/]+users([\\/]+[^\\/]+)?[\\/]*$/i.test(path.win32.normalize(p || ".").trim());

type Place = { id: "pc" | "mac"; short: string; owner: string; paths: string; sample: string; shell: string; path: typeof path.posix };
const PLACES: Place[] = [
	{ id: "pc", short: "PC", owner: "the person's Windows PC", paths: "Windows", sample: "D:\\Files", shell: "Windows command (cmd.exe; start it with powershell -Command for PowerShell)", path: path.win32 },
	{ id: "mac", short: "Mac", owner: "the person's Mac", paths: "Mac", sample: "/Users/name/Documents", shell: "Mac shell command", path: path.posix },
];

const awake = new Map<string, number>(); // when each computer last answered
async function call(place: Place, route: string, o: { query?: Record<string, any>; body?: any; form?: FormData; method?: string; signal?: AbortSignal; ms?: number } = {}) {
	const { url, key } = json(path.join(KEYS, `${place.id}.key.json`));
	if (place.id === HOST && !key) return thisOne(route, { ...o, query: Object.fromEntries(Object.entries(o.query ?? {}).filter(([, v]) => v !== undefined)) });
	if (!url || !key) throw new Error(`This ${place.short} isn't connected yet. It can be added in Vanta's settings.`);
	const send = async (to: URL, init: any, ms: number, first = false) => {
		const time = AbortSignal.timeout(ms);
		try { return await fetch(to, { redirect: "error", ...init, headers: { Authorization: `Bearer ${key}`, ...init.headers }, signal: o.signal ? AbortSignal.any([o.signal, time]) : time }); } catch {
			if (o.signal?.aborted) throw new Error("Stopped.");
			awake.delete(place.id);
			throw new Error(`The ${place.short} didn't answer${first ? ", so nothing was done" : ""}. It may be asleep, or Open Terminal may not be running there.`);
		}
	};
	// A sleeping computer never answers, so ask quickly first instead of waiting a minute.
	if (Date.now() - (awake.get(place.id) ?? 0) > 20000) await send(new URL("/files/cwd", url), {}, 6000, true);
	const to = new URL(route, url);
	for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) to.searchParams.set(k, String(v));
	const r = await send(to, { method: o.method ?? (o.body || o.form ? "POST" : "GET"), headers: o.body ? { "Content-Type": "application/json" } : {}, body: o.form ?? (o.body ? JSON.stringify(o.body) : undefined) }, o.ms ?? 60000);
	awake.set(place.id, Date.now());
	if (r.status === 401) throw new Error(`The ${place.short} didn't accept the key. It can be changed in Vanta's settings.`);
	if (!r.ok) { const e: any = await r.json().catch(() => ({})); throw new Error(typeof e.detail === "string" ? e.detail : `The ${place.short} answered with error ${r.status}.`); }
	return r;
}

// ---- commands that only look run without asking. Only the commands AND options listed here; anything else asks.
type Opts = Record<string, RegExp | null>; // null: takes no options
const LIST = /^-[A-Za-z0-9]+$/;
const ps = (names: string) => new RegExp(`^-(${names})$`, "i");
const gci = ps("Path|LiteralPath|Recurse|Filter|Name|File|Directory|Force|Depth|Include|Exclude|Hidden|ErrorAction");
const gc = ps("Path|LiteralPath|Tail|TotalCount|Head|Raw|Encoding|ErrorAction");
const item = ps("Path|LiteralPath|Force|ErrorAction");
const shown = ps("Property|AutoSize|Wrap");
const LOOK: Record<"pc" | "mac" | "ps", Opts> = {
	pc: { cd: /^\/d$/i, chdir: /^\/d$/i, dir: /^\/[\w:-]+$/, type: null, more: /^\/[ecps]$/i, findstr: /^[\/-]([belrixvnmop]+|c:.*|a:.*|off(line)?)$/i, find: /^\/([vcni]|off(line)?)$/i,
		where: /^\/[rqft]$/i, tree: /^\/[fa]$/i, echo: /^/, ver: null, vol: null, hostname: null, whoami: /^\/[a-z]+$/i, tasklist: /^\/(v|fi|fo|nh|m|svc)$/i, systeminfo: /^\/(fo|nh)$/i },
	mac: { cd: /^-[LP]?$/, ls: /^(-[A-Za-z0-9@,%]+|--color(=\w+)?)$/, pwd: /^-[LP]$/, cat: /^-[nbsvetAu]+$/, head: /^-([nc]\d*|\d+)$/, tail: /^-([nc]\d*|\d+|r)$/,
		grep: /^-([iEFwxvnclLhHoqsb]+|[ABCm]\d*|\d+|e)$/, find: /^-(i?name|i?path|i?regex|type|maxdepth|mindepth|size|mtime|mmin|newer|print0?|ls|prune|not|a|o|and|or|empty|d|L)$/,
		wc: /^-[lwcm]+$/, file: /^(-[bihIL]+|--mime(-type)?)$/, stat: LIST, du: LIST, df: LIST, which: /^-[as]+$/, whoami: null, echo: /^/,
		mdls: /^-(name|raw|attr|nullMarker)$/, mdfind: /^-(name|onlyin|count|0|attr)$/, tree: /^-[adfhLIPsCFi]+$/ },
	ps: { cd: item, "set-location": item, pwd: null, "get-location": null, ls: gci, dir: gci, gci, "get-childitem": gci, cat: gc, type: gc, gc, "get-content": gc,
		"select-string": ps("Path|LiteralPath|Pattern|SimpleMatch|CaseSensitive|Context|List|AllMatches|Encoding"), "get-item": item, "test-path": item,
		"select-object": ps("First|Last|Property|ExpandProperty|Unique|Skip|Index"), "sort-object": ps("Property|Descending|Unique"),
		"measure-object": ps("Line|Word|Character|Sum|Property|Average|Maximum|Minimum"), "format-table": shown, "format-list": shown, "out-string": ps("Width|Stream") },
};
/** Windows looks in the current folder for a program first, so a tree.bat lying there would run as "tree". This turns that off
 *  for a command that runs without asking. */
export const sealed = (command: string, place: "pc" | "mac") => (place === "pc" ? `set "NoDefaultCurrentDirectoryInExePath=1"&${command}` : command);
/** Keeps the Mac from going to sleep for as long as a command on it runs. caffeinate comes with macOS and ends by itself
 *  when the command's shell does. The brackets keep it out of the command's own "wait". */
export const awakeWhile = (command: string, place: "pc" | "mac") => (place === "mac" ? `command -v caffeinate >/dev/null && (caffeinate -i -w $$ </dev/null >/dev/null 2>&1 &)\n${command}` : command);
/** Commands that show what's inside files, so they must not sweep up files nobody named. */
const READS = new Set(["type", "more", "findstr", "find", "cat", "head", "tail", "grep", "gc", "get-content", "select-string"]);
export function looksOnly(command: string, place: "pc" | "mac"): boolean {
	let text = String(command ?? "").trim(), set: keyof typeof LOOK = place;
	const shell = place === "pc" && /^(?:powershell|pwsh)(?:\.exe)?\s+(?:-nop(?:rofile)?\s+)?-(?:command|c)\s+"([^"]*)"$/i.exec(text);
	if (shell) { text = shell[1].trim(); set = "ps"; }
	// Writing to a file, running something inside something else, variables, and other computers on the network all ask.
	// So do look-alike quotes and dashes, and on the Mac any backslash, since the shell removes it before the command sees it.
	if (!text || /[<>`$^!{}]|[\u2012-\u2015\u2018-\u201f\u2212]/.test(text) || (set === "mac" && text.includes("\\")) || (place === "pc" && /%|~\d/.test(text)) || (set !== "pc" && /[()@#]/.test(text)) || /(^|[\s"'=,;|&:])[\\/]{2}/.test(text)) return false;
	const parts = text.split(/&&|\|\||[&|;\r\n]/).map((s) => s.trim()), piped = text.includes("|");
	return parts.every((part) => {
		if (!part) return true;
		if ((part.split('"').length - 1) % 2 || (set !== "pc" && (part.split("'").length - 1) % 2)) return false;
		const [name, ...rest] = part.split(/\s+/), lower = name.toLowerCase();
		const word = /^cd(\.\.|\\)/.test(lower) && set !== "mac" ? "cd" : lower;
		if (!Object.hasOwn(LOOK[set], word)) return false; // not on the list, or a program given by path
		const allowed = LOOK[set][word];
		// Take the quotes away first, as the shell or the program will.
		const words = rest.map((w) => w.replace(set === "pc" ? /"/g : /["']/g, ""));
		const option = set === "pc" ? (word === "findstr" ? /^[\/-]/ : /^\//) : /^-/;
		if (words.some((w) => option.test(w) && !allowed?.test(w))) return false;
		// PowerShell reaches variables (keys can be in them) and the registry by drive name or by "provider::", also in a comma list.
		if (set === "ps" && words.some((w) => w.includes("::") || w.split(",").some((x) => /^(env|variable|hklm|hkcu|cert|function|alias|wsman):/i.test(x)))) return false;
		const bare = set === "mac" ? part.replace(/'[^']*'|"[^"]*"/g, "") : part; // what the shell would still expand
		if (set === "mac" && (word === "find" || word === "tree" || word === "file" || word === "mdls") && /[*?[]/.test(bare)) return false;
		if (READS.has(word) && !(word === "find" && set === "mac")) {
			if (set === "pc" ? /[*?]/.test(part) : /[*?[]/.test(part)) return false;
			if (set === "ps" && (piped || words.some((w) => /^-recurse$/i.test(w)))) return false; // PowerShell would open every file passed along to it
		}
		return true;
	});
}

async function ask(ctx: any, question: string) {
	if (!ctx.hasUI) throw new Error("Blocked: this needs a yes, and there is nobody to ask.");
	if ((await ctx.ui.select(question, ["Yes", "No"])) !== "Yes") throw new Error("Blocked by user");
}
const P = (description: string) => Type.String({ description });
function toolsFor(place: Place): any[] {
	const on = `your ${place.short}`, id = place.id;
	const pc = (route: string, o?: any) => call(place, route, o);
	/** Looking is fine, unless the name looks private. */
	const look = async (ctx: any, what: string, p: string) => { if (PRIVATE.test(p)) await ask(ctx, `${what} on ${on}?\n\n  ${p}\n\nIts name looks private.`); };
	return [
	{
		name: `${id}_list`, description: `List a folder on ${place.owner}.`,
		parameters: Type.Object({ path: P(`Full ${place.paths} folder path, like ${place.sample}. Use . for the home folder.`) }),
		async run(a: any, ctx: any, signal: AbortSignal) {
			await look(ctx, "Open this folder", a.path);
			const r: any = await (await pc("/files/list", { query: { directory: a.path }, signal })).json();
			return say(`${r.dir}\n` + (r.entries.map((e: any) => `${e.type === "directory" ? "[folder] " : ""}${e.name}${e.type === "directory" || e.size == null ? "" : `  (${e.size} bytes)`}`).join("\n") || "(empty)"));
		},
	},
	{
		name: `${id}_read`, description: `Read a file on ${place.owner}: text, PDF, Word, Excel or a picture.`,
		parameters: Type.Object({ path: P(`Full ${place.paths} path`), start_line: Type.Optional(Type.Number()), end_line: Type.Optional(Type.Number()) }),
		async run(a: any, ctx: any, signal: AbortSignal) {
			await look(ctx, "Read this file", a.path);
			const r = await pc("/files/read", { query: a, signal });
			const kind = PICTURES[place.path.extname(a.path).toLowerCase()];
			if (kind) {
				const data = Buffer.from(await r.arrayBuffer());
				if (data.length > 8e6) throw new Error(`That picture is too big to look at directly. Copy it into the chat with ${id}_get first.`);
				return { content: [{ type: "text", text: `Picture: ${a.path}` }, { type: "image", data: data.toString("base64"), mimeType: kind }], details: {} };
			}
			if (!(r.headers.get("content-type") ?? "").includes("json")) throw new Error(`That file isn't text. Copy it into the chat with ${id}_get if it's needed.`);
			const f: any = await r.json();
			return say(String(f.content ?? "") || "(empty file)");
		},
	},
	{
		name: `${id}_find`, description: `Find files on ${place.owner} by name, or search inside text files.`,
		parameters: Type.Object({ folder: P(`Full ${place.paths} folder path to look in`), name: Type.Optional(P("File name pattern, like *.png")), text: Type.Optional(P("Text to look for inside files")) }),
		async run(a: any, ctx: any, signal: AbortSignal) {
			if (!a.name && !a.text) throw new Error("Give a name or some text to look for.");
			await look(ctx, "Search this folder", a.folder);
			if (a.text && wide(a.folder)) await ask(ctx, `Search inside every file here on ${on}?\n\n  ${a.folder}\n\nThat's a whole drive or home folder.`);
			const query = a.text ? { path: a.folder, query: a.text, regex: false, case_insensitive: true, include: a.name, max_results: 100 } : { path: a.folder, pattern: a.name, max_results: 200 };
			const r: any = await (await pc(a.text ? "/files/grep" : "/files/glob", { query, signal, ms: 120000 })).json();
			const all = r.matches ?? [], ok = all.filter((m: any) => a.text ? PRIVATE.test(a.folder) || !PRIVATE.test(m.file) : true);
			const lines = ok.map((m: any) => (a.text ? `${m.file}:${m.line}: ${short(m.content.trim(), 300)}` : `${place.path.join(r.path ?? a.folder, m.path ?? m.file ?? "")}${m.type === "directory" ? "  [folder]" : ""}`));
			return say((lines.join("\n") || "Nothing found.") + (r.truncated ? "\n(There are more. Narrow the search.)" : "") + (ok.length < all.length ? `\n(${all.length - ok.length} matches in private-looking files were left out.)` : ""));
		},
	},
	{
		name: `${id}_write`, description: `Make a new text file on ${place.owner}, or replace a whole one. The person is asked first.`,
		parameters: Type.Object({ path: P(`Full ${place.paths} path`), content: P("Everything the file should contain") }),
		async run(a: any, ctx: any, signal: AbortSignal) {
			const there: any = await (await pc("/files/display", { query: { path: a.path }, signal })).json();
			await ask(ctx, `${there.exists ? "Replace this file" : "Make this new file"} on ${on}?\n\n  ${there.path}\n\n${short(a.content)}`);
			await pc("/files/write", { body: { path: there.path, content: a.content }, signal });
			return say(`${there.exists ? "Replaced" : "Made"} ${there.path}`);
		},
	},
	{
		name: `${id}_edit`, description: `Change part of a text file on ${place.owner}. old must match the file exactly and appear once. The person is asked first.`,
		parameters: Type.Object({ path: P(`Full ${place.paths} path`), old: P("Exact text to replace"), new: P("New text") }),
		async run(a: any, ctx: any, signal: AbortSignal) {
			await ask(ctx, `Change this file on ${on}?\n\n  ${a.path}\n\nFrom:\n${short(a.old)}\n\nTo:\n${short(a.new) || "(nothing, it's removed)"}`);
			await pc("/files/replace", { body: { path: a.path, replacements: [{ target: a.old, replacement: a.new }] }, signal });
			return say(`Changed ${a.path}`);
		},
	},
	{
		name: `${id}_run`, description: `Run a ${place.shell} on ${place.owner}, for example to move, rename or delete files. A command that only looks (cd, dir, ls, type, cat, findstr, find) runs right away. Anything that could write, delete, rename or move asks the person first.`,
		parameters: Type.Object({ command: P("The command"), folder: Type.Optional(P("Folder to run it in")) }),
		async run(a: any, ctx: any, signal: AbortSignal) {
			const where = `${a.folder ?? ""} ${a.command}`.replace(/["']/g, ""); // quotes can't hide a private name
			const must = !looksOnly(a.command, place.id) || PRIVATE.test(where) || /(^|\s)[\\/]{2}/.test(a.folder ?? "");
			if (must)
				await ask(ctx, `Run this command on ${on}?\n\n  ${a.command}${a.folder ? `\n\nIn ${a.folder}` : ""}${PRIVATE.test(where) ? "\n\nSomething in it looks private." : ""}`);
			let r: any = await (await pc("/execute", { body: { command: awakeWhile(must ? a.command : sealed(a.command, place.id), place.id), cwd: a.folder, background: true }, signal })).json();
			const id = r.id, out: string[] = [], until = Date.now() + 10 * 60000;
			const stop = () => pc(`/execute/${id}`, { method: "DELETE" }).catch(() => {});
			try {
				for (let next = 0; ; next = r.next_offset ?? next) {
					r = await (await pc(`/execute/${id}/status`, { query: { wait: 15, offset: next }, signal })).json();
					out.push(...(r.output ?? []).map((o: any) => o.data ?? ""));
					if (r.status !== "running") break;
					if (Date.now() > until) throw new Error("Stopped after 10 minutes.");
				}
			} catch (e) { await stop(); throw e; }
			const text = out.join("");
			return say(`${text.length > LIMIT - 200 ? "…" + text.slice(-(LIMIT - 200)) : text || "(no output)"}${r.exit_code ? `\n(It ended with error code ${r.exit_code}.)` : ""}`);
		},
	},
	{
		name: `${id}_get`, description: `Copy a file from ${place.owner} into the chat, so pictures and videos show in the chat and the picture tools can use them. Returns the path of the copy.`,
		parameters: Type.Object({ path: P(`Full ${place.paths} path`) }),
		async run(a: any, ctx: any, signal: AbortSignal) {
			await look(ctx, "Copy this file into the chat from where it is", a.path);
			const r = await pc("/files/view", { query: { path: a.path }, signal, ms: 300000 });
			if (Number(r.headers.get("content-length")) > 500e6) throw new Error("That file is over 500 MB.");
			const dir = path.join(ctx.cwd, `from-${id}`), { name, ext } = path.parse(place.path.basename(a.path).replace(/^\.+/, "") || "file");
			fs.mkdirSync(dir, { recursive: true });
			const data = Buffer.from(await r.arrayBuffer());
			for (let n = 1; ; n++) {
				const to = path.join(dir, n === 1 ? name + ext : `${name}-${n}${ext}`);
				try { fs.writeFileSync(to, data, { flag: "wx" }); } catch (e: any) { if (e.code === "EEXIST") continue; throw e; }
				return say(`Copied into the chat: ${to}`, { files: /\.(png|jpe?g|webp|gif|mp4|webm|mov|wav|mp3|flac)$/i.test(to) ? [to] : [] });
			}
		},
	},
	{
		name: `${id}_put`, description: `Copy a file from the chat to ${place.owner}. The person is asked first.`,
		parameters: Type.Object({ chat_path: P("Path of the picture or file made in this chat"), path: P(`Full ${place.paths} path it should get, with the file name`) }),
		async run(a: any, ctx: any, signal: AbortSignal) {
			const from = path.resolve(ctx.cwd, a.chat_path);
			if (!fs.statSync(from, { throwIfNoEntry: false })?.isFile()) throw new Error("That file isn't there.");
			const there: any = await (await pc("/files/display", { query: { path: a.path }, signal })).json();
			await ask(ctx, `${there.exists ? `Replace this file on ${on} with one from this chat` : `Copy this file to ${on}`}?\n\n  From: ${fs.realpathSync(from)}\n  To: ${there.path}`);
			const form = new FormData(), parts = /[\\]/.test(there.path) ? path.win32 : path.posix;
			form.append("file", new Blob([fs.readFileSync(from)]), parts.basename(there.path));
			await pc("/files/upload", { query: { directory: parts.dirname(there.path) }, form, signal, ms: 300000 });
			return say(`Copied to the ${place.short}: ${there.path}`);
		},
	},
];
}

const TOOLS = PLACES.filter((p) => HOST === "pc" || p.id === "mac").map((place) => ({ place, tools: toolsFor(place) }));
const NAMES = new Set(TOOLS.flatMap((x) => x.tools.map((t) => t.name)));

export default function (pi: any) {
	/** The computer picked for this chat. Chats without a choice use the one Vanta runs on. */
	const here = (ctx: any) => TOOLS.find((x) => x.place.id === (json(SETTINGS).places?.[ctx.sessionManager.getSessionId()] === "mac" ? "mac" : HOST))!;
	for (const { place, tools } of TOOLS) for (const { run, ...t } of tools) {
		pi.registerTool({ ...t, label: t.name, defaultActive: false, execute: (_id: string, a: any, signal: any, _up: any, ctx: any) => {
			// The choice can't be worked around by calling the other computer's tools.
			if (here(ctx).place !== place) throw new Error(`This chat is set to This ${here(ctx).place.short}. The person can pick This ${place.short} under the message box.`);
			return run(a, ctx, signal);
		} } as any);
	}
	pi.on("before_agent_start", (event: any, ctx: any) => {
		const { place, tools } = here(ctx);
		const next = [...pi.getActiveTools().filter((t) => !NAMES.has(t) && !OWN_TOOLS.includes(t)), ...tools.map((t) => t.name)];
		if (next.join() !== pi.getActiveTools().join()) pi.setActiveTools(next);
		event.systemPromptOptions.sections = { ...event.systemPromptOptions.sections, this_computer: `The person picked This ${place.short} for this chat. Files and commands mean ${place.owner}, so use the ${place.id}_ tools with full ${place.paths} paths. Pictures and videos you make are kept with the chat; use ${place.id}_put only if they want one saved on ${place.owner}. To show or edit a picture that's on it, copy it with ${place.id}_get first.` };
	});

	pi.on("tool_call", async (event: any, ctx: any) => {
		// Tools with these names would skip the choice and the questions, so they never run here.
		if (OWN_TOOLS.includes(event.toolName)) return { block: true, reason: "Use the tools for the computer picked for this chat." };
		if (!WEB.test(event.toolName)) return;
		// Search words are written by the model, so text from files could end up online.
		if (!ctx.sessionManager.getBranch().some((e: any) => e.type === "message" && e.message.role === "toolResult" && NAMES.has(e.message.toolName))) return;
		try { await ask(ctx, `Send this online? This chat has used your files.\n\n  ${short(JSON.stringify(event.input), 1000)}`); } catch (e: any) { return { block: true, reason: e.message }; }
	});
}
