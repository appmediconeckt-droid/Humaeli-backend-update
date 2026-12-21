import { expect } from 'chai';
import sinon from 'sinon';
import express from 'express';
import request from 'supertest';
import Review from '../src/admin/models/Review.js';
import Appointment from '../src/models/appointmentModel.js';
import { getAllReviews } from '../src/admin/controllers/reviewController.js';

describe('admin reviews from all sources', () => {
  afterEach(() => sinon.restore());
  it('merges, sorts and filters consultant, doctor and clinic ratings before pagination', async () => {
    const query = data => ({ populate() { return this; }, select() { return this; }, lean: async () => data });
    sinon.stub(Review, 'find').returns(query([{ _id: 'r1', stars: 4, review: 'Consultation', userId: { fullName: 'User' }, counselorId: { fullName: 'Counselor' }, createdAt: '2026-01-01' }]));
    sinon.stub(Appointment, 'find').returns(query([{ _id: 'a1', patient: { fullName: 'User' }, counselor: { fullName: 'Doctor' }, clinic_id: { clinic_name: 'Clinic' }, doctorRating: { stars: 5, review: 'Good doctor', submittedAt: '2026-01-03' }, clinicRating: { stars: 3, review: 'Good clinic', submittedAt: '2026-01-02' } }]));
    const app = express(); app.get('/reviews', getAllReviews);
    const all = await request(app).get('/reviews?limit=2').expect(200);
    expect(all.body.stats).to.deep.equal({ total: 3, averageRating: 4 });
    expect(all.body.data.map(item => item.type)).to.deep.equal(['doctor', 'clinic']);
    expect(all.body.data[1].target.fullName).to.equal('Clinic');
    expect(all.body.data[0].status).to.equal(null);
    const filtered = await request(app).get('/reviews?type=clinic&search=clinic&rating=3').expect(200);
    expect(filtered.body.pagination.total).to.equal(1);
    expect(filtered.body.data[0].user.fullName).to.equal('User');
    const moderated = await request(app).get('/reviews?status=approved').expect(200);
    expect(moderated.body.data.map(item => item.type)).to.deep.equal(['consultant']);
  });
});
