import { expect } from 'chai';
import sinon from 'sinon';
import { reconcileFollowUp, resolveFollowUpStatus } from '../src/services/followUpLifecycle.js';
import Appointment from '../src/models/appointmentModel.js';
import { FollowUp, WalkinAppointment } from '../src/models/clinicModels.js';
import { sameWalkinPatient } from '../src/controllers/followupController.js';

describe('Follow-up lifecycle', () => {
  const row = { status: 'upcoming', follow_up_date: '2026-12-01T00:00:00+05:30' };
  it('uses the India calendar day for upcoming, due and missed', () => {
    expect(resolveFollowUpStatus(row, null, '2026-11-30')).to.equal('upcoming');
    expect(resolveFollowUpStatus(row, null, '2026-12-01')).to.equal('due_today');
    expect(resolveFollowUpStatus(row, null, '2026-12-02')).to.equal('missed');
  });
  it('keeps a future booked appointment booked after the original date', () => {
    expect(resolveFollowUpStatus(row, { status: 'confirmed', appointment_date: '2026-12-05' }, '2026-12-02')).to.equal('booked');
    expect(resolveFollowUpStatus(row, { status: 'confirmed', appointment_date: '2026-12-01' }, '2026-12-02')).to.equal('missed');
    expect(resolveFollowUpStatus(row, { status: 'confirmed', appointment_date: '2026-12-01', checked_in_at: new Date() }, '2026-12-02')).to.equal('arrived');
  });
  it('maps both online and walk-in visit states', () => {
    expect(resolveFollowUpStatus(row, { queue_status: 'waiting' })).to.equal('arrived');
    expect(resolveFollowUpStatus(row, { appointment_status: 'in-progress' })).to.equal('in_progress');
    expect(resolveFollowUpStatus(row, { status: 'completed' })).to.equal('completed');
  });
  it('preserves cancelled and completed follow-ups', () => {
    expect(resolveFollowUpStatus({ ...row, status: 'cancelled' }, null)).to.equal('cancelled');
    expect(resolveFollowUpStatus({ ...row, status: 'completed' }, null)).to.equal('completed');
  });
  it('returns to date-based status when a booking is cancelled', () => {
    expect(resolveFollowUpStatus(row, { status: 'canceled' }, '2026-12-01')).to.equal('due_today');
  });
  it('requires both name and phone to match for an accountless walk-in', () => {
    const previous = { patient_name: 'Riya Sharma', phone_number: '+91 9876543210' };
    expect(sameWalkinPatient(previous, { patient_name: 'riya  sharma', phone_number: '9876543210' })).to.equal(true);
    expect(sameWalkinPatient(previous, { patient_name: 'Another Person', phone_number: '9876543210' })).to.equal(false);
    expect(sameWalkinPatient(previous, { patient_name: 'Riya Sharma', phone_number: '9876543211' })).to.equal(false);
  });
  it('does not alter a follow-up when its linked appointment is missing', async () => {
    const find = sinon.stub(Appointment, 'findById').returns({ lean: async () => null });
    const update = sinon.stub(FollowUp, 'findOneAndUpdate');
    try {
      const linked = { ...row, _id: 'followup', status: 'booked', follow_up_appointment_id: 'visit' };
      expect(await reconcileFollowUp(linked, '2026-12-02')).to.equal(linked);
      expect(update.called).to.equal(false);
    } finally { find.restore(); update.restore(); }
  });
  it('records completion for an explicitly linked walk-in visit', async () => {
    const find = sinon.stub(WalkinAppointment, 'findById').returns({ lean: async () => ({ appointment_status: 'completed' }) });
    const update = sinon.stub(FollowUp, 'findOneAndUpdate').resolves({ status: 'completed' });
    try {
      await reconcileFollowUp({ ...row, _id: 'followup', status: 'booked', follow_up_walkin_id: 'visit' });
      expect(update.firstCall.args[0]).to.include({ _id: 'followup', status: 'booked', follow_up_walkin_id: 'visit' });
      expect(update.firstCall.args[1].$set.status).to.equal('completed');
      expect(update.firstCall.args[1].$set.completed_at).to.be.instanceOf(Date);
    } finally { find.restore(); update.restore(); }
  });
});
