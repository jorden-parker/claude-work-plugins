#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync, } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { forgetRemovedFolder, leaveRemovedFolder, resolveProjectName } from './projects.mjs';
const APP_NAME = 'workdesk';
const DEFAULT_PORT = 4747;
const baseUrlOf = (port) => `http://127.0.0.1:${port}`;
const SCRIPT_PATH = fileURLToPath(import.meta.url);
const PLUGIN_DIR = join(dirname(SCRIPT_PATH), '..');
const VERSION = JSON.parse(readFileSync(join(PLUGIN_DIR, '.claude-plugin', 'plugin.json'), 'utf8')).version;
const IS_PLUGIN_CACHE_COPY = basename(PLUGIN_DIR) === VERSION;
const INSTALLED_VERSIONS_DIR = dirname(PLUGIN_DIR);
const MARKETPLACE = basename(dirname(INSTALLED_VERSIONS_DIR));
const LAUNCHER_MARK = 'scripts/workdesk.mjs';
const SERVER_COMMAND_MARK = 'workdesk.mjs serve';
const HEALTH_TIMEOUT_MS = 1000;
const POLL_INTERVAL_MS = 100;
const MAX_POLLS = 50;
const HOME_PAGE = '/';
const PAGE_PATH_PATTERN = /^\/(?!\/)[A-Za-z0-9._~/?=&%-]*$/;
const WEB_DIR = join(PLUGIN_DIR, 'web');
const COMMAND_GUIDE = [
    { name: 'open', takes: '[page or file]', purpose: 'start the web app if it is not running, and open it in the browser' },
    { name: 'serve', takes: '', purpose: 'run the web app in this terminal' },
    { name: 'stop', takes: '', purpose: 'stop the web app that open started' },
    { name: 'list', takes: '[kind]', purpose: "list this project's documents and the ones that name it as a repository, newest first, then those of every project, such as the other epics and tools (--all: every project, --for <epic or tool>: what belongs to it, --since <day>, --history: replaced and archived ones too, --fast: skip change logs and misplaced files)" },
    { name: 'kinds', takes: '', purpose: 'print every kind of document there is' },
    { name: 'show', takes: '<kind> [id]', purpose: "print this project's newest unfinished document of a kind, or the one whose id contains [id] (--step <N>: focus on step N and its dependencies, --next: focus on the first unticked step, --checks: print plan progress, revision and required checks)" },
    { name: 'search', takes: '<query>', purpose: 'search saved documents by text, title, branch or repository (--kind <kind>, --archived)' },
    { name: 'template', takes: '<layout>', purpose: 'print the layout every document of the kind must follow' },
    { name: 'plan-draft', takes: '--in <folder>', purpose: 'allocate a private temporary plan file path for writing a plan once before saving' },
    { name: 'save', takes: '<layout>', purpose: 'read a document on standard input (or --from-draft <path> for a private plan draft), check its layout, save it with a copy of its images and of the documents it names, and open its page (--replaces <id>: in place of that earlier one, --keep-checkout: with the branch, commit and folder of that earlier one, --for <epic or tool>: as part of that one, --in <folder>: with the project in that folder, --raw-folder <name>: keep the raw document it was made from in that raw folder, --no-open: only save)' },
    { name: 'check', takes: '<layout> <file>', purpose: 'check that a saved file still follows its layout, number its steps, take over a changed title, copy in the images and documents it names, and open its page (--no-open: only check)' },
    { name: 'tick', takes: '<file|#kind:id> <step...>', purpose: 'tick or untick top-level checklist steps in a saved document (--undo: untick, --force: bypass dependency or receipt checks, --manual <reason>: record manual attestation receipt, --require-receipt: require a passing run-check receipt, --screenshot <path>: attach an after screenshot under the ticked step, repeatable; also auto-attaches passing browser verify screenshots from the check ledger)' },
    { name: 'run-check', takes: '<file> -- <cmd...>', purpose: 'run a check command, save its sanitized log and receipt with working-tree hash, and print a bounded summary (--step <N>, --red, --command <cmd>)' },
    { name: 'assign', takes: '<kind> <id> <epic or tool>', purpose: 'say which epic or tool a saved document belongs to, or none' },
    { name: 'archive', takes: '<kind> <id>', purpose: 'archive a saved document without deleting it, or restore it (--restore; also accepts #<kind>:<id> or a file path)' },
    { name: 'mark-verified', takes: '<file|#plan:id> [commit]', purpose: 'record an unfinished verification as pending (--clear) or mark a fully checked plan verified (--revision <revision> to ensure the reviewed plan is unchanged)' },
    { name: 'build-lessons', takes: '[plan file]', purpose: 'show recent escalation and verification lessons from this repository, or record a lesson with record <plan file> <step or review> <from> <to> and why/lesson JSON on standard input' },
    { name: 'build-packet', takes: '<plan file>', purpose: 'prepare bounded independent review evidence from a saved plan and Git (--revision <revision>, --baseline <commit>, check results as JSON on standard input, --fingerprint: compare the review state without writing a packet)' },
    { name: 'stuck-packet', takes: '<plan file>', purpose: 'prepare a bounded <=48 KB cold-safe diagnostic packet for a stuck step or review repair (--step <N> | --review, --baseline <commit>, --command <cmd>, --exit-code <n>, --log <file>, --finding <text>)' },
    { name: 'browser', takes: '<verify|allow|start|...>', purpose: 'verify or interactively drive a local loopback or allowed web app in a sandboxed headless browser, or manage allowed URLs' },
    { name: 'park', takes: '[text...]', purpose: 'capture a tangent thought in the Parking Lot without starting a session (--list, --all, --project <name>, --no-project)' },
    { name: 'trim', takes: '[status|apply|allow|off|on|reset]', purpose: 'disable unused Claude Code tools and MCP server prefixes to shrink prompt-schema context (--web, --json)' },
    { name: 'graph-probe', takes: '[--skip-figma] [--json]', purpose: 'run a read-only Rep 0 probe for bare Bedrock/proxy auth, warm cache, Figma MCP isolation, and PreToolUse env hooks' },
    { name: 'run', takes: '<plan|#plan:id>', purpose: 'execute a saved plan through the deterministic Stage 2 Agent Graph (--resume, --answer, --strict-tdd, --full-verify, --step-gate, --auto, --max-budget, --with-lsp, --figma)' },
    { name: 'plan', takes: '<goal|sc-id|#handoff:id>', purpose: 'draft and adversarially verify a plan through the Stage 1 Agent Graph (--ticket [id], --ticket-search <q>, --fast, --run, --resume, --strict-plan, --max-budget, --yes, --json)' },
    { name: 'start', takes: '<task|sc-id|#ref>', purpose: 'classify work or a Shortcut ticket with the 0-tool front-door router and launch the cheapest right path (--ticket [id], --no-exec, --dry-run, --json)' },
    { name: 'shortcut', takes: '<show|mine|search|epic|status>', purpose: 'strictly read-only Shortcut CLI (`short`) wrapper for bounded, PII-redacted ticket lookups (--limit, --json)' },
    { name: 'ask', takes: '[#kind:id|sc-id...] [question]', purpose: 'ask a cheap read-only question about a saved document, Shortcut ticket, or the codebase (--ticket [id], --opus, --sonnet, --no-doc, --json)' },
    { name: 'prompt', takes: '[doc|sc-id...] "<goal>"', purpose: 'translate a rough goal or Shortcut ticket into a sharp prompt and Workdesk command using read-only repo discovery (--ticket [id], --no-scan, --opus, --copy, --dry-run, --json)' },
    { name: 'inspect', takes: '<url> "<goal>"', purpose: 'run a 1-tool Sonnet browser driver over workdesk browser to test or diagnose a web app (--headed, --full, --max-flows, --max-turns, --haiku, --allow-origin, --trace, --opus-trace, --save-spec, --json)' },
    { name: 'collect-day', takes: '[YYYY-MM-DD]', purpose: 'collect goals, documents, parked items, git commits and GitHub activity for a day' },
    { name: 'digest-days', takes: '', purpose: 'digest saved day records by goal with weekday gaps (--since <day>, --until <day>)' },
    { name: 'spend', takes: '[document-id]', purpose: 'estimate Claude session spend and cache hit rate (--days <n>, --project <name or path such as . or ./feature>, --top [n], --current [--json], or for one document id)' },
    { name: 'raw', takes: '', purpose: 'list the raw documents dropped in the raw folder of each epic and tool, and what was made from each' },
    { name: 'tidy', takes: '', purpose: 'bring every saved document up to date with the newest layout of its kind, and copy in the documents it names elsewhere' },
    { name: 'organise', takes: '[kind|folder]', purpose: 'list the documents that are in the wrong place or in the folders of an earlier version, and where each belongs, without moving anything (--full: every file; apply --revision <revision>: move them after a backup; undo: put them back; set <file...> <place>: say where files belong; asked <epic or tool> <repository>: do not ask about these again)' },
    { name: 'names', takes: '[name] [words]', purpose: 'list the words in every saved document that may be the name of a person, print where one is, or write other words in its place' },
    { name: 'install', takes: '', purpose: 'put the workdesk command and its shell completions in your home folder, and the automatic handoff settings in Claude Code' },
    { name: 'update', takes: '', purpose: 'update Workdesk to the newest version' },
    { name: 'uninstall', takes: '', purpose: 'remove the workdesk command, its completions and the settings it added to Claude Code, and keep every document' },
    { name: 'completions', takes: '<shell>', purpose: 'print the completions for fish, zsh or bash' },
    { name: 'version', takes: '', purpose: 'print the version' },
    { name: 'help', takes: '', purpose: 'print this' },
];
const COMMANDS_TAKING_FILES = ['save', 'template', 'check'];
const COMMANDS_TAKING_A_KIND = ['list', 'show', 'archive', 'assign'];
const ORGANISE_WORDS = ['apply', 'undo', 'set', 'asked'];
const NO_OPEN_FLAG = '--no-open';
const SAVE_OPTIONS = {
    'no-open': { type: 'boolean' },
    replaces: { type: 'string' },
    'keep-checkout': { type: 'boolean' },
    for: { type: 'string' },
    in: { type: 'string' },
    'raw-folder': { type: 'string' },
    'from-draft': { type: 'string' },
};
const SAVE_USAGE = 'save takes a layout, --replaces <id> for the earlier document this one replaces, --keep-checkout with it to keep the branch, commit and folder of that document, --for <epic or tool> for the one it belongs to or --for none, --in <folder> for the repository it belongs to, --raw-folder <name> for the raw folder that keeps the document it was made from, --from-draft <path> for an allocated private plan draft (requires --in), and --no-open.\n';
const LIST_OPTIONS = {
    all: { type: 'boolean', purpose: 'list every project' },
    fast: { type: 'boolean', purpose: 'list without updating change logs or looking for misplaced files' },
    for: { type: 'string', purpose: 'only the documents of this epic or tool, from every project' },
    history: { type: 'boolean', purpose: 'also list the documents that are archived or that a newer one replaces' },
    since: { type: 'string', purpose: 'only documents saved on or after this day, YYYY-MM-DD' },
};
const PARK_OPTIONS = {
    list: { type: 'boolean' },
    all: { type: 'boolean' },
    project: { type: 'string' },
    'no-project': { type: 'boolean' },
};
const PARK_USAGE = 'park takes a thought to save (with optional --project <name> or --no-project), or --list (with optional --all) to show parked items.\n';
const COLLECT_DAY_USAGE = 'collect-day takes an optional day formatted YYYY-MM-DD.\n';
const DIGEST_DAYS_OPTIONS = {
    since: { type: 'string' },
    until: { type: 'string' },
};
const DIGEST_DAYS_USAGE = 'digest-days takes optional --since <YYYY-MM-DD> and --until <YYYY-MM-DD>.\n';
const SPEND_OPTIONS = {
    days: { type: 'string' },
    project: { type: 'string' },
    top: { type: 'boolean' },
    audit: { type: 'boolean' },
    current: { type: 'boolean' },
    json: { type: 'boolean' },
};
const SPEND_USAGE = 'spend takes optional --days <number>, --project <name or path such as . or ./feature>, --top [limit], --audit, --current [--json], or an optional document id.\n';
const SHOW_OPTIONS = {
    step: { type: 'string' },
    next: { type: 'boolean' },
    checks: { type: 'boolean' },
};
const SEARCH_OPTIONS = {
    kind: { type: 'string', purpose: 'only search one kind of document' },
    archived: { type: 'boolean', purpose: 'also search archived documents' },
};
const SEARCH_USAGE = 'search takes a query, optional --kind <kind>, and optional --archived.\n';
const SAFE_KIND_PATTERN = /^[a-z][a-z0-9-]*$/;
const MARK_VERIFIED_USAGE = 'mark-verified takes <file or #plan:id> and an optional [commit], --clear or --revision <revision>.\n';
const MARK_VERIFIED_OPTIONS = { clear: { type: 'boolean' }, revision: { type: 'string' } };
const TICK_OPTIONS = {
    undo: { type: 'boolean', purpose: 'untick the named steps instead of ticking them' },
    force: { type: 'boolean', purpose: 'bypass dependency and receipt checks when ticking' },
    manual: { type: 'string', purpose: 'record a manual check attestation reason for the ticked step' },
    'require-receipt': { type: 'boolean', purpose: 'require a matching passing run-check receipt on the current working tree' },
    screenshot: { type: 'string', multiple: true, purpose: 'attach an after screenshot image under the ticked step (repeatable)' },
};
const TICK_USAGE = 'tick takes <file> or #<kind>:<id>, one or more 1-based step numbers, and optional --undo, --force, --manual <reason>, --require-receipt, or --screenshot <path>.\n';
const RUN_CHECK_OPTIONS = {
    step: { type: 'string' },
    red: { type: 'boolean' },
    command: { type: 'string' },
};
const RUN_CHECK_USAGE = 'run-check takes <plan or handoff file>, optional --step <N>, --red, --command "<cmd>", and -- <command...>.\n';
const PLAN_REF_OR_ID_PATTERN = /^(?:#?plan:)?(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)$/;
const PLAN_OR_HANDOFF_REF_OR_ID_PATTERN = /^(?:#?(plan|handoff):)?(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)$/i;
const BUILD_PACKET_USAGE = 'build-packet takes <plan file> --revision <revision> --baseline <full commit> and either --from-ledger or check-result JSON on standard input, or --fingerprint without check evidence.\n';
const BUILD_PACKET_OPTIONS = {
    revision: { type: 'string' },
    baseline: { type: 'string' },
    fingerprint: { type: 'boolean' },
    'from-ledger': { type: 'boolean' },
};
const STUCK_PACKET_USAGE = 'stuck-packet takes <plan or handoff file> and either --step <N> or --review, plus optional --baseline <commit>, --from-ledger, --command <cmd>, --exit-code <n>, --log <file>, and --finding <text>.\n';
const STUCK_PACKET_OPTIONS = {
    step: { type: 'string' },
    review: { type: 'boolean' },
    baseline: { type: 'string' },
    'from-ledger': { type: 'boolean' },
    command: { type: 'string' },
    'exit-code': { type: 'string' },
    log: { type: 'string' },
    finding: { type: 'string' },
};
const BUILD_LESSONS_USAGE = 'build-lessons takes an optional plan or handoff file (or #plan:<id> / id) and --files <csv>, or record <plan or handoff file or #plan:<id>> <step number or review> <from> <to> with why/lesson JSON on standard input.\n';
const BUILD_LESSONS_OPTIONS = {
    files: { type: 'string' },
};
const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;
const RAW_USAGE = 'raw takes nothing. It lists the raw folder of every epic and tool.\n';
const EVERY_PROJECT_HEADING = 'For every project:';
const RELATED_HEADING = 'From other repositories of an epic or tool that lists this one:';
const ASSIGN_USAGE = 'assign takes a kind, the id of a saved document, and the epic or tool it belongs to, such as #epic:<id>, or none.\n';
const ARCHIVE_OPTIONS = {
    restore: { type: 'boolean', purpose: 'restore an archived document' },
};
const ARCHIVE_USAGE = 'archive takes <kind> <id>, #<kind>:<id>, or <file>, and optional --restore to make an archived document active again.\n';
const ARCHIVE_REF_PATTERN = /^#?([a-z][a-z0-9-]*):([a-z0-9-]+)$/;
const LIST_USAGE = 'list takes a kind, --all for every project, --for <epic or tool> for the documents that belong to it, --fast to list without updating change logs or looking for misplaced files, --history for the documents that are archived or that a newer one replaces, and --since <YYYY-MM-DD>.\n';
const NAMES_USAGE = 'names takes nothing, a name to look for, or a name and the words to write in its place. Put quotes around each.\n';
const ORGANISE_OPTIONS = {
    full: { type: 'boolean' },
    revision: { type: 'string' },
    certain: { type: 'boolean' },
    kind: { type: 'string' },
    raw: { type: 'boolean' },
};
const ORGANISE_USAGE = `organise takes one of these:
  organise [kind or folder] [--full]
  organise apply [kind or folder] --revision <revision> [--certain]
  organise undo
  organise set <file...> <place> [--kind <kind>] [--raw]
  organise asked <epic or tool> <repository>
A place is project:<repository>, epic:<id>, tool:<id>, personal, raw, leave to keep a file where it is, or ignore for one that is no Workdesk document.
`;
const MISPLACED_HEADING = 'In the wrong place, which /workdesk:organise corrects:';
const UNSORTED_HEADING = 'Unsorted, because they do not say what they are. /workdesk:organise sorts them:';
const MAX_PLACES_LISTED = 10;
const MAX_SAMPLE_LENGTH = 90;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DATED_ID_PATTERN = /^\d{4}-\d{2}-\d{2}-/;
const SHELLS = ['fish', 'zsh', 'bash'];
const USAGE_COMMAND_WIDTH = 24;
const NAMESPACE_GROUPS = {
    ai: {
        summary: 'AI workflows, prompt translation, Shortcut lookups, browser inspection, and spend tools',
        visibleOrder: ['prompt', 'ask', 'inspect', 'start', 'plan', 'run', 'shortcut', 'spend', 'trim', 'probe'],
        commands: {
            prompt: 'prompt',
            ask: 'ask',
            inspect: 'inspect',
            start: 'start',
            plan: 'plan',
            run: 'run',
            shortcut: 'shortcut',
            spend: 'spend',
            trim: 'trim',
            probe: 'graph-probe',
            'graph-probe': 'graph-probe',
        },
    },
    doc: {
        summary: 'Browse, search, organise, and manage saved Workdesk documents',
        visibleOrder: ['list', 'show', 'search', 'park', 'archive', 'assign', 'organise', 'tidy', 'raw', 'names'],
        commands: {
            list: 'list',
            show: 'show',
            search: 'search',
            park: 'park',
            archive: 'archive',
            assign: 'assign',
            organise: 'organise',
            tidy: 'tidy',
            raw: 'raw',
            names: 'names',
        },
    },
    app: {
        summary: 'Local web app server and Workdesk CLI installation',
        visibleOrder: ['open', 'serve', 'stop', 'install', 'update', 'uninstall', 'completions', 'version'],
        commands: {
            open: 'open',
            serve: 'serve',
            stop: 'stop',
            install: 'install',
            update: 'update',
            uninstall: 'uninstall',
            completions: 'completions',
            version: 'version',
        },
    },
    dev: {
        summary: 'Internal skill and hook plumbing commands',
        visibleOrder: [
            'save',
            'check',
            'tick',
            'template',
            'kinds',
            'plan-draft',
            'run-check',
            'mark-verified',
            'build-lessons',
            'build-packet',
            'stuck-packet',
            'collect-day',
            'digest-days',
        ],
        commands: {
            save: 'save',
            check: 'check',
            tick: 'tick',
            template: 'template',
            kinds: 'kinds',
            'plan-draft': 'plan-draft',
            'run-check': 'run-check',
            'mark-verified': 'mark-verified',
            'build-lessons': 'build-lessons',
            'build-packet': 'build-packet',
            'stuck-packet': 'stuck-packet',
            'collect-day': 'collect-day',
            'digest-days': 'digest-days',
        },
    },
};
const GUIDE_BY_NAME = new Map(COMMAND_GUIDE.map(entry => [entry.name, entry]));
const formatGuideRows = (names, mapTarget) => names
    .map(name => {
    const target = mapTarget?.[name] ?? name;
    const entry = GUIDE_BY_NAME.get(target);
    const takes = entry?.takes ?? '';
    const purpose = entry?.purpose ?? '';
    return `  ${`${name} ${takes}`.trimEnd().padEnd(USAGE_COMMAND_WIDTH)}${purpose}`;
})
    .join('\n');
const formatNamespaceUsage = (ns) => {
    const group = NAMESPACE_GROUPS[ns];
    return `Usage: workdesk ${ns} <command> [options]\n\n${group.summary}.\n\n${formatGuideRows(group.visibleOrder, group.commands)}\n`;
};
const USAGE = `Usage: workdesk [namespace] <command> [options]

With no command, open is run. All subcommands also work directly at the top level
(e.g. workdesk run, workdesk show, workdesk update).

AI workflows (workdesk ai <command>):
${formatGuideRows(NAMESPACE_GROUPS.ai.visibleOrder, NAMESPACE_GROUPS.ai.commands)}
  Local LM Studio flags (any ai graph command): --local / --lm-studio, --lm-studio-model <id>, --lm-studio-url <url>, --local-harness direct|claude

Documents (workdesk doc <command>):
${formatGuideRows(NAMESPACE_GROUPS.doc.visibleOrder, NAMESPACE_GROUPS.doc.commands)}

Browser (workdesk browser <command>):
${formatGuideRows(['browser'])}

App & setup (workdesk app <command>):
${formatGuideRows(NAMESPACE_GROUPS.app.visibleOrder, NAMESPACE_GROUPS.app.commands)}

Internal / skill helpers (workdesk dev <command>):
${formatGuideRows(NAMESPACE_GROUPS.dev.visibleOrder, NAMESPACE_GROUPS.dev.commands)}

Help:
${formatGuideRows(['help'])}

A layout is the JSON file a plugin ships for one kind of document. A kind is handoff, or the name of a folder in the workdesk folder.
`;
const quoteForShell = (text) => `'${text.replaceAll("'", "'\\''")}'`;
const loadCompletionsByShell = async () => {
    const { buildCompletionsByShell } = await import('./shell-completions.mjs');
    return buildCompletionsByShell({
        appName: APP_NAME,
        commandGuide: COMMAND_GUIDE,
        commandsTakingKind: COMMANDS_TAKING_A_KIND,
        commandsTakingFiles: COMMANDS_TAKING_FILES,
        shells: SHELLS,
        listOptions: Object.entries(LIST_OPTIONS).map(([name, { type, purpose }]) => ({ name, type, purpose })),
        searchOptions: Object.entries(SEARCH_OPTIONS).map(([name, { type, purpose }]) => ({
            name,
            type,
            purpose,
            takesKind: name === 'kind',
        })),
        archiveOptions: Object.entries(ARCHIVE_OPTIONS).map(([name, { type, purpose }]) => ({ name, type, purpose })),
        tickOptions: Object.entries(TICK_OPTIONS).map(([name, { type, purpose }]) => ({
            name,
            type,
            purpose,
            ...(name === 'screenshot' ? { takesFile: true } : {}),
        })),
    });
};
const LAUNCHER = IS_PLUGIN_CACHE_COPY
    ? `#!/bin/sh
newest_copy=$(ls -d ${quoteForShell(INSTALLED_VERSIONS_DIR)}/*/${LAUNCHER_MARK} 2>/dev/null | sort -V | tail -n 1)
if [ -z "$newest_copy" ]; then
  echo "The Workdesk plugin is no longer installed in Claude Code. Install it there again, or delete $0." >&2
  exit 1
fi
exec node "$newest_copy" "$@"
`
    : `#!/bin/sh
exec node ${quoteForShell(SCRIPT_PATH)} "$@"
`;
const configuredPort = () => Number(process.env.WORKDESK_PORT || DEFAULT_PORT);
const capitalise = (word) => word.charAt(0).toUpperCase() + word.slice(1);
const errorMessageOf = (error) => (error instanceof Error ? error.message : String(error));
function exitWith(exitCode, message) {
    process.stderr.write(message);
    process.exit(exitCode);
}
const readLayoutOrExit = async (commandName, layoutFile) => {
    try {
        if (layoutFile === undefined) {
            throw new Error('None was named');
        }
        const { readLayout } = await import('./documents.mjs');
        return readLayout(layoutFile);
    }
    catch (failure) {
        return exitWith(2, `${commandName} needs the layout file of a kind of document. ${layoutFile === undefined ? 'None was named' : `${layoutFile} cannot be used: ${errorMessageOf(failure)}`}.\n`);
    }
};
const listProblems = (problems) => problems.map(problem => `- ${problem}`).join('\n');
const describeWarnings = (warnings = []) => warnings.map(warning => `Not checked: ${warning}\n`).join('');
const withoutOpenFlag = (commandArguments) => commandArguments.filter(argument => argument !== NO_OPEN_FLAG);
const describeOpening = (commandArguments, documentFile) => {
    if (commandArguments.includes(NO_OPEN_FLAG)) {
        return '';
    }
    const opened = spawnSync(process.execPath, [SCRIPT_PATH, 'open', documentFile], { encoding: 'utf8' });
    return opened.status === 0
        ? ''
        : `Not opened in the app: ${opened.stderr.trim() || 'the open command failed'}\nThe document is saved. Carry on without the app.\n`;
};
const readOptions = (commandArguments, options, usage) => {
    try {
        return parseArgs({ args: commandArguments, options, allowPositionals: true });
    }
    catch {
        return exitWith(2, usage);
    }
};
const listFilesIn = (folderDir, isWanted = () => true) => existsSync(folderDir) ? readdirSync(folderDir).filter(isWanted).map(name => join(folderDir, name)) : [];
const readPluginLayouts = async () => {
    const { readLayout } = await import('./documents.mjs');
    return listFilesIn(join(PLUGIN_DIR, 'layouts'), name => name.endsWith('.json')).map(readLayout);
};
const refresh = async () => {
    const { refreshLayouts } = await import('./documents.mjs');
    refreshLayouts(await readPluginLayouts());
};
const describeKeptFiles = ({ kept, failed }) => [
    ...kept.map(({ path, copyPath }) => `Kept in Workdesk: ${path} -> ${copyPath}\n`),
    ...failed.map(({ path, reason }) => `Not kept in Workdesk: ${path} (${reason})\n`),
].join('');
const describeRawFolder = async (layout, documentFile) => {
    const { makeRawFolder } = await import('./kept-files.mjs');
    const folderDir = makeRawFolder(layout, documentFile);
    return folderDir === undefined ? '' : `Raw folder: ${folderDir}\n`;
};
const requireBelonging = async (layout) => {
    const { canBelong } = await import('./owners.mjs');
    if (!canBelong(layout)) {
        exitWith(2, `${capitalise(layout.label.toLowerCase())} documents belong to no epic or tool.\n`);
    }
};
const readOwnerOrExit = async (written) => {
    const { NO_OWNER, findOwner } = await import('./owners.mjs');
    if (written.trim().toLowerCase() === NO_OWNER) {
        return undefined;
    }
    const { owner, problem } = findOwner(written);
    return owner ?? exitWith(1, `${problem}\n`);
};
const assign = async (...assignArguments) => {
    const [kind, idPart, ownerName, ...unexpectedArguments] = assignArguments;
    const { allKinds, isKind, listDocuments, readDocument } = await import('./documents.mjs');
    if (!isKind(kind) || !idPart || !ownerName || unexpectedArguments.length > 0) {
        exitWith(2, ASSIGN_USAGE);
    }
    await requireBelonging(allKinds()[kind]);
    const everywhere = listDocuments({ kind });
    const exact = everywhere.filter(document => document.id === idPart);
    const matching = exact.length > 0 ? exact : everywhere.filter(document => document.id.includes(idPart));
    if (matching.length !== 1) {
        exitWith(1, matching.length === 0
            ? `No ${kind} has an id containing ${idPart}.\n`
            : `${idPart} matches ${matching.length} documents. Give more of the id:\n${matching.map(({ path }) => `  ${path}\n`).join('')}`);
    }
    const [document] = matching;
    const owner = await readOwnerOrExit(ownerName);
    const { describeOwner, setOwner } = await import('./owners.mjs');
    const { settleDocument } = await import('./moves.mjs');
    setOwner(document, owner);
    settleDocument(document);
    const settled = readDocument(document.kind, document.project, document.id);
    process.stdout.write(`#${document.kind}:${document.id} ${owner === undefined ? 'belongs to no epic or tool' : `belongs to ${describeOwner(owner)}`}.\nFile: ${settled?.path ?? document.path}\n`);
};
const findArchiveTargetByKind = async (kind, rawId, isRestoring) => {
    const { allKinds, isActive, isKind, listDocuments } = await import('./documents.mjs');
    if (!isKind(kind)) {
        exitWith(2, `Unknown kind "${kind}" (available: ${Object.keys(allKinds()).join(', ')}).\n${ARCHIVE_USAGE}`);
    }
    const idPart = rawId.trim().replace(/\.md$/, '');
    if (idPart === '' || idPart.includes('/') || idPart.includes('\\')) {
        exitWith(2, ARCHIVE_USAGE);
    }
    const everywhere = listDocuments({ kind });
    const project = resolveProjectName();
    const isInCurrentProject = (document) => document.project === project || document.repositories.includes(project);
    const narrowByState = (candidates) => {
        if (candidates.length <= 1) {
            return candidates;
        }
        const preferred = candidates.filter(document => (isRestoring ? document.isArchived : isActive(document)));
        return preferred.length > 0 ? preferred : candidates;
    };
    const exact = everywhere.filter(document => document.id === idPart);
    let matching;
    if (exact.length === 1) {
        matching = exact;
    }
    else if (exact.length > 1) {
        const exactInProject = exact.filter(isInCurrentProject);
        matching = exactInProject.length === 1 ? exactInProject : exact;
    }
    else {
        const partialInProject = everywhere.filter(document => isInCurrentProject(document) && document.id.includes(idPart));
        matching =
            partialInProject.length > 0
                ? narrowByState(partialInProject)
                : narrowByState(everywhere.filter(document => document.id.includes(idPart)));
    }
    if (matching.length !== 1) {
        exitWith(1, matching.length === 0
            ? `No ${kind} has an id containing ${idPart}.\n`
            : `${idPart} matches ${matching.length} documents. Give more of the id:\n${matching.map(({ path }) => `  ${path}\n`).join('')}`);
    }
    return matching[0];
};
const archiveCommand = async (...archiveArguments) => {
    const { values: { restore: isRestoring = false }, positionals, } = readOptions(archiveArguments, ARCHIVE_OPTIONS, ARCHIVE_USAGE);
    await refresh();
    let document;
    if (positionals.length === 2) {
        document = await findArchiveTargetByKind(positionals[0], positionals[1], isRestoring);
    }
    else if (positionals.length === 1) {
        const [arg] = positionals;
        const refMatch = ARCHIVE_REF_PATTERN.exec(arg.trim());
        if (refMatch !== null) {
            document = await findArchiveTargetByKind(refMatch[1], refMatch[2], isRestoring);
        }
        else {
            const expanded = resolve(arg.replace(/^~(?=\/|$)/, homedir()));
            if (!expanded.endsWith('.md')) {
                exitWith(2, ARCHIVE_USAGE);
            }
            if (statSync(expanded, { throwIfNoEntry: false })?.isFile() !== true) {
                exitWith(1, `${arg} does not exist.\n`);
            }
            const { listDocuments } = await import('./documents.mjs');
            const realTarget = realpathSync(expanded);
            const found = listDocuments().find(listed => {
                try {
                    return realpathSync(listed.path) === realTarget;
                }
                catch {
                    return false;
                }
            });
            if (found === undefined) {
                exitWith(1, `${arg} is not a saved Workdesk document.\n`);
            }
            document = found;
        }
    }
    else {
        exitWith(2, ARCHIVE_USAGE);
    }
    const wantArchived = !isRestoring;
    if (document.isArchived === wantArchived) {
        process.stdout.write(`${wantArchived ? 'Already archived' : 'Already active'}: #${document.kind}:${document.id}\nFile: ${document.path}\n`);
        return;
    }
    const [{ setArchived }, { recordChanges }] = await Promise.all([
        import('./documents.mjs'),
        import('./changes.mjs'),
    ]);
    recordChanges(document);
    const updated = setArchived(document.kind, document.project, document.id, wantArchived);
    if (updated === undefined) {
        exitWith(1, `Could not ${wantArchived ? 'archive' : 'restore'} #${document.kind}:${document.id}.\n`);
    }
    recordChanges(updated);
    const replacedNote = wantArchived && document.replacedBy !== undefined
        ? `Note: this document was already replaced by #${document.kind}:${document.replacedBy}.\n`
        : '';
    process.stdout.write(`${wantArchived ? 'Archived' : 'Restored'} #${updated.kind}:${updated.id}\nFile: ${updated.path}\n${replacedNote}`);
};
const HANDOFF_CHECK_COMMAND_PATTERN = /\bCheck:\s*`[^`\n]+`/i;
const HANDOFF_NEEDS_OPUS_PATTERN = /\bNeeds Opus:/i;
const HANDOFF_LINKED_PLAN_PATTERN = /#plan:\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+/;
const KNOWN_SLASHLESS_FILE_EXTS = new Set([
    'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts',
    'json', 'jsonc', 'md', 'mdx', 'yml', 'yaml', 'toml',
    'sh', 'bash', 'zsh', 'fish', 'py', 'rb', 'go', 'rs',
    'java', 'kt', 'swift', 'c', 'cc', 'cpp', 'h', 'hpp',
    'cs', 'php', 'sql', 'html', 'css', 'scss', 'less',
    'xml', 'svg', 'txt', 'env', 'ini', 'cfg', 'conf', 'lock',
]);
const hasBacktickedFilePath = (textWithoutCheck) => {
    for (const match of textWithoutCheck.matchAll(/`([^`\n\s]+)`/g)) {
        const token = match[1] ?? '';
        if (token === '' ||
            token.startsWith('-') ||
            token.startsWith('/') ||
            token.includes('://') ||
            /^v?\d+(?:\.\d+)+$/i.test(token)) {
            continue;
        }
        const extMatch = /\.([A-Za-z][A-Za-z0-9]{0,7})$/.exec(token);
        if (extMatch?.[1] !== undefined && KNOWN_SLASHLESS_FILE_EXTS.has(extMatch[1].toLowerCase())) {
            return true;
        }
        if (/[/\\]/.test(token) && !token.endsWith('/') && existsSync(join(process.cwd(), token))) {
            return true;
        }
    }
    return false;
};
const countHandoffHaikuReady = (body, isPlanCommandFn) => {
    const start = body.search(/^## Next steps\s*$/m);
    if (start === -1)
        return { ready: 0, open: 0 };
    const after = body.slice(start).replace(/^## Next steps[^\n]*\r?\n?/, '');
    const nextHeading = after.search(/^## /m);
    const section = nextHeading === -1 ? after : after.slice(0, nextHeading);
    if (section.trim() === '')
        return { ready: 0, open: 0 };
    const items = [];
    for (const line of section.split(/\r?\n/)) {
        const topMatch = /^- \[([ xX])\]\s+(.*)$/.exec(line);
        if (topMatch !== null) {
            items.push({ checked: topMatch[1] !== ' ', text: topMatch[2] ?? '' });
        }
        else if (items.length > 0 && (/^\s+/.test(line) || line.trim() === '')) {
            items[items.length - 1].text += `\n${line}`;
        }
    }
    let open = 0;
    let ready = 0;
    for (const item of items) {
        if (item.checked)
            continue;
        open += 1;
        const checkMatch = HANDOFF_CHECK_COMMAND_PATTERN.exec(item.text);
        const checkCmd = checkMatch === null ? undefined : /`([^`\n]+)`/.exec(checkMatch[0])?.[1];
        if (!HANDOFF_NEEDS_OPUS_PATTERN.test(item.text) &&
            !HANDOFF_LINKED_PLAN_PATTERN.test(item.text) &&
            checkCmd !== undefined &&
            isPlanCommandFn(checkCmd) &&
            hasBacktickedFilePath(item.text.replace(/\bCheck:\s*`[^`\n]+`/gi, ''))) {
            ready += 1;
        }
    }
    return { ready, open };
};
const save = async (...saveArguments) => {
    const { values: { replaces, 'keep-checkout': isCheckoutKept, for: ownerName, in: projectDir, 'raw-folder': rawFolderName, 'from-draft': draftPath }, positionals: [layoutFile], } = readOptions(saveArguments, SAVE_OPTIONS, SAVE_USAGE);
    const layout = await readLayoutOrExit('save', layoutFile);
    if (draftPath !== undefined && (projectDir === undefined || rawFolderName !== undefined ||
        realpathSync(layoutFile ?? '') !== realpathSync(join(PLUGIN_DIR, 'layouts', 'plan.json')))) {
        exitWith(2, 'Save a private plan draft with the Workdesk plan layout, --from-draft and --in.\n');
    }
    if (isCheckoutKept && (replaces === undefined || draftPath !== undefined)) {
        exitWith(2, '--keep-checkout needs --replaces <id>, and cannot be used with --from-draft.\n');
    }
    if (projectDir !== undefined) {
        if (statSync(projectDir, { throwIfNoEntry: false })?.isDirectory() !== true) {
            exitWith(2, `--in needs the folder of a repository on this computer. ${projectDir} is not one.\n`);
        }
        process.chdir(projectDir);
        forgetRemovedFolder();
    }
    if (ownerName !== undefined) {
        await requireBelonging(layout);
    }
    const [documentsMod, changesMod, keptFilesMod, movesMod, ownersMod, pluginLayouts] = await Promise.all([
        import('./documents.mjs'),
        import('./changes.mjs'),
        import('./kept-files.mjs'),
        import('./moves.mjs'),
        import('./owners.mjs'),
        readPluginLayouts(),
    ]);
    const readOwnerValue = (written) => {
        if (written.trim().toLowerCase() === ownersMod.NO_OWNER) {
            return ownersMod.NO_OWNER;
        }
        const { owner, problem } = ownersMod.findOwner(written);
        return ownersMod.belongsToValueOf(owner ?? exitWith(1, `${problem}\n`)) ?? ownersMod.NO_OWNER;
    };
    const describeBelonging = (document) => {
        if (!ownersMod.canBelong(layout) || document === undefined) {
            return '';
        }
        const documents = documentsMod.listDocuments();
        const owner = ownersMod.createOwnerLookup(documents).ownerOf(document);
        if (owner !== undefined) {
            return `Belongs to: ${ownersMod.describeOwner(owner)}\n`;
        }
        return ownersMod
            .findOwnersOfNamed(document, documents)
            .map(({ target, owner: likelyOwner }) => `Belongs to no epic or tool, but it names #${target.kind}:${target.id}, which belongs to ${ownersMod.describeOwner(likelyOwner)}. If this is the same work, run: workdesk assign ${document.kind} ${document.id} ${ownersMod.belongsToValueOf(likelyOwner)}\n`)
            .join('');
    };
    const perform = (draft) => {
        if (draft?.completed !== undefined)
            return { saved: draft.completed, details: '' };
        documentsMod.refreshLayouts(pluginLayouts);
        const belongsTo = ownerName === undefined ? undefined : readOwnerValue(ownerName);
        const rawDir = rawFolderName === undefined ? undefined : keptFilesMod.rawDirNamed(rawFolderName);
        const saved = documentsMod.saveDocument(layout, draft === undefined ? readFileSync(0, 'utf8') : draft.markdown, replaces, draft, { isCheckoutKept, belongsTo });
        if (saved.problems.length > 0 || saved.path === undefined || saved.project === undefined || saved.id === undefined) {
            return { saved };
        }
        const rawFolderDir = keptFilesMod.makeRawFolder(layout, saved.path);
        const rawFolderOutput = rawFolderDir === undefined ? '' : `Raw folder: ${rawFolderDir}\n`;
        const keptFiles = keptFilesMod.keepNamedFiles(layout, saved.path, { rawDir });
        const savedDocument = documentsMod.readDocument(layout.kind, saved.project, saved.id);
        if (savedDocument !== undefined) {
            changesMod.recordChanges(savedDocument);
            if (saved.replacedPath !== undefined) {
                movesMod.settleDocument(savedDocument);
                if (savedDocument.replaces !== undefined) {
                    const previousDocument = documentsMod.readDocument(layout.kind, saved.project, savedDocument.replaces);
                    saved.replacedPath = previousDocument?.path ?? saved.replacedPath;
                    if (layout.kind === 'handoff' &&
                        previousDocument !== undefined &&
                        typeof previousDocument.fields.continued_by === 'string' &&
                        previousDocument.fields.continued_by.trim() !== '' &&
                        (savedDocument.fields.continued_by ?? '').trim() === '') {
                        documentsMod.setFrontMatterField(savedDocument.path, 'continued_by', previousDocument.fields.continued_by.trim());
                    }
                }
            }
            if (layout.kind === 'plan') {
                const referencedHandoffs = [
                    ...new Set(Array.from(savedDocument.body.matchAll(/#handoff:(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)/g), match => match[1])),
                ];
                if (referencedHandoffs.length > 0) {
                    const allHandoffs = documentsMod.listDocuments({ kind: 'handoff' });
                    for (const handoffId of referencedHandoffs) {
                        const target = allHandoffs.find(doc => doc.id === handoffId && documentsMod.isActive(doc));
                        if (target === undefined)
                            continue;
                        const existing = (target.fields.continued_by ?? '')
                            .split(',')
                            .map(part => part.trim())
                            .filter(Boolean);
                        if (!existing.includes(savedDocument.id)) {
                            documentsMod.setFrontMatterField(target.path, 'continued_by', [...existing, savedDocument.id].join(', '));
                        }
                    }
                }
            }
        }
        draft?.complete(saved);
        const haikuReadyLine = layout.kind === 'handoff' && savedDocument !== undefined
            ? (() => {
                const counts = countHandoffHaikuReady(savedDocument.body, documentsMod.isPlanCommand);
                return counts.open > 0 ? `Haiku-ready: ${counts.ready}/${counts.open}\n` : '';
            })()
            : '';
        return { saved, details: `${haikuReadyLine}${describeBelonging(savedDocument)}${describeKeptFiles(keptFiles)}${rawFolderOutput}` };
    };
    let result = { saved: { problems: ['nothing saved'] } };
    if (draftPath === undefined) {
        result = perform();
    }
    else {
        try {
            const { withPlanDraft } = await import('./plan-draft.mjs');
            result = withPlanDraft(draftPath, projectDir, replaces, draft => perform(draft));
        }
        catch (error) {
            exitWith(1, `Could not save the plan draft: ${errorMessageOf(error)}\n`);
        }
    }
    const { saved, details = '' } = result;
    if (saved.problems.length > 0 || saved.path === undefined || saved.project === undefined || saved.id === undefined) {
        exitWith(1, `${capitalise(layout.kind)} rejected, nothing was saved. Fix these and save again:\n${listProblems(saved.problems)}\n\nEvery ${layout.kind} must follow this layout:\n\n${documentsMod.renderTemplate(layout)}`);
    }
    const savedPath = saved.path;
    process.stdout.write(`Saved ${layout.kind}: ${savedPath}\n${saved.replacedPath === undefined ? '' : `Replaces: ${saved.replacedPath}\n`}Page: ${baseUrlOf(configuredPort())}/doc/${layout.kind}/${saved.project}/${saved.id}\n${describeWarnings(saved.warnings)}${details}${describeOpening(saveArguments, savedPath)}`);
};
const planDraft = async (...args) => {
    const { values: { in: checkout }, positionals } = readOptions(args, { in: { type: 'string' } }, 'plan-draft takes --in <absolute checkout directory>.\n');
    if (checkout === undefined || positionals.length > 0)
        exitWith(2, 'plan-draft takes --in <absolute checkout directory>.\n');
    try {
        const { allocatePlanDraft } = await import('./plan-draft.mjs');
        process.stdout.write(`Draft: ${allocatePlanDraft(checkout)}\n`);
    }
    catch (error) {
        exitWith(1, `Could not allocate a private plan draft: ${errorMessageOf(error)}\n`);
    }
};
const printTemplate = async (layoutFile) => {
    const { renderTemplate } = await import('./documents.mjs');
    process.stdout.write(renderTemplate(await readLayoutOrExit('template', layoutFile)));
};
const findDocumentForFile = async (kind, documentFile) => {
    const { listDocuments } = await import('./documents.mjs');
    const realPath = realpathSync(documentFile);
    return listDocuments({ kind }).find(listed => realpathSync(listed.path) === realPath);
};
const check = async (...checkArguments) => {
    const [layoutFile, documentFile] = withoutOpenFlag(checkArguments);
    const layout = await readLayoutOrExit('check', layoutFile);
    if (documentFile === undefined || !existsSync(documentFile)) {
        exitWith(2, `check needs a saved file to check. ${documentFile ?? 'None was named'} is not one.\n`);
    }
    const { attachScreenshotsToDocument, documentProgress, findProblemsInFile, findWarningsInFile, finishCheckedFile, formatPlanChecks, resolveRepoIdentity, revisionOf, } = await import('./documents.mjs');
    const problems = findProblemsInFile(layout, documentFile);
    if (problems.length > 0) {
        exitWith(1, `${documentFile} does not follow the ${layout.kind} layout. Fix these in the file:\n${listProblems(problems)}\n`);
    }
    const warnings = findWarningsInFile(layout, documentFile);
    finishCheckedFile(layout, documentFile);
    const rawFolderOutput = await describeRawFolder(layout, documentFile);
    const { keepNamedFiles } = await import('./kept-files.mjs');
    const keptFiles = keepNamedFiles(layout, documentFile);
    let checkedDocument = await findDocumentForFile(layout.kind, documentFile);
    let attachedScreenshotLines = '';
    if (checkedDocument !== undefined &&
        (layout.kind === 'plan' || layout.kind === 'handoff') &&
        (checkedDocument.fields.repo === undefined || checkedDocument.fields.repo === resolveRepoIdentity())) {
        const topLevel = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
        if (topLevel.status === 0 && topLevel.stdout.trim() !== '') {
            const realGitRoot = realpathSync(topLevel.stdout.trim());
            const { computeWorkingTreeHash, findUnattachedLedgerScreenshots, readCheckLedger } = await import('./check-runner.mjs');
            if (readCheckLedger(documentFile) !== undefined) {
                try {
                    const { treeHash } = computeWorkingTreeHash(realGitRoot);
                    const unattached = findUnattachedLedgerScreenshots(documentFile, checkedDocument, treeHash);
                    if (unattached.length > 0) {
                        const attachedRes = attachScreenshotsToDocument(layout, documentFile, unattached.map(item => ({
                            path: item.path,
                            alt: item.label,
                            ...(item.step === undefined ? { section: item.section } : { step: item.step }),
                        })));
                        if (attachedRes.attached.length > 0) {
                            checkedDocument = await findDocumentForFile(layout.kind, documentFile);
                            attachedScreenshotLines = attachedRes.attached
                                .map(entry => entry.step === undefined
                                ? `Attached screenshot (## ${entry.section}): ${entry.savedPath}\n`
                                : `Attached screenshot (step ${entry.step}): ${entry.savedPath}\n`)
                                .join('');
                        }
                    }
                }
                catch {
                    // Best effort when check ledger or git state is unavailable
                }
            }
        }
    }
    if (checkedDocument !== undefined) {
        const { recordChanges } = await import('./changes.mjs');
        recordChanges(checkedDocument);
    }
    const progress = checkedDocument === undefined ? undefined : documentProgress(checkedDocument);
    const progressLine = progress === undefined ? '' : `Progress: ${progress.done}/${progress.total}\n`;
    const revisionLine = layout.kind === 'plan' ? `Revision: ${revisionOf(documentFile)}\n` : '';
    const requiredChecksBlock = layout.kind === 'plan' && checkedDocument !== undefined ? formatPlanChecks(checkedDocument) : '';
    process.stdout.write(`${documentFile} follows the ${layout.kind} layout.\n${progressLine}${revisionLine}${attachedScreenshotLines}${requiredChecksBlock}${describeWarnings(warnings)}${describeKeptFiles(keptFiles)}${rawFolderOutput}${describeOpening(checkArguments, documentFile)}`);
};
const shellSingleQuote = (value) => `'${value.replace(/'/g, "'\\''")}'`;
const tickCommand = async (...tickArguments) => {
    const { values: { undo: isUndoing = false, force = false, manual, 'require-receipt': requireReceipt = false, screenshot: screenshotArgs = [], }, positionals: [target, ...stepArgs], } = readOptions(tickArguments, TICK_OPTIONS, TICK_USAGE);
    if (target === undefined || stepArgs.length === 0 || !stepArgs.every(arg => POSITIVE_INT_PATTERN.test(arg.trim()))) {
        exitWith(2, TICK_USAGE);
    }
    if (isUndoing && (manual !== undefined || requireReceipt || screenshotArgs.length > 0)) {
        exitWith(2, TICK_USAGE);
    }
    await refresh();
    const [{ IMAGE_CONTENT_TYPES, allKinds, attachScreenshotsToDocument, documentProgress, extractPlanChecks, isActive, listDocuments, readDocument, resolveRepoIdentity, revisionOf, setStepsDone, }, { recordChanges },] = await Promise.all([
        import('./documents.mjs'),
        import('./changes.mjs'),
    ]);
    let document;
    const trimmedTarget = target.trim();
    const refMatch = ARCHIVE_REF_PATTERN.exec(trimmedTarget);
    if (refMatch !== null) {
        document = await findArchiveTargetByKind(refMatch[1], refMatch[2], false);
    }
    else {
        const expanded = resolve(trimmedTarget.replace(/^~(?=\/|$)/, homedir()));
        if (!expanded.endsWith('.md')) {
            exitWith(2, TICK_USAGE);
        }
        const dirStats = lstatSync(dirname(expanded), { throwIfNoEntry: false });
        const fileStats = lstatSync(expanded, { throwIfNoEntry: false });
        if (dirStats?.isDirectory() !== true || fileStats?.isFile() !== true) {
            exitWith(1, `${target} is not a plain saved Workdesk document file.\n`);
        }
        const realTarget = realpathSync(expanded);
        const found = listDocuments().find(listed => {
            try {
                return realpathSync(listed.path) === realTarget;
            }
            catch {
                return false;
            }
        });
        if (found === undefined) {
            exitWith(1, `${target} is not a saved Workdesk document.\n`);
        }
        document = found;
    }
    if (!isActive(document)) {
        exitWith(1, 'Cannot tick an archived or replaced document.\n');
    }
    if (document.fields.repo !== undefined && document.fields.repo !== resolveRepoIdentity()) {
        exitWith(1, 'That document belongs to a different repository.\n');
    }
    const stepNumbers = stepArgs.map(arg => Number(arg.trim()));
    const uniqueStepNumbers = [...new Set(stepNumbers)];
    if (screenshotArgs.length > 0 && uniqueStepNumbers.length > 1) {
        exitWith(2, '--screenshot can only be used when ticking a single step.\n');
    }
    for (const rawShot of screenshotArgs) {
        const resolvedShot = resolve(rawShot.trim().replace(/^~(?=\/|$)/, homedir()));
        const shotStats = lstatSync(resolvedShot, { throwIfNoEntry: false });
        const ext = resolvedShot.includes('.') ? `.${resolvedShot.split('.').at(-1).toLowerCase()}` : '';
        if (shotStats === undefined ||
            !shotStats.isFile() ||
            shotStats.size === 0 ||
            shotStats.size > 16 * 1024 * 1024 ||
            !Object.hasOwn(IMAGE_CONTENT_TYPES, ext)) {
            exitWith(1, `--screenshot must name a readable image file (${Object.keys(IMAGE_CONTENT_TYPES).join(', ')}): ${rawShot}\n`);
        }
    }
    let realGitRoot;
    let currentTreeHash;
    if (!isUndoing) {
        const topLevel = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
        if (topLevel.status === 0 && topLevel.stdout.trim() !== '') {
            realGitRoot = realpathSync(topLevel.stdout.trim());
        }
    }
    const planChecks = document.kind === 'plan' ? extractPlanChecks(document) : undefined;
    if (!isUndoing && requireReceipt && !force && manual === undefined) {
        if (realGitRoot === undefined) {
            exitWith(1, 'Cannot verify check receipt outside a Git checkout (use --manual "<reason>" or --force).\n');
        }
        const { computeWorkingTreeHash, findPassingReceipt } = await import('./check-runner.mjs');
        currentTreeHash = computeWorkingTreeHash(realGitRoot).treeHash;
        for (const stepNumber of uniqueStepNumbers) {
            const stepCommands = (planChecks?.commands ?? []).filter(entry => entry.sources.includes(`Step ${stepNumber}`));
            for (const entry of stepCommands) {
                if (findPassingReceipt(document.path, entry.command, currentTreeHash) === undefined) {
                    exitWith(1, `Step ${stepNumber} has no passing run-check receipt on the current working tree for \`${entry.command}\`. Run \`workdesk run-check "${document.path}" --step ${stepNumber} --command ${shellSingleQuote(entry.command)}\` first.\n`);
                }
            }
        }
    }
    if (!isUndoing && manual !== undefined && manual.trim() !== '' && realGitRoot !== undefined) {
        const { recordManualCheckReceipt } = await import('./check-runner.mjs');
        for (const stepNumber of uniqueStepNumbers) {
            recordManualCheckReceipt(document.path, realGitRoot, stepNumber, manual);
        }
    }
    recordChanges(document);
    const kinds = allKinds();
    const result = setStepsDone(document.kind, document.project, document.id, stepNumbers, !isUndoing, kinds, { force });
    if ('error' in result) {
        exitWith(1, `${result.error}\n`);
    }
    let updated = result.document;
    const { warnings } = result;
    let attachedScreenshotLines = '';
    if (!isUndoing && (updated.kind === 'plan' || updated.kind === 'handoff')) {
        const attachments = [];
        for (const shotPath of screenshotArgs) {
            attachments.push({ path: shotPath, step: uniqueStepNumbers[0] });
        }
        const { computeWorkingTreeHash, passingScreenshotsForStep, readCheckLedger, stepHasNoScreenshotNote } = await import('./check-runner.mjs');
        if (readCheckLedger(updated.path) !== undefined) {
            if (currentTreeHash === undefined && realGitRoot !== undefined) {
                try {
                    currentTreeHash = computeWorkingTreeHash(realGitRoot).treeHash;
                }
                catch {
                    // Best effort when git tree hash is unavailable
                }
            }
            for (const stepNumber of uniqueStepNumbers) {
                if (screenshotArgs.length === 0 && stepHasNoScreenshotNote(updated, stepNumber)) {
                    continue;
                }
                const stepCommands = (planChecks?.commands ?? [])
                    .filter(entry => entry.sources.includes(`Step ${stepNumber}`))
                    .map(entry => entry.command);
                const ledgerShots = passingScreenshotsForStep(updated.path, stepNumber, stepCommands, currentTreeHash);
                for (const shot of ledgerShots) {
                    attachments.push({ path: shot.path, alt: shot.label, step: stepNumber });
                }
            }
        }
        if (attachments.length > 0) {
            const docLayout = kinds[updated.kind];
            if (docLayout !== undefined) {
                const attachedRes = attachScreenshotsToDocument(docLayout, updated.path, attachments);
                if (attachedRes.problems.length > 0 && screenshotArgs.length > 0) {
                    exitWith(1, `${attachedRes.problems.join('\n')}\n`);
                }
                if (attachedRes.attached.length > 0) {
                    updated = readDocument(updated.kind, updated.project, updated.id, kinds) ?? updated;
                    attachedScreenshotLines = attachedRes.attached
                        .map(entry => `Attached screenshot (step ${entry.step ?? uniqueStepNumbers[0]}): ${entry.savedPath}\n`)
                        .join('');
                }
            }
        }
    }
    recordChanges(updated);
    if (!isUndoing && realGitRoot !== undefined && result.changed.length > 0) {
        const { recordStepCheckpoint } = await import('./check-runner.mjs');
        recordStepCheckpoint(updated.path, realGitRoot, Math.max(...result.changed));
    }
    const progress = documentProgress(updated);
    const progressText = progress === undefined ? '' : ` [${progress.done}/${progress.total}]`;
    const progressLine = progress === undefined ? '' : `Progress: ${progress.done}/${progress.total}\n`;
    const revisionLine = updated.kind === 'plan' ? `Revision: ${revisionOf(updated.path)}\n` : '';
    const verb = isUndoing ? 'Unticked' : 'Ticked';
    const label = stepNumbers.length === 1 ? `step ${stepNumbers[0]}` : `steps ${uniqueStepNumbers.join(', ')}`;
    const warningLines = warnings.map(warning => `Warning: ${warning}\n`).join('');
    process.stdout.write(`${verb} ${label} in #${updated.kind}:${updated.id}${progressText}\nFile: ${updated.path}\n${progressLine}${revisionLine}${attachedScreenshotLines}${warningLines}`);
};
const runCheckCommand = async (...rawArgs) => {
    const sepIndex = rawArgs.indexOf('--');
    const flagArgs = sepIndex === -1 ? rawArgs : rawArgs.slice(0, sepIndex);
    const cmdArgs = sepIndex === -1 ? [] : rawArgs.slice(sepIndex + 1);
    const { values: { step: stepRaw, red = false, command }, positionals: [file, ...extra], } = readOptions(flagArgs, RUN_CHECK_OPTIONS, RUN_CHECK_USAGE);
    if (file === undefined ||
        extra.length > 0 ||
        (command === undefined && cmdArgs.length === 0) ||
        (command !== undefined && cmdArgs.length > 0)) {
        exitWith(2, RUN_CHECK_USAGE);
    }
    let step;
    if (stepRaw !== undefined) {
        if (!POSITIVE_INT_PATTERN.test(stepRaw.trim())) {
            exitWith(2, RUN_CHECK_USAGE);
        }
        step = Number(stepRaw.trim());
    }
    try {
        const { runCheck } = await import('./check-runner.mjs');
        const { receipt, summary } = runCheck({ file, step, red, command, commandArgs: cmdArgs });
        process.stdout.write(summary);
        if (receipt.exitCode !== 0) {
            process.exitCode = receipt.exitCode;
        }
    }
    catch (error) {
        exitWith(2, `${errorMessageOf(error)}\n`);
    }
};
const findLayoutsToTidy = async () => {
    const { allKinds } = await import('./documents.mjs');
    const pluginLayouts = await readPluginLayouts();
    const pluginKinds = new Set(pluginLayouts.map(layout => layout.kind));
    const otherLayouts = Object.entries(allKinds())
        .filter(([kind, layout]) => !pluginKinds.has(kind) && layout.sections !== undefined)
        .map(([, layout]) => layout);
    return [...pluginLayouts, ...otherLayouts];
};
const keepFilesOfSaved = async () => {
    const [{ keepFilesOfSavedDocuments }, { restoreLostFiles }, layouts] = await Promise.all([
        import('./kept-files.mjs'),
        import('./lost-files.mjs'),
        readPluginLayouts(),
    ]);
    const results = [...restoreLostFiles(layouts), ...keepFilesOfSavedDocuments(layouts)];
    process.stdout.write(results
        .filter(({ kept, failed }) => kept.length + failed.length > 0)
        .map(result => `${result.path}\n${describeKeptFiles(result).replace(/^/gm, '  ').trimEnd()}\n`)
        .join(''));
};
const describeMadeFrom = (documents) => documents.length === 0 ? '' : `  (${documents.map(({ kind, id }) => `#${kind}:${id}`).join(', ')})`;
const printRawFolders = async (...rawArguments) => {
    if (rawArguments.length > 0) {
        exitWith(2, RAW_USAGE);
    }
    await refresh();
    await keepFilesOfSaved();
    const { describeRawFolders } = await import('./kept-files.mjs');
    const { folders, missing } = describeRawFolders(await readPluginLayouts(), resolveProjectName());
    process.stdout.write(folders
        .map(({ folderDir, owner, files }) => {
        const name = owner === undefined ? 'Raw folder for everything else' : `Raw folder of ${owner.title}, #${owner.kind}:${owner.id}`;
        const lines = files.map(({ state, path, documents }) => `  ${state}  ${path}${describeMadeFrom(documents)}\n`);
        return `${name}: ${folderDir}\n${lines.length === 0 ? '  empty\n' : lines.join('')}`;
    })
        .join(''));
    if (missing.length > 0) {
        process.stdout.write(`Files that are no longer where a document says:\n${missing
            .map(({ path, document }) => `  missing  ${path}${describeMadeFrom([document])}\n`)
            .join('')}`);
    }
};
const listPaths = (paths) => paths.map(path => `  ${path}\n`).join('');
const describePlaces = (heading, paths) => {
    const left = paths.length - MAX_PLACES_LISTED;
    return paths.length === 0
        ? ''
        : `${heading}\n${listPaths(paths.slice(0, MAX_PLACES_LISTED))}${left > 0 ? `  and ${left} more\n` : ''}`;
};
const readScopeOrExit = async (written) => {
    if (written === undefined) {
        return {};
    }
    const { kindNamed } = await import('./organise.mjs');
    const kind = kindNamed(written);
    if (kind !== undefined) {
        return { kind };
    }
    const folder = resolve(written.replace(/^~(?=\/|$)/, homedir()));
    if (statSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true) {
        exitWith(2, `${written} is not a kind of document or a folder.\n${ORGANISE_USAGE}`);
    }
    const { allKinds, workdeskRootDir } = await import('./documents.mjs');
    const ownDirs = [workdeskRootDir(), ...Object.values(allKinds()).flatMap(details => details.legacyDirs())];
    if (ownDirs.some(dir => folder === dir || folder.startsWith(`${dir}/`))) {
        exitWith(2, `${folder} is part of Workdesk already. Run workdesk organise without a folder, or with a kind.\n`);
    }
    return { folder };
};
const organiseCommand = async (...organiseArguments) => {
    const { values: { full: isFull = false, revision, certain: isOnlyCertain = false, kind, raw: isRaw = false }, positionals, } = readOptions(organiseArguments, ORGANISE_OPTIONS, ORGANISE_USAGE);
    const word = ORGANISE_WORDS.includes(positionals[0]) ? positionals[0] : undefined;
    const rest = word === undefined ? positionals : positionals.slice(1);
    const isApplying = word === 'apply';
    const isListing = word === undefined;
    const isUsedWrongly = isApplying !== (revision !== undefined) ||
        (isOnlyCertain && !isApplying) ||
        (isFull && !isListing) ||
        ((kind !== undefined || isRaw) && word !== 'set') ||
        (word === 'undo' && rest.length > 0) ||
        (word === 'set' && rest.length < 2) ||
        (word === 'asked' && rest.length !== 2) ||
        ((isListing || isApplying) && rest.length > 1);
    if (isUsedWrongly) {
        exitWith(2, ORGANISE_USAGE);
    }
    await refresh();
    const [{ organise, planOrganising, rememberAsked, rememberPlaces, undoOrganising }, { describeApplied, describePlan, describeUndone }] = await Promise.all([import('./organise.mjs'), import('./organise-report.mjs')]);
    if (word === 'set') {
        const placeArg = rest.at(-1);
        const { problem, place, paths } = rememberPlaces(rest.slice(0, -1), placeArg, { kind, isRaw });
        if (problem !== undefined) {
            exitWith(1, `${problem}\n`);
        }
        process.stdout.write(`Remembered ${place} for:\n${listPaths(paths)}Nothing was moved. workdesk organise lists what moves now.\n`);
        return;
    }
    if (word === 'asked') {
        const { problem, owner } = rememberAsked(rest[0], rest[1]);
        if (problem !== undefined) {
            exitWith(1, `${problem}\n`);
        }
        const { describeOwner } = await import('./owners.mjs');
        process.stdout.write(`The documents of ${rest[1]} are not asked about again for ${describeOwner(owner)}.\n`);
        return;
    }
    if (word === 'undo') {
        const undone = undoOrganising();
        if (undone.problem !== undefined) {
            exitWith(1, `${undone.problem}\n`);
        }
        process.stdout.write(describeUndone(undone));
        process.exitCode = undone.failed.length > 0 ? 1 : 0;
        return;
    }
    const scope = await readScopeOrExit(rest[0]);
    if (isListing) {
        process.stdout.write(describePlan(planOrganising(scope), { isFull, scope: rest.length === 0 ? '' : ` ${quoteForShell(scope.folder ?? scope.kind ?? '')}` }));
        return;
    }
    const applied = organise({ ...scope, revision: revision, isOnlyCertain });
    if (applied.problem !== undefined) {
        exitWith(1, `${applied.problem}\n`);
    }
    process.stdout.write(describeApplied(applied));
    process.exitCode = applied.failed.length > 0 ? 1 : 0;
};
const tidy = async () => {
    await refresh();
    await keepFilesOfSaved();
    const [{ knownMultiSegmentProjectNames, listDocuments, readStore, tidyDocuments }, { createMisplacedCheck, listUnsorted }] = await Promise.all([import('./documents.mjs'), import('./organise.mjs')]);
    const store = readStore();
    const allDocs = listDocuments({ store });
    const projectNames = knownMultiSegmentProjectNames(allDocs);
    const results = (await findLayoutsToTidy()).flatMap(layout => tidyDocuments(layout, { projectNames, documents: allDocs }));
    const changed = results.filter(result => result.isChanged);
    const broken = results.filter(result => result.problems.length > 0);
    if (changed.length > 0) {
        process.stdout.write(`Tidied ${changed.length} document${changed.length === 1 ? '' : 's'}:\n${listPaths(changed.map(result => result.path))}`);
    }
    const { isMisplaced } = createMisplacedCheck(allDocs);
    process.stdout.write(`${describePlaces(MISPLACED_HEADING, allDocs.filter(isMisplaced).map(({ path }) => path))}${describePlaces(UNSORTED_HEADING, listUnsorted(store).map(({ path }) => path))}`);
    if (broken.length > 0) {
        exitWith(1, `These do not follow their layout yet. Fix them by hand:\n${broken
            .map(result => `${result.path}\n${result.problems.map(problem => `  - ${problem}`).join('\n')}\n`)
            .join('')}`);
    }
    if (changed.length === 0) {
        process.stdout.write('Every document already follows its layout.\n');
    }
};
const listPlaces = (places) => places.map(({ path, lineNumber, line }) => `${path}:${lineNumber}: ${line.trim()}\n`).join('');
const sampleOf = (line, name) => {
    const text = line.trim();
    const start = Math.max(0, text.indexOf(name) - MAX_SAMPLE_LENGTH / 2);
    return text.slice(start, start + MAX_SAMPLE_LENGTH);
};
const names = async (...namesArguments) => {
    const [name, words, ...unexpectedArguments] = namesArguments.map(argument => argument.trim());
    if (unexpectedArguments.length > 0 || name === '' || words === '') {
        exitWith(2, NAMES_USAGE);
    }
    await refresh();
    const [layouts, { findName, findPossibleNames, replaceName }] = await Promise.all([
        readPluginLayouts(),
        import('./people.mjs'),
    ]);
    if (name === undefined) {
        const [{ listDocuments }, { recordChanges }] = await Promise.all([
            import('./documents.mjs'),
            import('./changes.mjs'),
        ]);
        listDocuments().forEach(recordChanges);
        const possibleNames = findPossibleNames(layouts);
        process.stdout.write(possibleNames.length === 0
            ? 'No saved document holds a word that may be a name.\n'
            : possibleNames.map(({ name: found, count, line }) => `${found}  (${count})  ${sampleOf(line, found)}\n`).join(''));
        return;
    }
    if (words === undefined) {
        process.stdout.write(listPlaces(findName(layouts, name)) || `No saved document names ${name}.\n`);
        return;
    }
    const { changed, left, namedInFileName } = replaceName(layouts, name, words);
    process.stdout.write([
        changed.length === 0 ? `Nothing was changed.\n` : `Changed:\n${listPlaces(changed)}`,
        left.length === 0 ? '' : `Left as written, in code, in a link or where it may be an ordinary word:\n${listPlaces(left)}`,
        namedInFileName.length === 0
            ? ''
            : `Still in the name of a file, which links to it use:\n${namedInFileName.map(path => `${path}\n`).join('')}`,
    ].join(''));
};
const printKinds = async () => {
    const { allKinds } = await import('./documents.mjs');
    process.stdout.write(Object.keys(allKinds())
        .map(kind => `${kind}\n`)
        .join(''));
};
const pickNewestUnfinished = async (documents) => {
    const { allKinds, documentProgress, isActive } = await import('./documents.mjs');
    const kinds = allKinds();
    const isUnfinished = (document) => {
        const progress = documentProgress(document, kinds);
        return isActive(document) && (progress === undefined || progress.done < progress.total);
    };
    const picked = documents.find(isUnfinished) ?? documents.find(isActive);
    return picked === undefined ? [] : [picked];
};
const show = async (...showArguments) => {
    const { allKinds, documentProgress, findReferencedDocument, firstUntickedStepOf, formatPlanChecks, isKind, isPlanCommand, listDocuments, listSavedImages, projectDocumentStep, resolveRepoIdentity, splitByProject, verifiedCommitOf, } = await import('./documents.mjs');
    const showUsage = `show takes a kind (${Object.keys(allKinds()).join(', ')}), then part of an id to pick one that is not the newest, and optional --step <N>, --next or --checks.\n`;
    const { values: { step: stepOption, next: isNextOnly = false, checks: isChecksOnly = false }, positionals: [kind, rawIdPart = '', ...unexpectedArguments], } = readOptions(showArguments, SHOW_OPTIONS, showUsage);
    const idPart = kind ? rawIdPart.replace(new RegExp(`^#?${kind}:`), '') : rawIdPart;
    await refresh();
    if (!isKind(kind) || unexpectedArguments.length > 0) {
        exitWith(2, showUsage);
    }
    if (isChecksOnly && kind !== 'plan') {
        exitWith(2, '--checks only applies to plans.\n');
    }
    if (isChecksOnly && (stepOption !== undefined || isNextOnly)) {
        exitWith(2, '--checks cannot be combined with --step or --next.\n');
    }
    if (isNextOnly && stepOption !== undefined) {
        exitWith(2, '--next cannot be combined with --step.\n');
    }
    let stepNumber;
    if (stepOption !== undefined) {
        const trimmedStep = stepOption.trim();
        if (!POSITIVE_INT_PATTERN.test(trimmedStep)) {
            exitWith(2, '--step takes a positive integer.\n');
        }
        stepNumber = Number(trimmedStep);
    }
    const project = resolveProjectName();
    const ofProject = listDocuments({ kind, project });
    const elsewhere = ofProject.some(document => document.id.includes(idPart))
        ? undefined
        : findReferencedDocument(kind, project, idPart);
    const documents = elsewhere === undefined ? ofProject : listDocuments({ kind, project: elsewhere.project });
    const namedExactly = documents.filter(document => document.id === idPart);
    const { ofProject: ownDocuments, ofEveryProject } = splitByProject(documents, project);
    const matching = idPart === '' ? await pickNewestUnfinished([...ownDocuments, ...ofEveryProject]) : namedExactly.length === 1 ? namedExactly : documents.filter(document => document.id.includes(idPart));
    if (documents.length === 0) {
        exitWith(1, `No ${kind} is saved for ${project}.\n`);
    }
    if (matching.length === 0 && idPart === '') {
        exitWith(1, `Every ${kind} of ${project} is archived. workdesk list ${kind} --history prints them, and workdesk archive --restore or the web app can restore one.\n`);
    }
    if (matching.length === 0) {
        exitWith(1, `No ${kind} of ${project} has an id containing ${idPart}. The list command prints the files.\n`);
    }
    if (matching.length > 1) {
        exitWith(1, `${idPart} matches ${matching.length} ${kind}s. Give more of the id:\n${matching.map(document => `  ${document.id}\n`).join('')}`);
    }
    const [document] = matching;
    const { path, replacedBy, isArchived, fields } = document;
    const everywhere = listDocuments();
    const [{ createOwnerLookup, describeOwner }, { createMisplacedCheck }] = await Promise.all([
        import('./owners.mjs'),
        import('./organise.mjs'),
    ]);
    const owner = createOwnerLookup(everywhere).ownerOf(document);
    const kinds = allKinds();
    const { isMisplaced, pathOf } = createMisplacedCheck(everywhere, kinds);
    const misplacedLine = isMisplaced(document)
        ? `Misplaced: this belongs at ${pathOf(document)}. Type /workdesk:organise to move it.\n`
        : '';
    const fileText = readFileSync(path, 'utf8');
    let bodyToPrint = fileText;
    const effectiveStepNumber = stepNumber !== undefined ? stepNumber : isNextOnly ? firstUntickedStepOf(document, kinds[kind]) : undefined;
    if (effectiveStepNumber !== undefined) {
        const projected = projectDocumentStep(fileText, kinds[kind], document, effectiveStepNumber);
        if (projected.error !== undefined) {
            exitWith(2, `${projected.error}\n`);
        }
        bodyToPrint = projected.text ?? fileText;
    }
    const imagePaths = new Set(document.sections.flatMap(section => listSavedImages(document, section.body)).map(image => image.path));
    const currentRepo = fields.repo === undefined ? undefined : resolveRepoIdentity();
    const repoMismatch = fields.repo !== undefined && fields.repo !== currentRepo
        ? `Repo mismatch: saved in ${fields.repo}, current checkout is ${currentRepo}\n`
        : '';
    const progress = kind === 'plan' ? documentProgress(document, kinds) : undefined;
    const verifiedCommit = verifiedCommitOf(document);
    const verificationLine = progress !== undefined && progress.done === progress.total && progress.total > 0
        ? verifiedCommit
            ? `Verified: ${verifiedCommit}\n`
            : 'Verification: pending\n'
        : '';
    const revisionLine = kind === 'plan' ? `Revision: ${createHash('sha256').update(fileText).digest('hex').slice(0, 16)}\n` : '';
    if (isChecksOnly) {
        const progressLine = progress === undefined ? '' : `Progress: ${progress.done}/${progress.total}\n`;
        const requiredChecksBlock = formatPlanChecks(document);
        let screenshotStatusLines = '';
        if (repoMismatch === '') {
            const topLevel = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
            const realGitRoot = topLevel.status === 0 && topLevel.stdout.trim() !== '' ? realpathSync(topLevel.stdout.trim()) : undefined;
            const { inspectPlanScreenshotStatus } = await import('./check-runner.mjs');
            const status = inspectPlanScreenshotStatus(document, realGitRoot);
            if (status.uncopiedImages.length > 0) {
                screenshotStatusLines += `Uncopied screenshots: ${status.uncopiedImages.length}\n`;
            }
            if (status.unattachedLedger.length > 0) {
                screenshotStatusLines += `Unattached screenshots: ${status.unattachedLedger.length}\n`;
            }
            if (status.missingRequiredScreenshots &&
                progress !== undefined &&
                progress.done === progress.total &&
                progress.total > 0) {
                screenshotStatusLines += 'Missing screenshots: yes\n';
            }
        }
        process.stdout.write(`File: ${path}\n${replacedBy === undefined ? '' : `Replaced by: #${kind}:${replacedBy}\n`}${isArchived ? `Archived: ${fields.archived}\n` : ''}${repoMismatch}${progressLine}${verificationLine}${revisionLine}${screenshotStatusLines}${requiredChecksBlock}`);
        return;
    }
    let continuedByLine = '';
    if (kind === 'handoff' && typeof fields.continued_by === 'string' && fields.continued_by.trim() !== '') {
        const planById = new Map(everywhere.filter(doc => doc.kind === 'plan').map(doc => [doc.id, doc]));
        const resolvedPlans = [];
        for (const rawId of fields.continued_by.split(',').map(part => part.trim()).filter(Boolean)) {
            let current = planById.get(rawId);
            const visited = new Set();
            while (current !== undefined && current.replacedBy !== undefined && !visited.has(current.id)) {
                visited.add(current.id);
                current = planById.get(current.replacedBy);
            }
            if (current !== undefined && !current.isArchived && current.replacedBy === undefined && !resolvedPlans.includes(current.id)) {
                resolvedPlans.push(current.id);
            }
        }
        if (resolvedPlans.length > 0) {
            continuedByLine = `Continued by: ${resolvedPlans.map(id => `#plan:${id}`).join(', ')} (run /workdesk:build ${resolvedPlans[0]})\n`;
        }
    }
    const haikuReadyLine = kind === 'handoff'
        ? (() => {
            const counts = countHandoffHaikuReady(document.body, isPlanCommand);
            return counts.open > 0 ? `Haiku-ready: ${counts.ready}/${counts.open}\n` : '';
        })()
        : '';
    let ledgerLine = '';
    if (kind === 'plan' || kind === 'handoff') {
        const { checkLedgerDirOf, readCheckLedger } = await import('./check-runner.mjs');
        const ledger = readCheckLedger(path);
        if (ledger !== undefined && ledger.receipts.length > 0) {
            ledgerLine = `Check ledger: ${checkLedgerDirOf(path)} (${ledger.receipts.length} receipt${ledger.receipts.length === 1 ? '' : 's'})\n`;
        }
    }
    process.stdout.write(`File: ${path}\n${misplacedLine}${replacedBy === undefined ? '' : `Replaced by: #${kind}:${replacedBy}\n`}${isArchived ? `Archived: ${fields.archived}\n` : ''}${continuedByLine}${haikuReadyLine}${ledgerLine}${owner === undefined ? '' : `Belongs to: ${describeOwner(owner)}\n`}${fields.repo === undefined ? '' : `Repo: ${fields.repo}\n`}${repoMismatch}${verificationLine}${revisionLine}${[...imagePaths].map(imagePath => `Image: ${imagePath}\n`).join('')}\n${bodyToPrint}`);
};
const searchCommand = async (...searchArguments) => {
    const { values: { kind, archived = false }, positionals, } = readOptions(searchArguments, SEARCH_OPTIONS, SEARCH_USAGE);
    const query = positionals.join(' ').trim();
    if (query === '' || (kind !== undefined && !SAFE_KIND_PATTERN.test(kind))) {
        exitWith(2, SEARCH_USAGE);
    }
    await refresh();
    const { isKind } = await import('./documents.mjs');
    if (kind !== undefined && !isKind(kind)) {
        process.stdout.write(`No documents match "${query}".\n`);
        return;
    }
    const { searchDocuments } = await import('./api.mjs');
    const { results } = searchDocuments(query, { includeArchived: archived, kind });
    process.stdout.write(results.length === 0
        ? `No documents match "${query}".\n`
        : results.map(result => `#${result.kind}:${result.id}  ${result.title}  — ${result.snippet}\n`).join(''));
};
const list = async (...listArguments) => {
    const { values: { all: isAll = false, for: ownerName, fast: isFast = false, history: isWithHistory = false, since }, positionals: [kind, ...unexpectedArguments], } = readOptions(listArguments, LIST_OPTIONS, LIST_USAGE);
    if (!isFast) {
        await refresh();
    }
    const { allKinds, documentProgress, isActive, isKind, listDocuments, readStore, splitByProject } = await import('./documents.mjs');
    if (unexpectedArguments.length > 0 || (since !== undefined && !DAY_PATTERN.test(since))) {
        exitWith(2, LIST_USAGE);
    }
    if (kind !== undefined && !isKind(kind)) {
        exitWith(2, `list takes one of: ${Object.keys(allKinds()).join(', ')}.\n`);
    }
    const kinds = allKinds();
    const isEveryProject = isAll || ownerName !== undefined;
    const project = isEveryProject ? undefined : resolveProjectName();
    const store = readStore(kinds);
    const everywhere = listDocuments({ store });
    const wantedOwner = ownerName === undefined ? undefined : await readOwnerOrExit(ownerName);
    const { createOwnerLookup, findRelatedDocuments } = await import('./owners.mjs');
    const { ownerOf } = createOwnerLookup(everywhere);
    const saved = listDocuments({ kind, project, store }).filter(document => ownerName === undefined || ownerOf(document)?.path === wantedOwner?.path);
    if (!isFast) {
        const { recordChanges } = await import('./changes.mjs');
        saved.forEach(recordChanges);
    }
    const isWanted = (document) => (isWithHistory || isActive(document)) &&
        (since === undefined || (DATED_ID_PATTERN.test(document.id) && document.id >= since));
    const documents = saved.filter(isWanted);
    const related = project === undefined
        ? []
        : findRelatedDocuments(project, new Set(saved.map(({ path }) => path)), kind, everywhere).filter(isWanted);
    const describeListed = (document) => {
        const progress = documentProgress(document, kinds);
        return `${document.kind}  ${document.path}  ${document.title}${progress === undefined ? '' : `  [${progress.done}/${progress.total}]`}${document.replacedBy === undefined ? '' : `  (replaced by ${document.replacedBy})`}${document.isArchived ? '  (archived)' : ''}\n`;
    };
    const { ofProject, ofEveryProject } = project === undefined ? { ofProject: documents, ofEveryProject: [] } : splitByProject(documents, project);
    process.stdout.write(documents.length + related.length === 0
        ? `No documents saved${project === undefined ? '' : ` for ${project}`}${since === undefined ? '' : ` since ${since}`}.\n`
        : [
            ...ofProject.map(describeListed),
            ...(related.length === 0 ? [] : [`${RELATED_HEADING}\n`]),
            ...related.map(describeListed),
            ...(ofEveryProject.length === 0 ? [] : [`${EVERY_PROJECT_HEADING}\n`]),
            ...ofEveryProject.map(describeListed),
        ].join(''));
    if (!isFast) {
        const { createMisplacedCheck, listUnsorted } = await import('./organise.mjs');
        const { isMisplaced } = createMisplacedCheck(everywhere, kinds);
        const unsorted = ownerName === undefined && since === undefined
            ? listUnsorted(store).filter(({ folderKind }) => kind === undefined || folderKind === kind)
            : [];
        process.stdout.write(`${describePlaces(MISPLACED_HEADING, [...documents, ...related].filter(isMisplaced).map(({ path }) => path))}${describePlaces(UNSORTED_HEADING, unsorted.map(({ path }) => path))}`);
    }
};
const park = async (...parkArguments) => {
    const { values: { list: isList = false, all: isAll = false, project: projectOption, 'no-project': noProject = false }, positionals, } = readOptions(parkArguments, PARK_OPTIONS, PARK_USAGE);
    const { listParked, parkThought } = await import('./park.mjs');
    if (isList || positionals.length === 0) {
        const items = listParked({ includeDone: isAll });
        process.stdout.write(items.length === 0
            ? 'Parking lot is empty.\n'
            : items.map(({ text, isDone }) => `- [${isDone ? 'x' : ' '}] ${text}\n`).join(''));
        return;
    }
    const text = positionals.join(' ').trim();
    if (text === '') {
        exitWith(2, PARK_USAGE);
    }
    const project = noProject
        ? undefined
        : projectOption !== undefined
            ? projectOption.trim() || undefined
            : resolveProjectName();
    try {
        const parked = parkThought(text, { project });
        process.stdout.write(`Parked: ${parked.item}\nFile: ${parked.path}\n`);
    }
    catch (error) {
        exitWith(2, `${errorMessageOf(error)}\n`);
    }
};
const collectDayCommand = async (...collectArguments) => {
    if (collectArguments.length > 1) {
        exitWith(2, COLLECT_DAY_USAGE);
    }
    const [day] = collectArguments;
    const { collectDay, isValidCalendarDay } = await import('./collectors.mjs');
    if (day !== undefined && !isValidCalendarDay(day)) {
        exitWith(2, COLLECT_DAY_USAGE);
    }
    process.stdout.write(collectDay(day));
};
const digestDaysCommand = async (...digestArguments) => {
    const { values: { since, until }, positionals, } = readOptions(digestArguments, DIGEST_DAYS_OPTIONS, DIGEST_DAYS_USAGE);
    const { digestDays, isValidCalendarDay } = await import('./collectors.mjs');
    if (positionals.length > 0 ||
        (since !== undefined && !isValidCalendarDay(since)) ||
        (until !== undefined && !isValidCalendarDay(until))) {
        exitWith(2, DIGEST_DAYS_USAGE);
    }
    process.stdout.write(digestDays({ since, until }));
};
const formatUsd = (value) => (value >= 0.01 || value === 0 ? value.toFixed(2) : value.toFixed(4));
const extractSpendTopLimit = (spendArguments) => {
    const normalizedArgs = [];
    let topLimit;
    for (let index = 0; index < spendArguments.length; index += 1) {
        const arg = spendArguments[index];
        if (arg === '--top') {
            normalizedArgs.push(arg);
            const next = spendArguments[index + 1];
            if (next !== undefined && !next.startsWith('-') && /^\d+$/.test(next)) {
                topLimit = Number(next);
                index += 1;
            }
            continue;
        }
        if (arg.startsWith('--top=')) {
            const rawLimit = arg.slice('--top='.length);
            if (!/^\d+$/.test(rawLimit)) {
                exitWith(2, SPEND_USAGE);
            }
            topLimit = Number(rawLimit);
            normalizedArgs.push('--top');
            continue;
        }
        normalizedArgs.push(arg);
    }
    return { normalizedArgs, topLimit };
};
const spendCommand = async (...spendArguments) => {
    const { normalizedArgs, topLimit } = extractSpendTopLimit(spendArguments);
    const { values: { days: daysOption, project, top, audit, current, json }, positionals, } = readOptions(normalizedArgs, SPEND_OPTIONS, SPEND_USAGE);
    const isTop = Boolean(top || audit);
    if ((isTop && current) ||
        (project !== undefined && (current || project.trim() === '')) ||
        (json && !current) ||
        ((isTop || current) && positionals.length > 0) ||
        (!isTop && !current && positionals.length > 1) ||
        (topLimit !== undefined && (!Number.isInteger(topLimit) || topLimit <= 0))) {
        exitWith(2, SPEND_USAGE);
    }
    const days = daysOption === undefined ? 7 : Number(daysOption);
    const projectLabel = project === undefined ? '' : `, project ${project}`;
    if (!Number.isFinite(days) || days <= 0) {
        exitWith(2, SPEND_USAGE);
    }
    const { auditSpend, readCurrentSessionHealth, summarizeSpend } = await import('./spend.mjs');
    if (current) {
        const health = readCurrentSessionHealth({ cwd: process.cwd() });
        if (json) {
            process.stdout.write(`${JSON.stringify(health ?? null)}\n`);
            return;
        }
        if (health === undefined) {
            process.stdout.write('No active session found for this folder.\n');
            return;
        }
        const ctxK = Math.round(health.contextTokens / 1000);
        const modelLabel = health.model ?? 'unknown';
        const cacheLabel = health.cacheTtl === undefined ? '' : `, ${health.cacheTtl} cache`;
        process.stdout.write(`Current session ${health.sessionId}: ${ctxK}k ctx (${health.contextTokens} tokens), $${formatUsd(health.totalUsd)}, ${health.turns} turn${health.turns === 1 ? '' : 's'}, ${modelLabel}${cacheLabel}\n`);
        return;
    }
    if (isTop) {
        const limit = topLimit ?? 10;
        const report = auditSpend({ days, limit, project });
        const cachePct = (report.cacheHitRate * 100).toFixed(1);
        const models = Object.entries(report.byModel)
            .sort((a, b) => b[1].usd - a[1].usd)
            .map(([model, entry]) => `${model} $${formatUsd(entry.usd)}`)
            .join(', ');
        const buckets = report.byBucket;
        const bucketsLine = `Buckets: cacheRead $${formatUsd(buckets.cacheRead)}, cacheWrite1h $${formatUsd(buckets.cacheWrite1h)}, ` +
            `cacheWrite5m $${formatUsd(buckets.cacheWrite5m)}, output $${formatUsd(buckets.output)}, input $${formatUsd(buckets.input)}` +
            (buckets.webSearch === undefined ? '' : `, web search $${formatUsd(buckets.webSearch)}`);
        const highlights = [];
        if (report.over200kTurns > 0) {
            highlights.push(`Over 200k context turns: ${report.over200kTurns} ($${formatUsd(report.over200kUsd)})`);
        }
        if (report.idleRewriteCount > 0) {
            highlights.push(`Idle >5m cache rewrites: ${report.idleRewriteCount} ($${formatUsd(report.idleRewriteUsd)})`);
        }
        if (report.idleRewrite1hCount > 0) {
            highlights.push(`Idle >1h cache rewrites: ${report.idleRewrite1hCount} ($${formatUsd(report.idleRewrite1hUsd)})`);
        }
        if (report.subagentSessions > 0) {
            highlights.push(`Subagents: ${report.subagentSessions} session${report.subagentSessions === 1 ? '' : 's'} ($${formatUsd(report.subagentUsd)})`);
        }
        if (report.unpricedTokens > 0) {
            const unpricedModels = report.unpricedModels.join(', ');
            highlights.push(`Unpriced tokens: ${report.unpricedTokens}${unpricedModels === '' ? '' : ` (${unpricedModels})`}`);
        }
        const topSessionLines = report.topSessions.length === 0
            ? []
            : [
                'Top sessions:',
                ...report.topSessions.map(session => {
                    const ctxK = Math.round(session.maxContextTokens / 1000);
                    const kind = session.isSubagent ? 'SUB ' : 'MAIN';
                    const modelsText = session.models.join(', ');
                    return `  $${formatUsd(session.usd).padStart(6)}  ${String(session.turns).padStart(3)} turn${session.turns === 1 ? ' ' : 's'}  max ${ctxK}k ctx  ${kind}  ${session.project}  ${modelsText}`;
                }),
            ];
        const tips = [];
        const opusUsd = report.byModel.opus?.usd ?? 0;
        if (report.totalUsd > 0 && opusUsd / report.totalUsd >= 0.7) {
            tips.push(`Tip: Opus is ${Math.round((opusUsd / report.totalUsd) * 100)}% of spend — use /workdesk:plan + /workdesk:build to run verified routine steps on Haiku while keeping Opus for complex work.`);
        }
        if (report.totalUsd > 0 && report.byBucket.cacheWrite1h / report.totalUsd >= 0.4) {
            tips.push(`Tip: 1h cache writes are ${Math.round((report.byBucket.cacheWrite1h / report.totalUsd) * 100)}% of spend — avoid /clear while a 1h cache is warm, keep CLAUDE.md compact, and run plans via /workdesk:build on Haiku.`);
        }
        if (report.totalUsd > 0 &&
            (report.byBucket.cacheWrite5m / report.totalUsd >= 0.4 ||
                (report.detectedCacheTtl === '5m' && report.idleRewriteUsd / report.totalUsd >= 0.15))) {
            tips.push(`Tip: 5m cache writes are ${Math.round((report.byBucket.cacheWrite5m / report.totalUsd) * 100)}% of spend — hand off and /clear before 5m+ breaks on large sessions, keep CLAUDE.md compact, and run plans via /workdesk:build on Haiku.`);
        }
        if (report.totalUsd > 0 && report.over200kUsd / report.totalUsd >= 0.25) {
            tips.push(`Tip: Over-200k context turns are ${Math.round((report.over200kUsd / report.totalUsd) * 100)}% of spend — hand off earlier via /workdesk:handoff or lower WORKDESK_AUTO_HANDOFF_TOKENS.`);
        }
        if (process.env.CLAUDE_CODE_USE_BEDROCK === '1') {
            const missingPins = [
                ['ANTHROPIC_DEFAULT_HAIKU_MODEL', process.env.ANTHROPIC_DEFAULT_HAIKU_MODEL],
                ['ANTHROPIC_DEFAULT_OPUS_MODEL', process.env.ANTHROPIC_DEFAULT_OPUS_MODEL],
                ['ANTHROPIC_DEFAULT_SONNET_MODEL', process.env.ANTHROPIC_DEFAULT_SONNET_MODEL],
            ]
                .filter(([, value]) => !value || value.trim() === '')
                .map(([name]) => name);
            if (missingPins.length > 0) {
                tips.push(`Tip (Bedrock): pin ${missingPins.join(', ')} (e.g. global.anthropic.claude-haiku-5-5 for Haiku).`);
            }
        }
        const ttlLabel = report.detectedCacheTtl === null ? '' : `, ${report.detectedCacheTtl} TTL`;
        process.stdout.write([
            `Estimated spend (last ${report.days} day${report.days === 1 ? '' : 's'}${projectLabel}): $${formatUsd(report.totalUsd)} across ${report.sessions} session${report.sessions === 1 ? '' : 's'} (${cachePct}% cache${ttlLabel})`,
            ...(report.from === undefined ? [] : [`Window (UTC): ${report.from} – ${report.to}`]),
            ...(models === '' ? [] : [`By model: ${models}`]),
            bucketsLine,
            ...highlights,
            ...topSessionLines,
            ...tips,
        ].join('\n') + '\n');
        return;
    }
    const [documentId] = positionals;
    const summary = summarizeSpend({ days: daysOption === undefined ? undefined : days, documentId, project });
    const scope = (documentId === undefined ? `last ${summary.days} day${summary.days === 1 ? '' : 's'}` : documentId) + projectLabel;
    const models = Object.entries(summary.byModel)
        .map(([model, entry]) => {
        const usd = typeof entry === 'number' ? entry : entry.usd;
        return `${model} $${usd.toFixed(4)}`;
    })
        .join(', ');
    const unpricedModels = Array.isArray(summary.unpricedModels) ? summary.unpricedModels.join(', ') : '';
    const unpricedLine = typeof summary.unpricedTokens === 'number' && summary.unpricedTokens > 0
        ? `Unpriced tokens: ${summary.unpricedTokens}${unpricedModels === '' ? '' : ` (${unpricedModels})`}`
        : undefined;
    process.stdout.write([
        `Estimated spend (${scope}): $${summary.totalUsd.toFixed(4)} across ${summary.sessions} session${summary.sessions === 1 ? '' : 's'}`,
        `Cache hit rate: ${(summary.cacheHitRate * 100).toFixed(1)}%`,
        ...(models === '' ? [] : [`By model: ${models}`]),
        ...(unpricedLine === undefined ? [] : [unpricedLine]),
    ].join('\n') + '\n');
};
const markVerified = async (...markArguments) => {
    const { values: { clear = false, revision }, positionals: [filePath, commitArg, ...unexpectedArguments] } = readOptions(markArguments, MARK_VERIFIED_OPTIONS, MARK_VERIFIED_USAGE);
    if (unexpectedArguments.length > 0 ||
        filePath === undefined || (clear && commitArg !== undefined) ||
        (revision !== undefined && !/^[a-f0-9]{16}$/.test(revision)) ||
        (commitArg !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(commitArg))) {
        exitWith(2, MARK_VERIFIED_USAGE);
    }
    try {
        const [{ findSavedPlan }, { documentProgress, isActive, listDocuments, resolveRepoIdentity, setFrontMatterFields }] = await Promise.all([
            import('./build-lessons.mjs'),
            import('./documents.mjs'),
        ]);
        let targetPath = filePath;
        const refMatch = PLAN_REF_OR_ID_PATTERN.exec(filePath.trim());
        if (refMatch !== null) {
            const planId = refMatch[1];
            const project = resolveProjectName();
            const matches = listDocuments({ kind: 'plan' }).filter(doc => doc.id === planId);
            const inProject = matches.filter(doc => doc.project === project || doc.repositories.includes(project));
            const candidates = inProject.length > 0 ? inProject : matches;
            if (candidates.length === 0) {
                throw new Error(`No plan has id ${planId}.`);
            }
            if (candidates.length > 1) {
                throw new Error(`${planId} matches ${candidates.length} plans. Pass the exact saved plan file path.`);
            }
            targetPath = candidates[0].path;
        }
        const saved = findSavedPlan(targetPath);
        const { plan } = saved;
        const expectedRevision = revision ?? saved.revision;
        if (!isActive(plan))
            throw new Error('That plan is archived or replaced.');
        if (plan.fields.repo !== undefined && plan.fields.repo !== resolveRepoIdentity())
            throw new Error('That plan belongs to a different repository.');
        if (clear) {
            if (plan.fields.verified_commit !== undefined || plan.fields.verified_revision !== undefined || plan.fields.verified_tree !== undefined) {
                setFrontMatterFields(plan.path, { verified_commit: undefined, verified_revision: undefined, verified_tree: undefined }, expectedRevision);
            }
            process.stdout.write('Verification: pending\n');
            return;
        }
        const progress = documentProgress(plan);
        if (progress === undefined || progress.done !== progress.total)
            throw new Error('Finish and check every plan step before marking verification.');
        let commit = commitArg;
        let verifiedTree;
        let realGitRoot;
        const topLevel = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
        if (topLevel.status === 0 && topLevel.stdout.trim() !== '') {
            realGitRoot = realpathSync(topLevel.stdout.trim());
        }
        const { computeWorkingTreeHash, inspectPlanScreenshotStatus } = await import('./check-runner.mjs');
        const screenshotStatus = inspectPlanScreenshotStatus(plan, realGitRoot);
        const planLayoutPath = join(PLUGIN_DIR, 'layouts', 'plan.json');
        if (screenshotStatus.uncopiedImages.length > 0) {
            throw new Error(`The plan references screenshot(s) not yet copied into Workdesk (${screenshotStatus.uncopiedImages.join(', ')}). Run \`workdesk check "${planLayoutPath}" "${plan.path}"\` so they are saved beside the plan before marking verification.`);
        }
        if (screenshotStatus.unattachedLedger.length > 0) {
            throw new Error(`Browser verification captured ${screenshotStatus.unattachedLedger.length} screenshot${screenshotStatus.unattachedLedger.length === 1 ? '' : 's'} not yet added to the plan. Run \`workdesk check "${planLayoutPath}" "${plan.path}"\` to attach and copy them into the plan, then complete visual verification before marking verification.`);
        }
        if (screenshotStatus.missingRequiredScreenshots) {
            throw new Error(`This plan requires browser verification screenshots, but none are added under ## Steps or ## Checks. Attach the after screenshot(s) via \`workdesk tick "${plan.path}" <step> --screenshot <path>\` or \`workdesk check "${planLayoutPath}" "${plan.path}"\` (or write \`No screenshot: <reason>\`), then complete visual verification before marking verification.`);
        }
        if (realGitRoot !== undefined) {
            verifiedTree = computeWorkingTreeHash(realGitRoot).treeHash.slice(0, 16);
        }
        if (!commit) {
            const ran = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
            commit = ran.status === 0 && ran.stdout.trim() !== '' ? ran.stdout.trim() : 'verified';
        }
        setFrontMatterFields(plan.path, { verified_commit: commit, verified_revision: plan.bodyRevision, verified_tree: verifiedTree }, expectedRevision);
        process.stdout.write(`Verified: ${commit}\n`);
    }
    catch (error) {
        exitWith(2, `${errorMessageOf(error)}\n`);
    }
};
const resolveBuildLessonTarget = async (rawTarget) => {
    const refMatch = PLAN_OR_HANDOFF_REF_OR_ID_PATTERN.exec(rawTarget.trim());
    if (refMatch === null) {
        return rawTarget;
    }
    const refKind = refMatch[1]?.toLowerCase();
    const docId = refMatch[2];
    const { listDocuments } = await import('./documents.mjs');
    const project = resolveProjectName();
    const matches = listDocuments().filter(doc => (refKind !== undefined ? doc.kind === refKind : doc.kind === 'plan' || doc.kind === 'handoff') && doc.id === docId);
    const inProject = matches.filter(doc => doc.project === project || doc.repositories.includes(project));
    const candidates = inProject.length > 0 ? inProject : matches;
    if (candidates.length === 0) {
        throw new Error(`No ${refKind ?? 'plan or handoff'} has id ${docId}.`);
    }
    if (candidates.length > 1) {
        throw new Error(`${docId} matches ${candidates.length} documents. Pass the exact saved file path.`);
    }
    return candidates[0].path;
};
const buildLessonsCommand = async (...args) => {
    try {
        const { listBuildLessons, recordBuildLesson } = await import('./build-lessons.mjs');
        if (args[0] === 'record' && args.length === 5) {
            const [, rawFile, context, from, to] = args;
            const file = await resolveBuildLessonTarget(rawFile);
            const lesson = recordBuildLesson({ file, context, from, to, input: readFileSync(0, 'utf8') });
            process.stdout.write(`${lesson.created ? 'Recorded' : 'Already recorded'} build lesson: ${lesson.path}\n`);
        }
        else if (args[0] !== 'record') {
            const { values: { files: filesCsv }, positionals: [rawFile, ...extra], } = readOptions(args, BUILD_LESSONS_OPTIONS, BUILD_LESSONS_USAGE);
            if (extra.length > 0) {
                exitWith(2, BUILD_LESSONS_USAGE);
            }
            const file = rawFile === undefined ? undefined : await resolveBuildLessonTarget(rawFile);
            const files = filesCsv?.split(',').map(item => item.trim()).filter(Boolean);
            process.stdout.write(listBuildLessons(file, files));
        }
        else {
            exitWith(2, BUILD_LESSONS_USAGE);
        }
    }
    catch (error) {
        exitWith(2, `${errorMessageOf(error)}\n`);
    }
};
const buildPacketCommand = async (...args) => {
    const { values: { revision, baseline, fingerprint = false, 'from-ledger': fromLedger = false }, positionals: [file, ...extra], } = readOptions(args, BUILD_PACKET_OPTIONS, BUILD_PACKET_USAGE);
    if (file === undefined ||
        extra.length > 0 ||
        revision === undefined ||
        baseline === undefined ||
        !/^[a-f0-9]{16}$/.test(revision) ||
        !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(baseline)) {
        exitWith(2, BUILD_PACKET_USAGE);
    }
    const { buildPacket } = await import('./build-packet.mjs');
    const result = buildPacket({
        file,
        revision,
        baseline,
        fingerprintOnly: fingerprint,
        fromLedger,
        input: fingerprint || fromLedger ? undefined : readFileSync(0, 'utf8'),
    });
    process.stdout.write(result.mode === 'full'
        ? `Mode: full\nReason: ${result.reason}\n`
        : `Mode: focused\n${result.path === undefined ? '' : `Packet: ${result.path}\n`}Fingerprint: ${result.fingerprint}\n`);
};
const stuckPacketCommand = async (...args) => {
    const { values: { step: stepRaw, review = false, baseline, 'from-ledger': fromLedger = false, command, 'exit-code': exitCodeRaw, log: logFile, finding }, positionals: [file, ...extra], } = readOptions(args, STUCK_PACKET_OPTIONS, STUCK_PACKET_USAGE);
    if (file === undefined || extra.length > 0 || (stepRaw === undefined && !review) || (stepRaw !== undefined && review)) {
        exitWith(2, STUCK_PACKET_USAGE);
    }
    let step;
    if (stepRaw !== undefined) {
        if (!POSITIVE_INT_PATTERN.test(stepRaw.trim())) {
            exitWith(2, STUCK_PACKET_USAGE);
        }
        step = Number(stepRaw.trim());
    }
    let exitCode;
    if (exitCodeRaw !== undefined) {
        if (!/^\d+$/.test(exitCodeRaw.trim())) {
            exitWith(2, STUCK_PACKET_USAGE);
        }
        const parsedExit = Number(exitCodeRaw.trim());
        if (parsedExit < 0 || parsedExit > 255) {
            exitWith(2, STUCK_PACKET_USAGE);
        }
        exitCode = parsedExit;
    }
    try {
        const { createStuckPacket } = await import('./stuck-packet.mjs');
        const result = createStuckPacket({
            file,
            step,
            review,
            baseline,
            fromLedger,
            command,
            exitCode,
            logFile,
            finding,
            pluginDir: PLUGIN_DIR,
        });
        process.stdout.write(`Packet: ${result.path}\nBytes: ${result.bytes}\nLines: ${result.lines}\n`);
    }
    catch (error) {
        exitWith(1, `${errorMessageOf(error)}\n`);
    }
};
const serve = async () => {
    const { startServer } = await import('./server.mjs');
    startServer({
        webDir: WEB_DIR,
        version: VERSION,
        port: configuredPort(),
        onFatalError: exitWith,
    });
};
const inspectPort = async (port) => {
    try {
        const answered = await fetch(`${baseUrlOf(port)}/health`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
        const health = (await answered.json());
        return health.app === APP_NAME ? { holder: 'workdesk', ...health } : { holder: 'another program' };
    }
    catch (failure) {
        const code = failure?.cause?.code;
        return { holder: code === 'ECONNREFUSED' ? 'nobody' : 'another program' };
    }
};
const waitUntil = async (isTrue) => {
    for (let poll = 0; poll < MAX_POLLS; poll += 1) {
        if (await isTrue()) {
            return true;
        }
        await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS));
    }
    return false;
};
const isWorkdeskServer = (pid) => typeof pid === 'number' &&
    Number.isInteger(pid) &&
    pid > 0 &&
    spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).stdout?.includes(SERVER_COMMAND_MARK) === true;
const stopServer = async (port, pid) => {
    if (!isWorkdeskServer(pid)) {
        return false;
    }
    try {
        process.kill(pid);
    }
    catch {
        return false;
    }
    return waitUntil(async () => (await inspectPort(port)).holder === 'nobody');
};
const explainUnstoppable = (port, pid) => `Port ${port} answers as Workdesk, but process ${pid} is not a Workdesk server, so nothing was stopped. Set WORKDESK_PORT to a free port and try again.\n`;
const findPageOfFile = async (documentFile) => {
    const { listDocuments } = await import('./documents.mjs');
    const realPath = realpathSync(documentFile);
    const document = listDocuments().find(listed => realpathSync(listed.path) === realPath);
    return document === undefined ? undefined : `/doc/${document.kind}/${document.project}/${document.id}`;
};
const open = async (pageOrFile = HOME_PAGE) => {
    if (pageOrFile === HOME_PAGE) {
        await refresh();
    }
    const isFile = statSync(pageOrFile, { throwIfNoEntry: false })?.isFile() === true;
    const page = isFile ? await findPageOfFile(pageOrFile) : pageOrFile;
    if (page === undefined) {
        exitWith(2, `${pageOrFile} is not a document Workdesk shows. The list command prints the files it does show.\n`);
    }
    if (!PAGE_PATH_PATTERN.test(page)) {
        exitWith(2, 'The page to open must be a saved file, or must be a path of the web app, such as /doc/plan/<project>/<id>.\n');
    }
    const port = configuredPort();
    let { holder, version, pid } = await inspectPort(port);
    if (holder === 'workdesk' && version !== VERSION) {
        if (!(await stopServer(port, pid))) {
            exitWith(1, explainUnstoppable(port, pid));
        }
        holder = 'nobody';
    }
    if (holder === 'another program') {
        exitWith(1, `Port ${port} is in use by another program. Set WORKDESK_PORT to a free port and try again.\n`);
    }
    if (holder === 'nobody') {
        spawn(process.execPath, [SCRIPT_PATH, 'serve'], { cwd: homedir(), detached: true, stdio: 'ignore' }).unref();
        if (!(await waitUntil(async () => (await inspectPort(port)).holder === 'workdesk'))) {
            exitWith(1, `The web app did not start. Run this to see why: ${SCRIPT_PATH} serve\n`);
        }
    }
    const url = `${baseUrlOf(port)}${page}`;
    const browserCmd = process.env.WORKDESK_BROWSER || (process.platform === 'darwin' ? 'open' : 'xdg-open');
    spawn(browserCmd, [url], { detached: true, stdio: 'ignore' })
        .on('error', () => process.stderr.write(`Could not start ${browserCmd}. Open the address yourself.\n`))
        .unref();
    process.stdout.write(`Workdesk: ${url}\n`);
};
const stop = async () => {
    const port = configuredPort();
    const { holder, pid } = await inspectPort(port);
    if (holder !== 'workdesk') {
        process.stdout.write('Workdesk is not running.\n');
    }
    else if (await stopServer(port, pid)) {
        process.stdout.write('Workdesk stopped.\n');
    }
    else {
        exitWith(1, explainUnstoppable(port, pid));
    }
};
const findInstallPaths = () => {
    const dataDir = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
    return {
        launcher: join(homedir(), '.local', 'bin', APP_NAME),
        completions: {
            fish: join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'fish', 'completions', `${APP_NAME}.fish`),
            zsh: join(dataDir, 'zsh', 'site-functions', `_${APP_NAME}`),
            bash: join(dataDir, 'bash-completion', 'completions', APP_NAME),
        },
    };
};
const isOurLauncher = (launcher) => existsSync(launcher) && readFileSync(launcher, 'utf8').includes(LAUNCHER_MARK);
const writeInstalledFile = (path, content) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
};
const install = async () => {
    const { launcher, completions } = findInstallPaths();
    if (existsSync(launcher) && !isOurLauncher(launcher)) {
        exitWith(1, `${launcher} already exists and is not this command, so nothing was installed. Move it away and install again.\n`);
    }
    writeInstalledFile(launcher, LAUNCHER);
    chmodSync(launcher, 0o755);
    const completionsByShell = await loadCompletionsByShell();
    for (const [shell, completionsPath] of Object.entries(completions)) {
        writeInstalledFile(completionsPath, `${completionsByShell[shell]}\n`);
    }
    const { enableShellCompletions } = await import('./shell-completions.mjs');
    const enabledCompletions = enableShellCompletions(completions);
    const isOnPath = (process.env.PATH ?? '').split(':').includes(dirname(launcher));
    const { addClaudeSettings } = await import('./claude-settings.mjs');
    process.stdout.write(`Installed ${APP_NAME} ${VERSION}:\n${listPaths([launcher, ...Object.values(completions)])}${enabledCompletions}${isOnPath
        ? `Open a new terminal, then run: ${APP_NAME}\n`
        : `${dirname(launcher)} is not on your PATH. Add it, open a new terminal, then run: ${APP_NAME}\n`}${addClaudeSettings()}`);
};
const runOrStopUpdating = (command, commandArguments) => {
    const ran = spawnSync(command, commandArguments, { stdio: 'inherit' });
    if (ran.status !== 0) {
        exitWith(1, `${[command, ...commandArguments].join(' ')} ${ran.error?.code === 'ENOENT' ? 'was not found' : 'failed'}. Workdesk was not updated.\n`);
    }
};
const restartWithNewestCopy = async (launcher) => {
    const port = configuredPort();
    const { holder, pid } = await inspectPort(port);
    if (holder !== 'workdesk') {
        return;
    }
    if (!(await stopServer(port, pid))) {
        exitWith(1, explainUnstoppable(port, pid));
    }
    const [command, serveArguments] = isOurLauncher(launcher)
        ? [launcher, ['serve']]
        : [process.execPath, [SCRIPT_PATH, 'serve']];
    spawn(command, serveArguments, { cwd: homedir(), detached: true, stdio: 'ignore' }).unref();
    if (!(await waitUntil(async () => (await inspectPort(port)).holder === 'workdesk'))) {
        exitWith(1, 'Workdesk was updated, but the web app did not start again. Run: workdesk open\n');
    }
    process.stdout.write('Restarted the web app with the new version. Reload the page to see it.\n');
};
const isCommandOnPath = (command) => (process.env.PATH ?? '').split(':').some(dir => dir !== '' && existsSync(join(dir, command)));
const compareVersions = (one, other) => {
    const oneParts = one.split('.').map(Number);
    const otherParts = other.split('.').map(Number);
    const length = Math.max(oneParts.length, otherParts.length);
    for (let index = 0; index < length; index += 1) {
        const difference = (oneParts[index] || 0) - (otherParts[index] || 0);
        if (difference !== 0) {
            return difference;
        }
    }
    return one.localeCompare(other);
};
const newestInstalledVersion = () => {
    if (IS_PLUGIN_CACHE_COPY) {
        try {
            const versions = readdirSync(INSTALLED_VERSIONS_DIR).filter(name => existsSync(join(INSTALLED_VERSIONS_DIR, name, LAUNCHER_MARK)));
            if (versions.length > 0) {
                return versions.sort(compareVersions).at(-1) ?? VERSION;
            }
        }
        catch {
            return VERSION;
        }
    }
    try {
        return JSON.parse(readFileSync(join(PLUGIN_DIR, '.claude-plugin', 'plugin.json'), 'utf8')).version;
    }
    catch {
        return VERSION;
    }
};
const locoRecordsFileOf = () => {
    const primary = join(process.env.LOCO_HOME || join(homedir(), '.loco'), 'claude-code');
    const fallback = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'loco', 'claude-code');
    const home = existsSync(primary) ? primary : fallback;
    return join(home, 'plugins', 'installed_plugins.json');
};
const locoVersionHeld = (recordsFile, pluginName, expectedVersion) => {
    try {
        const records = JSON.parse(readFileSync(recordsFile, 'utf8'));
        const versionsHeld = [...new Set((records.plugins?.[pluginName] || []).map(record => record.version).filter((v) => Boolean(v)))];
        const otherVersions = versionsHeld.filter(version => version !== expectedVersion);
        return (otherVersions.length > 0 ? otherVersions : versionsHeld).join(' and ');
    }
    catch {
        return '';
    }
};
const updateLoco = (marketplace, expectedVersion) => {
    const pluginName = `${APP_NAME}@${marketplace}`;
    const recordsFile = locoRecordsFileOf();
    if (marketplace === 'claude-work-plugins') {
        spawnSync('loco', ['marketplace', 'add', 'jorden-parker/claude-work-plugins'], { stdio: 'ignore' });
    }
    const ranCommands = [
        ['marketplace', 'update', marketplace],
        ['plugin', 'install', pluginName],
        ['plugin', 'update', pluginName],
    ];
    const allSucceeded = ranCommands.every(commandArguments => spawnSync('loco', commandArguments, { stdio: ['ignore', 'inherit', 'inherit'] }).status === 0);
    const locoVersion = locoVersionHeld(recordsFile, pluginName, expectedVersion);
    if (allSucceeded && locoVersion === expectedVersion) {
        process.stdout.write(`loco has Workdesk ${locoVersion}, the same as claude. Restart loco to load it.\n`);
        return;
    }
    if (allSucceeded && locoVersion === '') {
        process.stdout.write(`loco updated its copy of the plugin, but which version it has could not be checked: ${recordsFile} could not be read. Restart loco to load it.\n`);
        return;
    }
    exitWith(1, `Workdesk is updated for claude (${expectedVersion}), but loco has ${locoVersion ? `version ${locoVersion}` : 'no readable record'}.\nUpdate loco (loco update) and run workdesk update again, or run: loco marketplace update ${marketplace} && loco plugin update ${pluginName}\n`);
};
const update = async () => {
    const targetMarketplace = IS_PLUGIN_CACHE_COPY ? MARKETPLACE : 'claude-work-plugins';
    if (IS_PLUGIN_CACHE_COPY) {
        runOrStopUpdating('claude', ['plugin', 'marketplace', 'update', targetMarketplace]);
        runOrStopUpdating('claude', ['plugin', 'update', `${APP_NAME}@${targetMarketplace}`]);
    }
    else {
        runOrStopUpdating('git', ['-C', PLUGIN_DIR, 'pull', '--ff-only']);
    }
    const { launcher } = findInstallPaths();
    if (isOurLauncher(launcher)) {
        runOrStopUpdating(launcher, ['install']);
    }
    else {
        const { addClaudeSettings } = await import('./claude-settings.mjs');
        process.stdout.write(addClaudeSettings());
    }
    await restartWithNewestCopy(launcher);
    process.stdout.write('Restart Claude Code: a session that is already open keeps the old version.\n');
    if (isCommandOnPath('loco')) {
        updateLoco(targetMarketplace, newestInstalledVersion());
    }
};
const uninstall = async () => {
    const { launcher, completions } = findInstallPaths();
    const { removeClaudeSettings } = await import('./claude-settings.mjs');
    const { disableShellCompletions } = await import('./shell-completions.mjs');
    const removedSettings = removeClaudeSettings();
    const removedShellCompletions = disableShellCompletions();
    if (!isOurLauncher(launcher)) {
        const removedExtras = `${removedShellCompletions}${removedSettings}`;
        process.stdout.write(`${removedExtras}Workdesk is not installed as a command. ${removedExtras === '' ? 'Nothing' : 'Nothing else'} was removed.\n`);
        return;
    }
    const removedPaths = [launcher, ...Object.values(completions)].filter(path => existsSync(path));
    const port = configuredPort();
    const { holder, pid } = await inspectPort(port);
    const hasStoppedServer = holder === 'workdesk' && (await stopServer(port, pid));
    removedPaths.forEach(path => rmSync(path));
    process.stdout.write(`Removed:\n${listPaths(removedPaths)}${removedShellCompletions}${removedSettings}${hasStoppedServer ? 'Stopped the web app.\n' : ''}Your documents and the Claude Code plugin are untouched.\n`);
};
const printCompletions = async (shell) => {
    const completionsByShell = await loadCompletionsByShell();
    if (!Object.hasOwn(completionsByShell, shell ?? '')) {
        exitWith(2, 'completions needs a shell: fish, zsh or bash.\n');
    }
    process.stdout.write(`${completionsByShell[shell]}\n`);
};
const printVersion = () => {
    process.stdout.write(`${VERSION}\n`);
};
const printUsage = () => {
    process.stdout.write(USAGE);
};
const OPTIONS_THAT_NAME_A_PROJECT = {
    save: ['--in'],
    'plan-draft': ['--in'],
    list: ['--all', '--for'],
    park: ['--project', '--no-project', '--all'],
    show: [],
    'build-lessons': [],
    'collect-day': [],
};
const stopWithoutProject = (commandName, commandArguments, { folder, mainFolder }) => {
    if (commandName === 'build-packet' || commandName === 'stuck-packet' || commandName === 'run-check') {
        exitWith(1, `${folder} was removed, so it has no changes to review. Run this in a checkout that is there.\n`);
    }
    const options = OPTIONS_THAT_NAME_A_PROJECT[commandName];
    const isProjectNamed = options?.some(option => commandArguments.some(argument => argument === option || argument.startsWith(`${option}=`)));
    if (mainFolder === undefined && options !== undefined && !isProjectNamed) {
        exitWith(1, `${folder} was removed, and no saved document says which repository it belonged to. Go to the repository's folder and run this again.\n`);
    }
};
const COMMANDS = {
    save,
    assign,
    archive: archiveCommand,
    'plan-draft': planDraft,
    template: printTemplate,
    check,
    tick: tickCommand,
    'run-check': runCheckCommand,
    'mark-verified': markVerified,
    'build-lessons': buildLessonsCommand,
    'build-packet': buildPacketCommand,
    'stuck-packet': stuckPacketCommand,
    browser: async (...args) => (await import('./browser.mjs')).browserCommand(...args),
    list,
    kinds: printKinds,
    show,
    search: searchCommand,
    park,
    trim: async (...args) => (await import('./trim.mjs')).trimCommand(...args),
    'graph-probe': async (...args) => (await import('./graph-probe.mjs')).graphProbeCommand(...args),
    probe: async (...args) => (await import('./graph-probe.mjs')).graphProbeCommand(...args),
    run: async (...args) => (await import('./build-graph.mjs')).runCommand(...args),
    plan: async (...args) => (await import('./plan-graph.mjs')).planGraphCommand(...args),
    start: async (...args) => (await import('./triage-router.mjs')).startCommand(...args),
    shortcut: async (...args) => (await import('./shortcut.mjs')).shortcutCommand(...args),
    ask: async (...args) => (await import('./ask-graph.mjs')).askCommand(...args),
    prompt: async (...args) => (await import('./prompt-enhancer.mjs')).promptCommand(...args),
    inspect: async (...args) => (await import('./browser-driver.mjs')).inspectCommand(...args),
    _complete: async (...args) => (await import('./doc-picker.mjs')).completeCommand(...args),
    'collect-day': collectDayCommand,
    'digest-days': digestDaysCommand,
    spend: spendCommand,
    raw: printRawFolders,
    tidy,
    organise: organiseCommand,
    names,
    serve,
    open,
    stop,
    install,
    update,
    uninstall,
    completions: printCompletions,
    version: printVersion,
    '--version': printVersion,
    help: printUsage,
    '--help': printUsage,
    '-h': printUsage,
};
const AI_GRAPH_COMMANDS = new Set(['run', 'plan', 'start', 'ask', 'prompt', 'inspect', 'probe', 'graph-probe']);
const extractLocalModelFlags = (rawArgs) => {
    let enabled = false;
    let model;
    let url;
    let harness;
    const remaining = [];
    const parseHarness = (raw) => {
        const norm = raw.trim().toLowerCase();
        if (norm === 'direct' || norm === 'claude')
            return norm;
        exitWith(2, `--local-harness must be "direct" or "claude" (got "${raw}").\n`);
    };
    for (let i = 0; i < rawArgs.length; i += 1) {
        const arg = rawArgs[i];
        if (arg === '--') {
            remaining.push(...rawArgs.slice(i));
            break;
        }
        if (arg === '--local' || arg === '--lm-studio') {
            enabled = true;
            continue;
        }
        if (arg === '--lm-studio-model' || arg === '--local-model') {
            const value = rawArgs[i + 1];
            if (!value || value.startsWith('-')) {
                exitWith(2, `${arg} requires a model ID.\n`);
            }
            enabled = true;
            model = value;
            i += 1;
            continue;
        }
        if (arg.startsWith('--lm-studio-model=')) {
            const value = arg.slice('--lm-studio-model='.length).trim();
            if (!value)
                exitWith(2, '--lm-studio-model requires a model ID.\n');
            enabled = true;
            model = value;
            continue;
        }
        if (arg.startsWith('--local-model=')) {
            const value = arg.slice('--local-model='.length).trim();
            if (!value)
                exitWith(2, '--local-model requires a model ID.\n');
            enabled = true;
            model = value;
            continue;
        }
        if (arg === '--lm-studio-url') {
            const value = rawArgs[i + 1];
            if (!value || value.startsWith('-')) {
                exitWith(2, '--lm-studio-url requires a URL (e.g. http://localhost:1234).\n');
            }
            enabled = true;
            url = value;
            i += 1;
            continue;
        }
        if (arg.startsWith('--lm-studio-url=')) {
            const value = arg.slice('--lm-studio-url='.length).trim();
            if (!value)
                exitWith(2, '--lm-studio-url requires a URL (e.g. http://localhost:1234).\n');
            enabled = true;
            url = value;
            continue;
        }
        if (arg === '--local-harness') {
            const value = rawArgs[i + 1];
            if (!value || value.startsWith('-')) {
                exitWith(2, '--local-harness requires "direct" or "claude".\n');
            }
            enabled = true;
            harness = parseHarness(value);
            i += 1;
            continue;
        }
        if (arg.startsWith('--local-harness=')) {
            const value = arg.slice('--local-harness='.length).trim();
            if (!value)
                exitWith(2, '--local-harness requires "direct" or "claude".\n');
            enabled = true;
            harness = parseHarness(value);
            continue;
        }
        remaining.push(arg);
    }
    return { enabled, model, url, harness, remaining };
};
const configureLocalLmStudioIfNeeded = async (cmd, parsedFlags) => {
    if (!AI_GRAPH_COMMANDS.has(cmd))
        return;
    const wantsHelp = parsedFlags.remaining.includes('--help') || parsedFlags.remaining.includes('-h');
    if (wantsHelp)
        return;
    const { discoverLmStudioModel, isLmStudioEnabled } = await import('./claude-driver.mjs');
    const active = parsedFlags.enabled || isLmStudioEnabled(process.env);
    if (!active)
        return;
    const baseUrl = parsedFlags.url ?? process.env.WORKDESK_LM_STUDIO_URL;
    const model = parsedFlags.model ?? process.env.WORKDESK_LM_STUDIO_MODEL;
    const token = process.env.WORKDESK_LM_STUDIO_TOKEN;
    try {
        const discovered = await discoverLmStudioModel({ baseUrl, model, token });
        process.env.WORKDESK_LM_STUDIO = '1';
        process.env.WORKDESK_LM_STUDIO_URL = discovered.baseUrl;
        process.env.WORKDESK_LM_STUDIO_MODEL = discovered.model;
        if (parsedFlags.harness) {
            process.env.WORKDESK_LM_STUDIO_HARNESS = parsedFlags.harness;
        }
    }
    catch (error) {
        exitWith(1, `${error instanceof Error ? error.message : String(error)}\n`);
    }
};
const [rawCommandName = 'open', ...rawCommandArguments] = process.argv.slice(2);
let commandName = rawCommandName;
let commandArguments = rawCommandArguments;
let parsedLocalFlags = { enabled: false, remaining: [] };
if (Object.hasOwn(NAMESPACE_GROUPS, rawCommandName)) {
    const ns = rawCommandName;
    let nsArgs = rawCommandArguments;
    if (ns === 'ai') {
        parsedLocalFlags = extractLocalModelFlags(rawCommandArguments);
        nsArgs = parsedLocalFlags.remaining;
    }
    const [sub, ...rest] = nsArgs;
    if (!sub || sub === 'help' || sub === '--help' || sub === '-h') {
        process.stdout.write(formatNamespaceUsage(ns));
        process.exit(0);
    }
    const target = NAMESPACE_GROUPS[ns].commands[sub];
    if (target === undefined) {
        exitWith(2, `Unknown ${ns} command: ${sub}\n\n${formatNamespaceUsage(ns)}`);
    }
    commandName = target;
    commandArguments = rest;
    parsedLocalFlags = { ...parsedLocalFlags, remaining: rest };
}
else if (AI_GRAPH_COMMANDS.has(commandName)) {
    parsedLocalFlags = extractLocalModelFlags(commandArguments);
    commandArguments = parsedLocalFlags.remaining;
}
if (!Object.hasOwn(COMMANDS, commandName)) {
    exitWith(2, USAGE);
}
let cwdExists = false;
try {
    process.cwd();
    cwdExists = true;
}
catch (error) {
    if (error.code !== 'ENOENT') {
        throw error;
    }
}
const removed = cwdExists ? undefined : leaveRemovedFolder((await import('./documents.mjs')).findSavedMainFolder);
if (removed !== undefined) {
    stopWithoutProject(commandName, commandArguments, removed);
}
await configureLocalLmStudioIfNeeded(commandName, parsedLocalFlags);
await COMMANDS[commandName](...commandArguments);
