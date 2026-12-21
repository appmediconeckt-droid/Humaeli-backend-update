import { expect } from 'chai';
import sinon from 'sinon';
import Appointment from '../src/models/appointmentModel.js';
import WalkinAppointment from '../src/models/walkinAppointmentModel.js';
import { submitDoctorRating, changeAppointmentRating } from '../src/controllers/doctorRatingController.js';
import { doctorRatingRepository, summarizeAppointmentRatings } from '../src/services/doctorRatingService.js';
import { walkinRatingSchemaRepository } from '../src/services/walkinRatingService.js';

describe('Walk-in reviews', () => {
  const id = '507f1f77bcf86cd799439011', patient = '507f1f77bcf86cd799439012', doctor = '507f1f77bcf86cd799439013';
  const chain = value => ({ lean: async () => value });
  const response = () => ({ status: sinon.stub().returnsThis(), json: sinon.spy() });
  beforeEach(() => {
    sinon.stub(walkinRatingSchemaRepository, 'query').resolves([[{ Field: 'present' }]]);
    sinon.stub(doctorRatingRepository, 'connection').resolves({ query: sinon.stub().resolves([[{ acquired: 1 }]]), release() {} });
  });
  afterEach(() => sinon.restore());
  const req = () => ({ method: 'POST', params: { id }, query: { source: 'walkin' }, user: { _id: patient, role: 'user' }, body: { rating: 5, review: ' Helpful ' } });
  it('saves a completed, owned walk-in visit', async () => {
    const visit = { _id: id, patient_id: patient, doctor_id: doctor, appointment_status: 'completed' };
    sinon.stub(WalkinAppointment, 'findOne').callsFake(filter => chain(filter.doctorRating ? null : visit));
    sinon.stub(Appointment, 'exists').resolves(null);
    const update = sinon.stub(WalkinAppointment, 'updateOne').resolves({ matchedCount: 1 });
    const res = response(); await submitDoctorRating(req(), res);
    expect(res.status.calledWith(201)).to.equal(true);
    expect(update.firstCall.args[1].$set.doctorRating).to.include({ stars: 5, review: 'Helpful' });
  });
  it('rejects a visit that does not belong to the patient', async () => {
    sinon.stub(WalkinAppointment, 'findOne').returns(chain(null));
    const res = response(); await submitDoctorRating(req(), res);
    expect(res.status.calledWith(404)).to.equal(true);
  });
  it('rejects a visit that has not been completed', async () => {
    sinon.stub(WalkinAppointment, 'findOne').returns(chain({ _id: id, patient_id: patient, doctor_id: doctor, appointment_status: 'booked' }));
    const res = response(); await submitDoctorRating(req(), res);
    expect(res.status.calledWith(400)).to.equal(true);
  });
  it('rejects a duplicate from an online appointment', async () => {
    sinon.stub(WalkinAppointment, 'findOne').returns(chain({ _id: id, patient_id: patient, doctor_id: doctor, appointment_status: 'completed' }));
    sinon.stub(Appointment, 'exists').resolves({ _id: id });
    const res = response(); await submitDoctorRating(req(), res);
    expect(res.status.calledWith(409)).to.equal(true);
  });
  it('does not allow editing a hidden review', async () => {
    sinon.stub(WalkinAppointment, 'findOne').returns(chain({ doctor_id: doctor, doctorRating: { stars: 5, hidden: true } }));
    const request = req(); request.method = 'PATCH'; request.params.type = 'doctor';
    const res = response(); await changeAppointmentRating(request, res);
    expect(res.status.calledWith(404)).to.equal(true);
  });
  it('deduplicates online and walk-in rows for the same patient', () => {
    const rows = [{ patient, counselor: doctor, doctorRating: { stars: 5, submittedAt: '2026-01-01' } }, { patient, counselor: doctor, doctorRating: { stars: 1, submittedAt: '2026-02-01' } }];
    expect(summarizeAppointmentRatings(rows).get(doctor)).to.include({ rating: 5, ratingCount: 1 });
  });
});
