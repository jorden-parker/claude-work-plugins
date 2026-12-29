import { mkdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { workdeskRootDir, writeFileAtomic } from './documents.mjs';
// What the user said about files that Workdesk could not place itself, so that no question comes twice.
const ANSWERS_FILE_NAME = '.organise.json';
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const answersFile = () => join(workdeskRootDir(), ANSWERS_FILE_NAME);
export const isInStore = (path) => path.startsWith(`${workdeskRootDir()}/`);
export const inStore = (path) => (isInStore(path) ? relative(workdeskRootDir(), path) : path);
export const readAnswers = () => {
    try {
        const parsed = JSON.parse(readFileSync(answersFile(), 'utf8'));
        if (!isRecord(parsed)) {
            return { files: {}, asked: [] };
        }
        return {
            files: isRecord(parsed.files) ? parsed.files : {},
            asked: Array.isArray(parsed.asked) ? parsed.asked : [],
        };
    }
    catch {
        return { files: {}, asked: [] };
    }
};
export const writeAnswers = (answers) => {
    mkdirSync(workdeskRootDir(), { recursive: true });
    writeFileAtomic(answersFile(), `${JSON.stringify(answers, null, 2)}\n`);
};
export const answerFor = ({ files }, path) => {
    const key = inStore(path);
    return Object.hasOwn(files, key) ? files[key] : undefined;
};
export const isRawAnswer = (answer) => answer !== undefined && (answer.place === 'raw' || answer.isRaw === true);
