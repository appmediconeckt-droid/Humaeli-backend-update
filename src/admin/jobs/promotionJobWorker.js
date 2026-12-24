import PromotionJob from '../models/PromotionJob.js';
import { sendPromotionNotificationToMainBackend } from '../services/mainBackendNotificationClient.js';

let running = false;
let timer;

export async function processPromotionJobs({ deliver = sendPromotionNotificationToMainBackend } = {}) {
  if (running) return;
  running = true;
  try {
    // Never automatically resend interrupted jobs: some recipients may already
    // have received them. Mark them failed so an admin can investigate.
    await PromotionJob.updateMany({ status: 'processing', startedAt: { $lt: new Date(Date.now() - 2 * 60 * 60 * 1000) } }, { $set: { status: 'failed', error: 'Delivery interrupted or timed out; some recipients may already have received it.', finishedAt: new Date() } });
    while (true) {
      const job = await PromotionJob.findOneAndUpdate({ status: 'queued' }, { $set: { status: 'processing', startedAt: new Date() } }, { sort: { createdAt: 1 }, returnDocument: 'after' });
      if (!job) break;
      try {
        const result = await deliver(job.payload);
        await PromotionJob.updateOne({ _id: job._id, status: 'processing' }, { $set: { status: result.success ? 'completed' : 'failed', deliveredCount: result.body?.deliveredCount || 0, failedCount: result.body?.failedCount || 0, error: result.success ? null : 'Some notifications could not be delivered.', finishedAt: new Date() } });
      } catch (error) {
        console.error('Promotion delivery failed:', error.message);
        await PromotionJob.updateOne({ _id: job._id, status: 'processing' }, { $set: { status: 'failed', error: 'Promotion delivery failed; some recipients may already have received it.', finishedAt: new Date() } });
      }
    }
  } finally { running = false; }
}

export function startPromotionJobWorker() {
  if (timer) return;
  const run = () => processPromotionJobs().catch(error => console.error('Promotion worker failed:', error.message));
  timer = setInterval(run, 15000);
  timer.unref?.();
  void run();
}
