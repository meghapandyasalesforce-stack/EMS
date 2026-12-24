import { afterEach, expect, it, jest } from '@jest/globals';
import ResumeInboxImport from '../../models/resumeInboxImport.model.js';
import { Candidate } from '../../models/recruitment.model.js';
import { processInboxMessage, selectResumeAttachment } from '../../services/resumeInboxService.js';

const attachment = (fileName, text) => ({
    fileName, contentType: 'text/plain', buffer: Buffer.from(text), size: Buffer.byteLength(text),
});
const statement = attachment('monthly.txt', 'Statement of Account. Opening Balance, posted transactions, closing balance and market alerts for the period.');
const resume = attachment('asha.txt', 'Asha Kumar, Software Engineer. Work Experience: built payroll integrations. Technical Skills: React and Node.js. Education: BSc Computer Science.');

afterEach(() => jest.restoreAllMocks());

it('selects the résumé even when an unrelated attachment comes first', async () => {
    const result = await selectResumeAttachment([statement, resume]);
    expect(result?.attachment).toBe(resume);
    expect(result.resumeText).toContain('asha kumar');
});

it('holds unreadable and ambiguous documents out of candidate imports', async () => {
    expect(await selectResumeAttachment([
        attachment('resume.txt', ''),
        attachment('attachment.txt', 'Please find details of the meeting and the application process attached for your reference.'),
    ])).toBeNull();
});

it('records a skipped email before creating a candidate', async () => {
    jest.spyOn(ResumeInboxImport, 'findOne').mockResolvedValue(null);
    const writeImport = jest.spyOn(ResumeInboxImport, 'findOneAndUpdate').mockResolvedValue({ status: 'skipped' });
    const saveCandidate = jest.spyOn(Candidate.prototype, 'save').mockResolvedValue(null);

    const result = await processInboxMessage('org', {
        messageId: 'statement-1',
        fromAddress: 'statements@example.com',
        subject: 'Monthly statement',
        attachments: [statement],
    });
    expect(result).toMatchObject({ skipped: true, reason: 'not_a_resume' });
    expect(saveCandidate).not.toHaveBeenCalled();
    expect(writeImport).toHaveBeenCalledWith(
        { organizationId: 'org', messageId: 'statement-1' },
        expect.objectContaining({ status: 'skipped', failureReason: expect.stringContaining('No recognizable resume') }),
        expect.objectContaining({ upsert: true }),
    );
});
