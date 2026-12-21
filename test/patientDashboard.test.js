import { expect } from 'chai';
import sinon from 'sinon';
import { getPatientDashboard, patientDashboardSources } from '../src/controllers/patientDashboardController.js';
import Appointment from '../src/models/appointmentModel.js';
import WalkinAppointment from '../src/models/walkinAppointmentModel.js';
import { getPool } from '../src/config/mysql.js';
import { ObjectId } from 'bson';

describe('patient dashboard summary', () => {
  afterEach(() => sinon.restore());

  it('loads each section for the authenticated user and returns private data', async () => {
    const values = { appointments: [{ id: 'a' }], queue: [], vitals: null, followups: [], wallet: { balance: 50 } };
    for (const [name, value] of Object.entries(values)) sinon.stub(patientDashboardSources, name).resolves(value);
    const res = { set: sinon.spy(), json: sinon.spy(), status: sinon.stub().returnsThis() };
    await getPatientDashboard({ user: { _id: 'patient-1' }, query: { userId: 'another-user' } }, res);
    for (const source of Object.values(patientDashboardSources)) expect(source.calledOnceWith('patient-1')).to.equal(true);
    expect(res.json.firstCall.args[0]).to.deep.equal({ success: true, data: values, errors: {} });
    expect(res.set.calledWith('Cache-Control', 'private, no-store')).to.equal(true);
  });

  it('reports a failed section while retaining successful sections', async () => {
    for (const name of Object.keys(patientDashboardSources)) sinon.stub(patientDashboardSources, name).resolves([]);
    patientDashboardSources.wallet.rejects(new Error('database unavailable'));
    sinon.stub(console, 'error');
    const res = { set: sinon.spy(), json: sinon.spy(), status: sinon.stub().returnsThis() };
    await getPatientDashboard({ user: { _id: 'patient-1' } }, res);
    const result = res.json.firstCall.args[0];
    expect(result.data.wallet).to.equal(null);
    expect(result.data.appointments).to.deep.equal([]);
    expect(result.errors).to.deep.equal({ wallet: 'Unable to load this section' });
  });

  it('passes a string patient ID to every dashboard data source', async () => {
    for (const name of Object.keys(patientDashboardSources)) sinon.stub(patientDashboardSources, name).resolves(null);
    const patientId = new ObjectId('6b1a3c06c9f41502319e71e6');
    const res = { set: sinon.spy(), json: sinon.spy(), status: sinon.stub().returnsThis() };
    await getPatientDashboard({ user: { _id: patientId } }, res);
    for (const source of Object.values(patientDashboardSources)) expect(source.calledOnceWith(patientId.toString())).to.equal(true);
  });

  it('keeps the patient WHERE filter for ObjectId walk-in queries', async () => {
    const sql = sinon.stub(getPool(), 'query').resolves([[]]);
    const patientId = new ObjectId('6b1a3c06c9f41502319e71e6');
    await WalkinAppointment.find({ patient_id: patientId }).lean();
    expect(sql.firstCall.args[0]).to.include('WHERE `patient_id` = ?');
    expect(sql.firstCall.args[1]).to.deep.equal([patientId.toString()]);
  });

  it('returns null when the patient has no recorded measurements', async () => {
    const online = sinon.stub(Appointment, 'find').returns({ select: () => ({ lean: async () => [{ _id: 'a', vitals: {} }] }) });
    const walkins = sinon.stub(WalkinAppointment, 'find').returns({ lean: async () => [] });
    expect(await patientDashboardSources.vitals('patient-1')).to.equal(null);
    expect(online.firstCall.args[0]).to.deep.equal({ patient: 'patient-1' });
    expect(walkins.firstCall.args[0]).to.deep.equal({ patient_id: 'patient-1' });
  });

  it('rejects measurements from another patient even if a database query returns them', async () => {
    sinon.stub(Appointment, 'find').returns({ select: () => ({ lean: async () => [{ _id: 'other-online', patient: 'patient-2', appointment_date: '2026-10-03', vitals: { pulse: 90 } }] }) });
    sinon.stub(WalkinAppointment, 'find').returns({ lean: async () => [{ _id: 'other-walkin', patient_id: 'patient-2', appointment_date: '2026-10-04', vitals: { pulse: 80 } }] });
    expect(await patientDashboardSources.vitals('patient-1')).to.equal(null);
  });

  it('returns the latest recorded visit without carrying older measurements into it', async () => {
    sinon.stub(Appointment, 'find').returns({ select: () => ({ lean: async () => [
      { _id: 'old', patient: 'patient-1', appointment_date: '2026-10-01', vitals: { pulse: 70, recorded_at: '2026-10-01T10:00:00Z' } },
      { _id: 'new', patient: 'patient-1', appointment_date: '2026-10-02', vitals: { weight: 65, recorded_at: '2026-10-02T10:00:00Z' } },
    ] }) });
    sinon.stub(WalkinAppointment, 'find').returns({ lean: async () => [] });
    const latest = await patientDashboardSources.vitals('patient-1');
    expect(latest.appointmentId).to.equal('new');
    expect(latest.vitals.weight).to.equal(65);
    expect(latest.vitals).not.to.have.property('pulse');
  });

  it('rejects requests without a patient identity', async () => {
    const res = { status: sinon.stub().returnsThis(), json: sinon.spy() };
    await getPatientDashboard({}, res);
    expect(res.status.calledOnceWith(401)).to.equal(true);
  });
});
