import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const roots = [
    '../private/resumes/',
    '../public/uploads/resumes/',
    '../uploads/resumes/',
].map(directory => fileURLToPath(new URL(directory, import.meta.url)));

export function localResumeFilename(url) {
    const match = /^\/uploads\/resumes\/([^/]+)$/.exec(url);
    return match && /^[\w .()-]+\.(pdf|docx?)$/i.test(match[1]) ? match[1] : null;
}

export function findLocalResume(filename) {
    for (const root of roots) {
        const file = path.join(root, filename);
        if (fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return file;
    }
    return null;
}
