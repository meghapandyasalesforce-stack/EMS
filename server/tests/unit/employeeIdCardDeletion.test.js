import { afterEach, describe, expect, it, jest } from '@jest/globals';
import Employee from '../../models/employee.model.js';
import IdCard from '../../models/idCard.model.js';
import { deleteEmployeeWithIdCards, suspendEmployeeIdCards, revokeEmployeeIdCardsOnTermination, processScheduledIdCardRevocations } from '../../services/employeeService.js';
import { getAllIdCards, updateIdCard } from '../../controllers/admin/idCardController.js';

afterEach(() => jest.restoreAllMocks());

describe('ID cards after employee deletion', () => {
    it('waits for the employee’s cards to be cancelled within the same organization', async () => {
        const employee = { _id: 'employee', organizationId: 'org' };
        const lean = jest.fn().mockResolvedValue(employee);
        const select = jest.fn().mockReturnValue({ lean });
        const remove = jest.spyOn(Employee, 'findOneAndDelete').mockReturnValue({ select });
        const update = jest.spyOn(IdCard, 'updateMany').mockImplementation(async () => {
            expect(lean).toHaveBeenCalled();
            return { modifiedCount: 2 };
        });

        await expect(deleteEmployeeWithIdCards('employee', 'org')).resolves.toBe(employee);
        expect(remove).toHaveBeenCalledWith({ _id: 'employee', organizationId: 'org' });
        expect(update).toHaveBeenCalledWith(
            { employeeId: 'employee', organizationId: 'org', status: { $in: ['active', 'suspended'] } },
            { $set: { status: 'cancelled' } },
        );
    });

    it('retries card cancellation even when the employee was already deleted', async () => {
        jest.spyOn(Employee, 'findOneAndDelete').mockReturnValue({
            select: () => ({ lean: async () => null }),
        });
        const update = jest.spyOn(IdCard, 'updateMany')
            .mockRejectedValueOnce(new Error('Write failed'))
            .mockResolvedValueOnce({ modifiedCount: 1 });

        await expect(deleteEmployeeWithIdCards('employee', 'org')).rejects.toThrow('Write failed');
        await expect(deleteEmployeeWithIdCards('employee', 'org')).resolves.toBeNull();
        expect(update).toHaveBeenCalledTimes(2);
    });

    it.each([undefined, 'active', 'cancelled'])('hides cards with no employee for status %s', async (status) => {
        const cardStatus = status || 'cancelled';
        const find = jest.spyOn(IdCard, 'find').mockReturnValue({
            populate: () => ({
                sort: () => ({
                    lean: async () => [
                        { _id: 'live', employeeId: { _id: 'employee' }, status: cardStatus },
                        { _id: 'deleted', employeeId: null, status: cardStatus },
                    ],
                }),
            }),
        });
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
        await getAllIdCards({ organizationId: 'org', query: { status } }, res);

        expect(find).toHaveBeenCalledWith({ organizationId: 'org' });
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json.mock.calls[0][0].data.map(card => card._id)).toEqual(['live']);
    });

    it('suspends only active cards within the employee organization', async () => {
        const update = jest.spyOn(IdCard, 'updateMany').mockResolvedValue({});
        await suspendEmployeeIdCards('employee', 'org');
        expect(update).toHaveBeenCalledWith(
            { employeeId: 'employee', organizationId: 'org', status: 'active' },
            { $set: { status: 'suspended' } },
        );
    });

    it('schedules future revocation and cancels cards once the date is effective', async () => {
        const update = jest.spyOn(IdCard, 'updateMany').mockResolvedValue({});
        const date = new Date('2026-12-23');
        await revokeEmployeeIdCardsOnTermination('employee', 'org', date, new Date('2026-12-22'));
        expect(update).toHaveBeenLastCalledWith(
            { employeeId: 'employee', organizationId: 'org' },
            { $set: { terminationRevocationAt: date } },
        );
        await processScheduledIdCardRevocations(date);
        expect(update).toHaveBeenLastCalledWith(
            { terminationRevocationAt: { $lte: date }, status: { $ne: 'cancelled' } },
            { $set: { status: 'cancelled' } },
        );
        await revokeEmployeeIdCardsOnTermination('employee', 'org', date, date);
        expect(update).toHaveBeenLastCalledWith(
            { employeeId: 'employee', organizationId: 'org' },
            { $set: { terminationRevocationAt: date, status: 'cancelled' } },
        );
    });

    it('rejects reactivation of a terminated card after the employee is rehired', async () => {
        jest.spyOn(IdCard, 'findOne').mockResolvedValue({
            _id: 'card', employeeId: 'employee', organizationId: 'org',
            status: 'cancelled', terminationRevocationAt: new Date('2020-01-01'),
        });
        jest.spyOn(Employee, 'findOne').mockReturnValue({
            select: () => ({ lean: async () => ({ active: true, status: 'active' }) }),
        });
        jest.spyOn(IdCard, 'updateOne').mockResolvedValue({});
        const activate = jest.spyOn(IdCard, 'findOneAndUpdate');
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

        await updateIdCard({
            params: { id: 'card' }, body: { status: 'active' },
            user: { _id: 'admin', organizationId: 'org' },
        }, res);

        expect(res.status).toHaveBeenCalledWith(409);
        expect(activate).not.toHaveBeenCalled();
    });

    it('rejects reactivation after employee deletion', async () => {
        jest.spyOn(IdCard, 'findOne').mockResolvedValue({
            _id: 'card', employeeId: 'deleted', organizationId: 'org',
        });
        jest.spyOn(Employee, 'findOne').mockReturnValue({ select: () => ({ lean: async () => null }) });
        jest.spyOn(IdCard, 'updateOne').mockResolvedValue({ modifiedCount: 0 });
        const activate = jest.spyOn(IdCard, 'findOneAndUpdate');
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

        await updateIdCard({
            params: { id: 'card' },
            body: { status: 'active' },
            user: { _id: 'admin', organizationId: 'org' },
        }, res);

        expect(res.status).toHaveBeenCalledWith(409);
        expect(activate).not.toHaveBeenCalled();
    });
});
