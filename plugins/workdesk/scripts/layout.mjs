import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECKLIST_ITEM_PATTERN, MAX_TITLE_LENGTH, NOTHING_TO_RECORD, NUMBERED_STEP_PATTERN, SECTION_LINE_PATTERN, TOP_LEVEL_LIST_ITEM_PATTERN, createFenceTracker, stepDependenciesOf, stepsOf, toTitleCase, } from './markdown-parser.mjs';
import { HOME_FOLDER_NAMES, listFolderNamesInHomes } from './places.mjs';
import { projectNameOf } from './projects.mjs';
export const RAW_FOLDER_NAME = 'Raw';
const LAYOUT_FILE_NAME = 'layout.json';
const LAYOUTS_FOLDER_NAME = '.layouts';
const FIRST_NUMBERED_ITEM_PATTERN = /^1\.\s/;
const PLACEHOLDER_PATTERN = /^<.*>$/;
const REPOSITORY_ITEM_PATTERN = /^[-*+]\s+`([A-Za-z0-9._ -]+)`/;
const STEP_THAT_CHANGES_NOTHING_PATTERN = /^[*_]*((?:read|review|investigate|explore|understand|research|study|examine|inspect|analy[sz]e|consider|decide|determine|identify|think|learn|look|figure out|find out|familiari[sz]e)(?![\w-]))/i;
const DONE_WHEN_PATTERN = /\bdone when\b/i;
const SECTION_EMPHASES = ['lead', 'attention', 'reference'];
const MISWRITTEN_NOTHING_TO_RECORD_PATTERN = /^([-*+]\s+)?None\.?$/;
export const SAFE_NAME_PATTERN = /^[A-Za-z0-9._-]+$/;
const KIND_FOLDER_NAME_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9 ._-]*$/;
const NOT_IN_KIND_FOLDER_NAME_PATTERN = /[^A-Za-z0-9 ._-]+/g;
export const ONLY_DOTS_PATTERN = /^\.+$/;
const getAllowed = (section) => {
    const allowed = section.allowed;
    if (typeof allowed === 'object' && allowed !== null && !Array.isArray(allowed)) {
        const record = allowed;
        if (typeof record.description === 'string' && typeof record.pattern === 'string') {
            return { description: record.description, pattern: record.pattern };
        }
    }
    return undefined;
};
export const isSafeName = (name) => SAFE_NAME_PATTERN.test(name) && !ONLY_DOTS_PATTERN.test(name);
export const workdeskRootDir = () => process.env.CLAUDE_WORKDESK_DIR || join(homedir(), 'Documents', 'Workdesk');
const HANDOFF_LAYOUT_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'layouts', 'handoff.json');
const BUILT_IN_KINDS = {
    handoff: {
        ...JSON.parse(readFileSync(HANDOFF_LAYOUT_FILE, 'utf8')),
        legacyDirs: () => [process.env.CLAUDE_HANDOFFS_DIR || join(workdeskRootDir(), 'Handoffs')],
    },
};
const isFilledText = (value) => typeof value === 'string' && value.trim() !== '';
const isTextOrAbsent = (value) => value === undefined || typeof value === 'string';
const isPattern = (source) => {
    if (!isFilledText(source)) {
        return false;
    }
    try {
        new RegExp(source);
        return true;
    }
    catch {
        return false;
    }
};
export const listFolderNames = (folderDir, namePattern = SAFE_NAME_PATTERN) => existsSync(folderDir)
    ? readdirSync(folderDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && namePattern.test(entry.name) && !ONLY_DOTS_PATTERN.test(entry.name))
        .map(entry => entry.name)
    : [];
export const listDocumentIds = (projectDir) => existsSync(projectDir)
    ? readdirSync(projectDir, { withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name.endsWith('.md') && isSafeName(entry.name))
        .map(entry => basename(entry.name, '.md'))
    : [];
export const readLayout = (layoutPath) => {
    const raw = JSON.parse(readFileSync(layoutPath, 'utf8'));
    const layout = (typeof raw === 'object' && raw !== null ? raw : {});
    const sections = layout.sections;
    const isUsable = isFilledText(layout.kind) &&
        isSafeName(layout.kind) &&
        !layout.kind.startsWith('.') &&
        [layout.label, layout.pluralLabel, layout.titleGuidance].every(isFilledText) &&
        [layout.tone, layout.command, layout.commandPurpose, layout.titleLabel, layout.attributesLabel, layout.notice].every(isTextOrAbsent) &&
        (layout.filedUnder === undefined || (isFilledText(layout.filedUnder) && isSafeName(layout.filedUnder))) &&
        Array.isArray(sections) &&
        sections.length > 0 &&
        sections.every(rawSection => {
            if (typeof rawSection !== 'object' || rawSection === null) {
                return false;
            }
            const section = rawSection;
            const allowed = section.allowed;
            return (isFilledText(section.name) &&
                isFilledText(section.guidance) &&
                (section.emphasis === undefined || (typeof section.emphasis === 'string' && SECTION_EMPHASES.includes(section.emphasis))) &&
                (allowed === undefined || (typeof allowed === 'object' && allowed !== null && isFilledText(allowed.description) && isPattern(allowed.pattern))));
        });
    if (!isUsable) {
        throw new Error('a layout names a kind that is a plain folder name, a label, a pluralLabel, a titleGuidance, and sections that each have a name and guidance. Its filedUnder, when it has one, is a plain folder name');
    }
    return layout;
};
export const readStoredLayout = (layoutFile) => {
    try {
        return readLayout(layoutFile);
    }
    catch {
        return undefined;
    }
};
export const storedLayoutFileOf = (kind) => join(workdeskRootDir(), LAYOUTS_FOLDER_NAME, `${kind}.json`);
export const storeLayout = (layout, writeAtomic = writeFileSync) => {
    const layoutFile = storedLayoutFileOf(layout.kind);
    const text = `${JSON.stringify(layout, null, 2)}\n`;
    let existing;
    try {
        existing = readFileSync(layoutFile, 'utf8');
    }
    catch {
        existing = undefined;
    }
    if (existing !== text) {
        mkdirSync(dirname(layoutFile), { recursive: true });
        writeAtomic(layoutFile, text);
    }
};
export const isLayoutStoredFor = (layoutFile) => {
    const kind = readStoredLayout(layoutFile)?.kind;
    return kind !== undefined && existsSync(storedLayoutFileOf(kind));
};
export const refreshLayouts = (layouts, writeAtomic) => {
    const kinds = allKinds();
    const inHomes = listFolderNamesInHomes(layouts.filter(layout => layout.hasRawFolder === true).map(folderNameOf));
    const hasFolder = (layout) => inHomes.has(folderNameOf(layout)) || existsSync(join(workdeskRootDir(), folderNameOf(layout)));
    layouts
        .filter(layout => !Object.hasOwn(BUILT_IN_KINDS, layout.kind) && (isKind(layout.kind, kinds) || hasFolder(layout)))
        .forEach(layout => storeLayout(layout, writeAtomic));
};
const describeFolderName = (folderName) => {
    const words = folderName.replace(/[-_.]+/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
};
const readStoredLayouts = () => {
    const layoutsDir = join(workdeskRootDir(), LAYOUTS_FOLDER_NAME);
    return existsSync(layoutsDir)
        ? readdirSync(layoutsDir)
            .filter(name => name.endsWith('.json'))
            .flatMap(name => readStoredLayout(join(layoutsDir, name)) ?? [])
        : [];
};
const describeKinds = () => {
    const builtInDirs = Object.values(BUILT_IN_KINDS).flatMap(kind => kind.legacyDirs());
    const found = new Map(readStoredLayouts().map(layout => [layout.kind, { folderName: folderNameOf(layout), layout, legacyDirs: [] }]));
    const kindOfFolder = new Map([...found].flatMap(([kind, { folderName }]) => [[folderName, kind], [kind, kind]]));
    const folderNames = listFolderNames(workdeskRootDir(), KIND_FOLDER_NAME_PATTERN).filter(folderName => ![RAW_FOLDER_NAME, ...HOME_FOLDER_NAMES].includes(folderName) &&
        !builtInDirs.includes(join(workdeskRootDir(), folderName)));
    for (const folderName of folderNames) {
        const kindDir = join(workdeskRootDir(), folderName);
        const layoutBeside = readStoredLayout(join(kindDir, LAYOUT_FILE_NAME));
        const kind = layoutBeside?.kind ?? kindOfFolder.get(folderName) ?? folderName.toLowerCase().replaceAll(' ', '-');
        const known = found.get(kind);
        found.set(kind, {
            folderName: known?.folderName ?? folderName,
            layout: known?.layout ?? layoutBeside ?? {},
            legacyDirs: [...(known?.legacyDirs ?? []), kindDir],
        });
    }
    return [...found]
        .filter(([kind]) => !Object.hasOwn(BUILT_IN_KINDS, kind))
        .sort(([, one], [, other]) => one.folderName.localeCompare(other.folderName))
        .map(([kind, { folderName, layout, legacyDirs }]) => [
        kind,
        {
            kind,
            label: describeFolderName(folderName),
            pluralLabel: describeFolderName(folderName),
            ...layout,
            legacyDirs: () => legacyDirs,
        },
    ]);
};
export const allKinds = () => ({
    ...BUILT_IN_KINDS,
    ...Object.fromEntries(describeKinds()),
});
export const folderNameOf = (layout) => {
    const words = layout.pluralLabel
        .replace(NOT_IN_KIND_FOLDER_NAME_PATTERN, ' ')
        .split(' ')
        .filter(word => word !== '')
        .map(word => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
    return KIND_FOLDER_NAME_PATTERN.test(words) && !ONLY_DOTS_PATTERN.test(words) ? words : layout.kind;
};
export const kindDirFor = (layout) => join(workdeskRootDir(), folderNameOf(layout));
export const isKind = (name, kinds = allKinds()) => Object.hasOwn(kinds, name ?? '');
export const renderTemplate = ({ titleGuidance, sections }) => [`# ${titleGuidance}`, ...sections.map(section => `\n## ${section.name}\n\n${section.guidance}`)].join('\n') + '\n';
export const isNumberedChecklist = (sectionLayout) => sectionLayout?.isChecklist === true && sectionLayout.isNumbered === true;
export const numberSteps = (layout, markdown) => {
    const numberedNames = layout.sections.filter(isNumberedChecklist).map(section => section.name);
    const fences = createFenceTracker();
    let isInNumberedChecklist = false;
    let stepNumber = 0;
    return markdown
        .split('\n')
        .map(line => {
        const { isFenceLine, isInFence } = fences.step(line);
        if (isFenceLine || isInFence) {
            return line;
        }
        const sectionName = SECTION_LINE_PATTERN.exec(line)?.[1].trim();
        if (sectionName !== undefined) {
            isInNumberedChecklist = numberedNames.includes(sectionName);
            stepNumber = 0;
            return line;
        }
        if (!isInNumberedChecklist || !CHECKLIST_ITEM_PATTERN.test(line)) {
            return line;
        }
        stepNumber += 1;
        return NUMBERED_STEP_PATTERN.test(line)
            ? line
            : line.replace(CHECKLIST_ITEM_PATTERN, checkbox => `${checkbox}${stepNumber}. `);
    })
        .join('\n');
};
export const repositoriesNamedIn = (sections, layoutSections = []) => {
    const listNames = layoutSections.filter(section => section.isRepositoryList).map(section => section.name);
    return sections
        .filter(section => listNames.includes(section.name))
        .flatMap(section => section.contentLines)
        .flatMap(line => REPOSITORY_ITEM_PATTERN.exec(line)?.[1] ?? [])
        .map(projectNameOf);
};
const findDependencyLoop = (dependencies) => {
    const stepsWithoutLoop = new Set();
    const findLoopFrom = (step, stepsBefore) => {
        if (stepsBefore.includes(step)) {
            return [...stepsBefore.slice(stepsBefore.indexOf(step)), step];
        }
        if (stepsWithoutLoop.has(step)) {
            return undefined;
        }
        for (const neededStep of dependencies[step] ?? []) {
            const loop = findLoopFrom(neededStep, [...stepsBefore, step]);
            if (loop !== undefined) {
                return loop;
            }
        }
        stepsWithoutLoop.add(step);
        return undefined;
    };
    for (const step of Object.keys(dependencies).map(Number)) {
        const loop = findLoopFrom(step, []);
        if (loop !== undefined) {
            return loop;
        }
    }
    return undefined;
};
const findStepOrderProblems = (section, dependencies) => {
    const isUnticked = (number) => stepsOf(section)[number - 1]?.isDone === false;
    return Object.entries(dependencies).flatMap(([step, neededSteps]) => neededSteps
        .filter(neededStep => neededStep > Number(step) && isUnticked(Number(step)) && isUnticked(neededStep))
        .map(neededStep => `step ${step} in ## ${section.name} depends on step ${neededStep}, which is further down: put step ${neededStep} above step ${step}, and number the steps again`));
};
const findUnreadyStepProblems = (section) => stepsOf(section)
    .filter(step => !step.isDone)
    .flatMap(({ number, text, lines }) => {
    const verb = STEP_THAT_CHANGES_NOTHING_PATTERN.exec(text)?.[1];
    return [
        ...(verb === undefined
            ? []
            : [
                `step ${number} in ## ${section.name} starts with "${verb}", which changes nothing: do it now, before you save, and write the step as what it makes or changes`,
            ]),
        ...(lines.some(line => DONE_WHEN_PATTERN.test(line))
            ? []
            : [`step ${number} in ## ${section.name} does not say how to tell that it is done: add - Done when: under it`]),
    ];
});
const findDependencyProblems = (section) => {
    const { name, contentLines } = section;
    const stepCount = contentLines.filter(line => CHECKLIST_ITEM_PATTERN.test(line)).length;
    const dependencies = stepDependenciesOf(section);
    const problems = Object.entries(dependencies).flatMap(([step, neededSteps]) => neededSteps.flatMap(neededStep => {
        if (neededStep === Number(step)) {
            return [`step ${step} in ## ${name} depends on itself: correct its Depends on:`];
        }
        return neededStep >= 1 && neededStep <= stepCount
            ? []
            : [`step ${step} in ## ${name} depends on step ${neededStep}, which is not there: correct its Depends on:`];
    }));
    if (problems.length > 0) {
        return problems;
    }
    const loop = findDependencyLoop(dependencies);
    return loop === undefined
        ? findStepOrderProblems(section, dependencies)
        : [`steps in ## ${name} wait for each other, so none of them can start: ${loop.join(' needs ')}. Correct their Depends on:`];
};
const findStepNumberProblems = ({ name, contentLines }) => contentLines
    .filter(line => CHECKLIST_ITEM_PATTERN.test(line))
    .flatMap((line, position) => {
    const writtenNumber = NUMBERED_STEP_PATTERN.exec(line)?.[1];
    return writtenNumber === undefined || Number(writtenNumber) === position + 1
        ? []
        : [
            `step ${position + 1} in ## ${name} is numbered ${writtenNumber}: number the steps 1, 2, 3 from the top, and correct each Depends on: and each step number in another section`,
        ];
});
const findRepositoryListProblems = ({ name, contentLines }) => {
    const items = contentLines.filter(line => TOP_LEVEL_LIST_ITEM_PATTERN.test(line));
    return items.length > 0 && items.every(line => REPOSITORY_ITEM_PATTERN.test(line))
        ? []
        : [
            `## ${name} must start each item with the name of the repository's main folder in backticks, such as - \`acme-api\`: what it does (or ${NOTHING_TO_RECORD})`,
        ];
};
const findSectionProblems = (section, sectionLayout) => {
    const { name, contentLines, body } = section;
    const [firstContentLine] = contentLines;
    const miswrittenNothingToRecord = contentLines.find(line => line !== NOTHING_TO_RECORD && MISWRITTEN_NOTHING_TO_RECORD_PATTERN.test(line));
    const placeholder = contentLines.find(line => PLACEHOLDER_PATTERN.test(line));
    const topLevelItems = contentLines.filter(line => TOP_LEVEL_LIST_ITEM_PATTERN.test(line));
    const startsWithNothingToRecord = firstContentLine === NOTHING_TO_RECORD || firstContentLine === miswrittenNothingToRecord;
    const allowed = sectionLayout === undefined ? undefined : getAllowed(sectionLayout);
    if (firstContentLine === undefined) {
        return [`empty section: ## ${name} (write ${NOTHING_TO_RECORD} when there is nothing to record)`];
    }
    return [
        ...(contentLines.includes(NOTHING_TO_RECORD) && contentLines.length > 1
            ? [`## ${name} says ${NOTHING_TO_RECORD} and also has other content, keep one or the other`]
            : []),
        ...(miswrittenNothingToRecord !== undefined
            ? [`write ${NOTHING_TO_RECORD} on a line of its own in ## ${name}, found: ${miswrittenNothingToRecord}`]
            : []),
        ...(sectionLayout?.isNumbered &&
            !sectionLayout.isChecklist &&
            !startsWithNothingToRecord &&
            !FIRST_NUMBERED_ITEM_PATTERN.test(firstContentLine)
            ? [`## ${name} must be a numbered list starting with 1. (or ${NOTHING_TO_RECORD})`]
            : []),
        ...(sectionLayout?.isChecklist &&
            !startsWithNothingToRecord &&
            !(topLevelItems.length > 0 && topLevelItems.every(line => CHECKLIST_ITEM_PATTERN.test(line)))
            ? [`## ${name} must be a checklist: write each item as - [ ] (or ${NOTHING_TO_RECORD})`]
            : []),
        ...(sectionLayout?.isRepositoryList && !startsWithNothingToRecord && placeholder === undefined
            ? findRepositoryListProblems(section)
            : []),
        ...(isNumberedChecklist(sectionLayout) ? findStepNumberProblems(section) : []),
        ...(sectionLayout?.isChecklist ? findDependencyProblems(section) : []),
        ...(sectionLayout?.isReadyToBuild && !startsWithNothingToRecord ? findUnreadyStepProblems(section) : []),
        ...(placeholder !== undefined ? [`placeholder left in ## ${name}: ${placeholder}`] : []),
        ...(allowed !== undefined &&
            placeholder === undefined &&
            !new RegExp(`^(?:${allowed.pattern})$`).test(body)
            ? [`## ${name} must be ${allowed.description}`]
            : []),
    ];
};
const findTitleCaseProblems = ({ isTitleCased }, title) => isTitleCased !== true || title === undefined || PLACEHOLDER_PATTERN.test(title) || toTitleCase(title) === title
    ? []
    : [
        `write the title in title case: # ${toTitleCase(title)}. Put a name that is always written in lower case in backticks`,
    ];
const findSectionSetProblems = (foundNames, requiredNames) => {
    const countOf = (name) => foundNames.filter(foundName => foundName === name).length;
    const problems = [
        ...requiredNames.filter(name => countOf(name) === 0).map(name => `missing section: ## ${name}`),
        ...requiredNames.filter(name => countOf(name) > 1).map(name => `repeated section: ## ${name}`),
        ...foundNames.filter(name => !requiredNames.includes(name)).map(name => `unknown section: ## ${name}`),
    ];
    const isOutOfOrder = requiredNames.some((name, position) => foundNames[position] !== name);
    return problems.length === 0 && isOutOfOrder
        ? ['sections are out of order, keep the order of the layout below']
        : problems;
};
export const findLayoutProblems = (layout, parsed) => {
    const { firstLine, title } = parsed;
    if (firstLine === undefined) {
        return [`the ${layout.kind} is empty`];
    }
    return [
        ...(title === undefined ? [`the first line must be the title, written as: # ${layout.titleGuidance}`] : []),
        ...(title !== undefined && title.length > MAX_TITLE_LENGTH
            ? [`title is longer than ${MAX_TITLE_LENGTH} characters`]
            : []),
        ...(title !== undefined && PLACEHOLDER_PATTERN.test(title) ? [`placeholder left in the title: ${title}`] : []),
        ...findTitleCaseProblems(layout, title),
        ...(parsed.strayLines.length > 0
            ? [`text between the title and ## ${layout.sections[0].name} is not allowed: ${parsed.strayLines[0]}`]
            : []),
        ...parsed.extraTitleLines.map(line => `only one title line is allowed, found another: ${line}`),
        ...parsed.sections.flatMap(section => findSectionProblems(section, layout.sections.find(sectionLayout => sectionLayout.name === section.name))),
        ...(parsed.isCodeFenceLeftOpen ? ['a code fence is never closed'] : []),
        ...findSectionSetProblems(parsed.sections.map(section => section.name), layout.sections.map(section => section.name)),
    ];
};
