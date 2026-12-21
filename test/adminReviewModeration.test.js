import { expect } from 'chai';
import sinon from 'sinon';
import express from 'express';
import request from 'supertest';
import Review from '../src/admin/models/Review.js';
import Appointment from '../src/models/appointmentModel.js';
import AuditLog from '../src/admin/models/AuditLog.js';
import { hideReview } from '../src/admin/controllers/reviewController.js';
import { summarizeAppointmentRatings } from '../src/services/doctorRatingService.js';

describe('review moderation', () => {
  afterEach(() => sinon.restore());
  it('excludes hidden appointment ratings from published summaries', () => {
    const result = summarizeAppointmentRatings([
      { _id: '1', patient: 'p1', counselor: 'd1', doctorRating: { stars: 5, hidden: true } },
      { _id: '2', patient: 'p2', counselor: 'd1', doctorRating: { stars: 3 } },
    ]);
    expect(result.get('d1').ratingCount).to.equal(1);
    expect(result.get('d1').rating).to.equal(3);
  });
  it('requires a reason and logs the admin before hiding a doctor review', async () => {
    const id = '507f1f77bcf86cd799439011';
    const find = sinon.stub(Appointment, 'findById').returns({ lean: async () => ({ _id: id, doctorRating: { stars: 5 } }) });
    const audit = sinon.stub(AuditLog, 'create').resolves({});
    const update = sinon.stub(Appointment, 'findOneAndUpdate').resolves({ _id: id });
    const app = express(); app.use(express.json()); app.put('/:type/:id/hide', (req, res, next) => { req.user = { email: 'admin@example.test' }; next(); }, hideReview);
    await request(app).put(`/doctor/${id}/hide`).send({ reason: 'x' }).expect(400);
    expect(find.called).to.equal(false);
    await request(app).put(`/doctor/${id}/hide`).send({ reason: 'Abusive content' }).expect(200);
    expect(audit.firstCall.args[0]).to.include({ adminEmail: 'admin@example.test', reason: 'Abusive content' });
    expect(update.firstCall.args[1].$set).to.deep.equal({ 'doctorRating.hidden': true });
    expect(audit.calledBefore(update)).to.equal(true);
  });
  it('does not hide if the audit record cannot be saved', async () => {
    const id = '507f1f77bcf86cd799439011';
    sinon.stub(Review, 'findById').returns({ lean: async () => ({ _id: id }) });
    sinon.stub(AuditLog, 'create').rejects(new Error('audit unavailable'));
    const update = sinon.stub(Review, 'findOneAndUpdate');
    const app = express(); app.use(express.json()); app.put('/:type/:id/hide', hideReview);
    await request(app).put(`/consultant/${id}/hide`).send({ reason: 'Abusive content' }).expect(500);
    expect(update.called).to.equal(false);
  });
});
