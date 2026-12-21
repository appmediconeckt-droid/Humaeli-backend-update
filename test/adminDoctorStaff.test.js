import { expect } from 'chai';
import sinon from 'sinon';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import User from '../src/models/userModel.js';
import { Clinic } from '../src/models/clinicModels.js';
import routes from '../src/admin/routes/doctorStaffRoutes.js';

describe('admin doctor and staff listing', () => {
  let sandbox, app, oldEmail, oldSecret, token;
  beforeEach(() => {
    sandbox = sinon.createSandbox();
    sandbox.stub(Clinic, 'find').returns({ select() { return this; }, lean: async () => [{ _id: 'c1', doctor_id: 'd1', clinic_name: 'City Clinic' }] });
    oldEmail = process.env.ADMIN_EMAIL; oldSecret = process.env.ADMIN_JWT_SECRET;
    process.env.ADMIN_EMAIL = 'admin@example.test'; process.env.ADMIN_JWT_SECRET = 'test-secret';
    token = jwt.sign({ email: process.env.ADMIN_EMAIL }, process.env.ADMIN_JWT_SECRET);
    app = express(); app.use('/api/admin/doctor-staff', routes);
  });
  afterEach(() => {
    sandbox.restore();
    if (oldEmail === undefined) delete process.env.ADMIN_EMAIL; else process.env.ADMIN_EMAIL = oldEmail;
    if (oldSecret === undefined) delete process.env.ADMIN_JWT_SECRET; else process.env.ADMIN_JWT_SECRET = oldSecret;
  });
  it('requires an admin token', async () => {
    await request(app).get('/api/admin/doctor-staff').expect(401);
  });
  it('groups staff under the assigned doctor and keeps doctors with no staff', async () => {
    const doctors = [{ _id: 'd1', fullName: 'Doctor One', profilePhoto: { url: 'https://example.test/doctor.jpg' } }, { _id: 'd2', fullName: 'Doctor Two' }];
    const staff = [{ _id: 's1', fullName: 'Nurse', role: 'nurse', assignedDoctor: 'd1', clinic_id: 'c1', isActive: false, profilePhoto: { url: 'https://example.test/staff.jpg' } }];
    const doctorQuery = { select: sinon.stub().returnsThis(), sort: sinon.stub().returnsThis(), skip: sinon.stub().returnsThis(), limit: sinon.stub().returnsThis(), lean: sinon.stub().resolves(doctors) };
    const staffQuery = { select: sinon.stub().returnsThis(), sort: sinon.stub().returnsThis(), lean: sinon.stub().resolves(staff) };
    const find = sandbox.stub(User, 'find'); find.onFirstCall().returns(doctorQuery); find.onSecondCall().returns(staffQuery);
    sandbox.stub(User, 'countDocuments').resolves(2);
    const res = await request(app).get('/api/admin/doctor-staff?page=1&limit=10').set('Authorization', `Bearer ${token}`).expect(200);
    expect(res.body.data[0].staff[0]).to.deep.equal({ ...staff[0], clinicName: 'City Clinic' });
    expect(res.body.data[0].clinics).to.deep.equal([{ _id: 'c1', name: 'City Clinic' }]);
    expect(res.body.data[1].clinics).to.deep.equal([]);
    expect(res.body.data[0].staffCount).to.equal(1);
    expect(res.body.data[1].staff).to.deep.equal([]);
    expect(res.body.pagination).to.deep.equal({ page: 1, limit: 10, total: 2, totalPages: 1 });
    expect(find.secondCall.args[0].assignedDoctor.$in).to.deep.equal(['d1', 'd2']);
    expect(res.body.data[0].profilePhoto.url).to.equal('https://example.test/doctor.jpg');
    expect(res.body.data[0].staff[0].profilePhoto.url).to.equal('https://example.test/staff.jpg');
    expect(doctorQuery.select.firstCall.args[0].split(' ')).to.include('profilePhoto');
    expect(staffQuery.select.firstCall.args[0].split(' ')).to.include('profilePhoto');
    expect(doctorQuery.select.firstCall.args[0]).not.to.include('password');
    expect(staffQuery.select.firstCall.args[0]).not.to.include('password');
  });
  it('lists actual staff roles with their doctor when type is staff', async () => {
    const staff = [{ _id: 's1', role: 'nurse', assignedDoctor: 'd1', clinic_id: 'c1' }, { _id: 's2', role: 'receptionist', assignedDoctor: 'd1' }];
    const doctor = { _id: 'd1', fullName: 'Doctor One', role: 'doctor' };
    const query = { select: sinon.stub().returnsThis(), sort: sinon.stub().returnsThis(), skip: sinon.stub().returnsThis(), limit: sinon.stub().returnsThis(), lean: sinon.stub().resolves(staff) };
    const doctors = { select: sinon.stub().returnsThis(), lean: sinon.stub().resolves([doctor]) };
    const find = sandbox.stub(User, 'find'); find.onFirstCall().returns(query); find.onSecondCall().returns(doctors);
    sandbox.stub(User, 'countDocuments').resolves(2);
    const res = await request(app).get('/api/admin/doctor-staff?type=staff').set('Authorization', `Bearer ${token}`).expect(200);
    expect(find.firstCall.args[0].role.$in).to.include.members(['nurse', 'receptionist', 'assistant', 'lab_technician']);
    expect(query.select.firstCall.args[0].split(' ')).to.include('profilePhoto');
    expect(res.body.data.map(item => item.role)).to.deep.equal(['nurse', 'receptionist']);
    expect(res.body.data[0].doctor).to.deep.equal(doctor);
    expect(res.body.data[0].clinicName).to.equal('City Clinic');
    expect(res.body.data[1].clinicName).to.equal(null);
    expect(res.body.pagination.total).to.equal(2);
  });
  it('rejects unknown types', async () => {
    await request(app).get('/api/admin/doctor-staff?type=unknown').set('Authorization', `Bearer ${token}`).expect(400);
  });
});
