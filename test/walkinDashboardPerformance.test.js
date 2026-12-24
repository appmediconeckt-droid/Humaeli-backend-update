import { expect } from 'chai';
import sinon from 'sinon';
import User from '../src/models/userModel.js';
import { DoctorBreak, WalkinAppointment } from '../src/models/clinicModels.js';
import { getWalkinAppointments } from '../src/controllers/walkinAppointmentController.js';

describe('Walk-in appointment list break lookup', () => {
  afterEach(() => sinon.restore());
  it('reads the active break once and applies it to every appointment', async () => {
    sinon.stub(User, 'findById').returns({ select: async () => ({ role: 'doctor', isActive: true }) });
    sinon.stub(WalkinAppointment, 'find').returns({ sort: () => ({ lean: async () => [
      { _id: 'one', appointment_date: '2026-12-24', appointment_time: '10:00' },
      { _id: 'two', appointment_date: '2026-12-24', appointment_time: '11:00' },
    ] }) });
    const lookup = sinon.stub(DoctorBreak, 'findOne').resolves({ _id: 'break', started_at: new Date('2099-01-01T00:00:00Z'), planned_minutes: 30 });
    let response;
    await getWalkinAppointments({ user: { _id: 'doctor', role: 'doctor' }, query: {}, body: {} }, { setHeader() {}, json(value) { response = value; } });
    expect(lookup.calledOnce).to.equal(true);
    expect(response.data).to.have.length(2);
    expect(response.data.every(row => row.delay_minutes > 0)).to.equal(true);
  });
});
