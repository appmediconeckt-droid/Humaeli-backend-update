import { expect } from 'chai';
import sinon from 'sinon';
import PromotionJob from '../src/admin/models/PromotionJob.js';
import { sendPromotionNotification, getPromotionJob } from '../src/admin/controllers/notificationController.js';
import { processPromotionJobs } from '../src/admin/jobs/promotionJobWorker.js';

const id = '65f000000000000000000001';
const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(data) { this.body = data; return this; } });

describe('Promotion jobs', () => {
  afterEach(() => sinon.restore());
  it('returns queued status only after the request is saved', async () => {
    const create = sinon.stub(PromotionJob, 'create').resolves({ _id: id });
    const res = response();
    await sendPromotionNotification({ user: { email: 'admin@example.com' }, body: { audience: 'all_users', title: 'Hello', body: 'News', notificationType: 'promotion' } }, res);
    expect(res.statusCode).to.equal(202);
    expect(res.body.data).to.include({ jobId: id, status: 'queued' });
    expect(create.firstCall.args[0].payload).to.include({ audience: 'all_users', title: 'Hello' });
  });

  it('does not report acceptance if the job cannot be saved', async () => {
    sinon.stub(PromotionJob, 'create').rejects(new Error('database unavailable'));
    const res = response();
    await sendPromotionNotification({ body: { audience: 'all_users', title: 'Hello', body: 'News' } }, res);
    expect(res.statusCode).to.equal(500);
    expect(res.body.success).to.equal(false);
  });

  it('returns delivery status without exposing the stored payload', async () => {
    sinon.stub(PromotionJob, 'findById').returns({ lean: async () => ({ _id: id, status: 'completed', deliveredCount: 2, failedCount: 0, payload: { title: 'private' } }) });
    const res = response();
    await getPromotionJob({ params: { id } }, res);
    expect(res.body.data).to.include({ jobId: id, status: 'completed', deliveredCount: 2 });
    expect(res.body.data).not.to.have.property('payload');
  });

  it('claims a queued job and records the actual delivery result', async () => {
    sinon.stub(PromotionJob, 'updateMany').resolves({});
    const claim = sinon.stub(PromotionJob, 'findOneAndUpdate');
    claim.onFirstCall().resolves({ _id: id, payload: { audience: 'all_users' } });
    claim.onSecondCall().resolves(null);
    const update = sinon.stub(PromotionJob, 'updateOne').resolves({});
    await processPromotionJobs({ deliver: async () => ({ success: false, body: { deliveredCount: 2, failedCount: 1 } }) });
    expect(update.firstCall.args[0]).to.deep.equal({ _id: id, status: 'processing' });
    expect(update.firstCall.args[1].$set).to.include({ status: 'failed', deliveredCount: 2, failedCount: 1 });
  });
});
