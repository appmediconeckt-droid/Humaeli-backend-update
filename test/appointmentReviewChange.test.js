import { expect } from 'chai';
import sinon from 'sinon';
import Appointment from '../src/models/appointmentModel.js';
import { changeAppointmentRating } from '../src/controllers/doctorRatingController.js';

describe('appointment review changes', () => {
  const id = '507f1f77bcf86cd799439011';
  const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
  afterEach(() => sinon.restore());
  it('scopes edits to the owner and excludes hidden reviews', async () => {
    const update = sinon.stub(Appointment, 'findOneAndUpdate').resolves(null);
    const res = response();
    await changeAppointmentRating({ params: { id, type: 'doctor' }, user: { _id: id }, method: 'PATCH', body: { rating: 4, review: 'Good' } }, res);
    expect(res.statusCode).to.equal(404);
    expect(update.firstCall.args[0]).to.include({ patient: id });
    expect(update.firstCall.args[0]['doctorRating.hidden']).to.deep.equal({ $ne: true });
  });
  it('also prevents deletion of hidden reviews', async () => {
    const update = sinon.stub(Appointment, 'findOneAndUpdate').resolves(null);
    await changeAppointmentRating({ params: { id, type: 'clinic' }, user: { _id: id }, method: 'DELETE' }, response());
    expect(update.firstCall.args[0]['clinicRating.hidden']).to.deep.equal({ $ne: true });
  });
});
