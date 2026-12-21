import { expect } from 'chai';
import sinon from 'sinon';
import User from '../src/models/userModel.js';
import { updateLocation, locationDependencies } from '../src/controllers/locationController.js';
import { chatPushData } from '../src/services/notificationService.js';
import { getMyPrescriptions } from '../src/controllers/prescriptionController.js';
import Prescription from '../src/models/Prescription.js';
import Appointment from '../src/models/appointmentModel.js';
import WalkinAppointment from '../src/models/walkinAppointmentModel.js';
import { FollowUp } from '../src/models/clinicModels.js';

describe('Patient API contract repairs', () => {
  afterEach(() => sinon.restore());
  it('allows only navigation metadata in chat push data', () => {
    expect(chatPushData({ chatId: 'chat', senderName: 'Doctor', body: 'private', message: 'private', content: 'private', text: 'private' })).to.deep.equal({ chatId: 'chat', senderName: 'Doctor' });
  });
  it('returns coordinates before reverse geocoding finishes and scopes the later update to the saved capture', async () => {
    let finish;
    sinon.stub(locationDependencies, 'reverseGeocode').returns(new Promise(resolve => { finish = resolve; }));
    let captured;
    sinon.stub(User, 'findByIdAndUpdate').callsFake((id, update) => {
      captured = update.$set['locationData.current'];
      return { select: async () => ({ _id: id, role: 'user', locationData: { current: captured } }) };
    });
    const update = sinon.stub(User, 'updateOne').resolves({ matchedCount: 1 });
    const res = { status: sinon.stub().returnsThis(), json: sinon.spy() };
    await updateLocation({ body: { latitude: 20, longitude: 73 }, user: { _id: 'patient' }, headers: {}, socket: {} }, res);
    expect(res.json.calledOnce).to.equal(true);
    expect(captured.coordinates).to.deep.equal([73, 20]);
    await new Promise(resolve => setImmediate(resolve));
    expect(update.called).to.equal(false);
    finish({ city: 'City' });
    await new Promise(resolve => setImmediate(resolve));
    expect(update.firstCall.args[0]).to.include({ _id: 'patient', 'locationData.current.capturedAt': captured.capturedAt });
    expect(update.firstCall.args[1].$set['locationData.current.city']).to.equal('City');
  });
  it('includes a linked walk-in follow-up on the individual prescription', async () => {
    const chain = rows => ({ sort() { return this; }, lean: async () => rows });
    sinon.stub(Prescription, 'find').returns(chain([]));
    sinon.stub(Appointment, 'find').returns(chain([]));
    sinon.stub(WalkinAppointment, 'find').returns(chain([{ _id: 'visit', patient_id: 'patient', doctor_id: 'doctor', appointment_status: 'completed', appointment_date: '2026-12-15' }]));
    sinon.stub(FollowUp, 'find').returns(chain([{ _id: 'follow', walkin_id: 'visit', patient_id: 'patient', doctor_id: 'doctor', follow_up_date: '2026-12-16', reason: 'Review' }]));
    sinon.stub(User, 'find').returns(chain([{ _id: 'doctor', fullName: 'Doctor' }]));
    sinon.stub(User, 'findById').returns({ lean: async () => ({ fullName: 'Patient' }) });
    const res = { status: sinon.stub().returnsThis(), json: sinon.spy() };
    await getMyPrescriptions({ user: { _id: 'patient', role: 'user' } }, res);
    const prescription = res.json.firstCall.args[0].prescriptions[0];
    expect(prescription).to.include({ visitSource: 'walkin', followUpRequired: true, followUpDate: '2026-12-16' });
    expect(prescription.followUps[0]).to.include({ id: 'follow', reason: 'Review' });
  });
});
