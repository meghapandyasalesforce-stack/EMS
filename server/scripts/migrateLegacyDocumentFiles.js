// Run from server/. Without --apply this reports candidates without writing.
// Disk recovery: node scripts/migrateLegacyDocumentFiles.js <orgId> <uploads-directory> [--apply]
// Existing S3 object: node scripts/migrateLegacyDocumentFiles.js <orgId> <documentId> --s3-key <key> [--apply]
import '../loadEnv.js';
import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import s3Client, { S3_BUCKET } from '../config/s3.js';
import { Document } from '../models/document.model.js';
import { buildS3Key, uploadFile } from '../helpers/storageHelper.js';

const legacyPrefix = '/uploads/';
const objectId = /^[a-f\d]{24}$/i;

async function resolveLegacyFile(root, fileUrl) {
    const relative = decodeURIComponent(fileUrl.slice(legacyPrefix.length));
    const candidate = path.resolve(root, relative);
    if (!isInside(root, candidate)) throw new Error('Invalid legacy file path');
    const resolved = await realpath(candidate);
    if (!isInside(root, resolved) || !(await stat(resolved)).isFile()) {
        throw new Error('Invalid legacy file path');
    }
    return resolved;
}

function isInside(root, candidate) {
    const relative = path.relative(root, candidate);
    return Boolean(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function migrate() {
    const args = process.argv.slice(2);
    const apply = args.at(-1) === '--apply';
    if (apply) args.pop();
    const [organizationId, source, option, existingKey] = args;
    const linkExisting = option === '--s3-key';
    if (!objectId.test(organizationId || '') || !source ||
        (linkExisting
            ? args.length !== 4 || !objectId.test(source) || !existingKey?.startsWith(`${organizationId}/`)
            : args.length !== 2)) {
        throw new Error('Usage: <orgId> <uploads-directory> [--apply] or <orgId> <documentId> --s3-key <organization-scoped-key> [--apply]');
    }

    const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!uri || ((apply || linkExisting) && !S3_BUCKET)) {
        throw new Error('Configure MONGO_URI and, for S3 operations, AWS_S3_BUCKET and server AWS credentials');
    }

    const root = linkExisting ? null : await realpath(source);
    if (root && !(await stat(root)).isDirectory()) throw new Error('The uploads source must be a directory');
    await mongoose.connect(uri);
    const query = { organizationId, fileUrl: /^\/uploads\// };
    if (linkExisting) query._id = source;

    let found = 0;
    let failed = 0;
    for await (const doc of Document.find(query).select('fileUrl fileSize mimeType relatedTo relatedId').lean().cursor()) {
        found++;
        try {
            let key = existingKey;
            let size = doc.fileSize;
            if (!linkExisting) {
                const sourceFile = await resolveLegacyFile(root, doc.fileUrl);
                size = (await stat(sourceFile)).size;
                if (!size || (doc.fileSize > 0 && size !== doc.fileSize)) throw new Error('Recovered file size does not match the document');
                if (apply) {
                    const buffer = await readFile(sourceFile);
                    if (buffer.length !== size) throw new Error('Recovered file changed while reading');
                    const hash = createHash('sha256').update(buffer).digest('hex');
                    const owner = doc.relatedTo === 'Employee' ? doc.relatedId : null;
                    key = buildS3Key('document', organizationId, `legacy-${doc._id}-${hash}`, owner);
                    await uploadFile(buffer, key, doc.mimeType || 'application/octet-stream');
                }
            }
            if (key) {
                const object = await s3Client.send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: key }));
                if (!object.ContentLength || (size > 0 && object.ContentLength !== size)) {
                    throw new Error('S3 object size does not match the document');
                }
            }
            if (apply) {
                const result = await Document.updateOne(
                    { _id: doc._id, organizationId, fileUrl: doc.fileUrl },
                    { $set: { fileUrl: key } },
                    { timestamps: false },
                );
                if (result.modifiedCount !== 1) throw new Error('Document changed during migration');
            }
            console.log(`${doc._id}: ${apply ? 'migrated' : 'ready to migrate'}`);
        } catch (error) {
            failed++;
            // Report the document ID and error category without logging file paths or AWS configuration.
            console.error(`${doc._id}: ${error.code || error.name || 'migration failed'}${error.constructor === Error && !error.code ? ` (${error.message})` : ''}`);
        }
    }
    console.log(`${found} legacy records checked, ${failed} failed`);
    if (failed || (linkExisting && !found)) process.exitCode = 1;
}

try {
    await migrate();
} catch (error) {
    console.error(error instanceof mongoose.Error ? error.name : error.message);
    process.exitCode = 1;
} finally {
    await mongoose.disconnect();
}
