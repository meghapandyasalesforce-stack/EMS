import { afterEach, expect, it, jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import { Readable } from 'node:stream';
import { Candidate } from '../../models/recruitment.model.js';
import s3Client from '../../config/s3.js';
import { downloadCandidateResume } from '../../controllers/recruitment/recruitmentController.js';

const organizationId = '660000000000000000000001';
const candidateId = '660000000000000000000002';
const app = express();
app.get('/candidates/:id/resume', (req, res, next) => {
    req.organizationId = organizationId;
    next();
}, downloadCandidateResume);

afterEach(() => jest.restoreAllMocks());

it.each([
    ['1', 'inline'],
    ['0', 'attachment'],
])('serves private PDF bytes with inline=%s', async (inline, disposition) => {
    const key = `${organizationId}/resumes/example.pdf`;
    const find = jest.spyOn(Candidate, 'findOne').mockReturnValue({
        select: () => ({ lean: async () => ({ resume: { url: key, fileName: 'example.pdf' } }) }),
    });
    const storage = jest.spyOn(s3Client, 'send').mockResolvedValue({
        Body: Readable.from([Buffer.from('%PDF-example')]),
        ContentType: 'application/octet-stream',
    });

    await request(app).get(`/candidates/${candidateId}/resume?inline=${inline}`)
        .expect(200)
        .expect('Content-Type', 'application/pdf')
        .expect('Content-Disposition', `${disposition}; filename="example.pdf"`)
        .expect('Cache-Control', 'private, no-store');
    expect(find).toHaveBeenCalledWith({ _id: candidateId, organizationId });
    expect(storage.mock.calls[0][0].input.Key).toBe(key);
});

it('does not read another organization’s resume key', async () => {
    jest.spyOn(Candidate, 'findOne').mockReturnValue({
        select: () => ({ lean: async () => ({ resume: { url: 'another-org/resumes/example.pdf' } }) }),
    });
    const storage = jest.spyOn(s3Client, 'send');

    await request(app).get(`/candidates/${candidateId}/resume`).expect(404);
    expect(storage).not.toHaveBeenCalled();
});
