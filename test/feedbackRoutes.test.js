import { strict as assert } from 'node:assert';
import express from 'express';
import request from 'supertest';
import sinon from 'sinon';
import jwt from 'jsonwebtoken';
import router from '../src/routes/feedbackRoutes.js';
import adminRouter from '../src/admin/routes/supportRoutes.js';
import User from '../src/models/userModel.js';
import Session from '../src/models/sessionModel.js';
import SupportTicket from '../src/admin/models/SupportTicket.js';
import cloudinary from '../src/config/cloudinary.js';
import { Writable } from 'node:stream';

describe('feedback API', () => {
  const app = express().use(express.json()).use('/feedback', router).use('/admin/support', adminRouter);
  const previous = {};
  const userId = '507f1f77bcf86cd799439011', sessionId = '507f1f77bcf86cd799439012';
  before(() => { for (const [key, value] of Object.entries({ ACCESS_SECRET: 'feedback-test-secret', ADMIN_JWT_SECRET: 'admin-test-secret', ADMIN_EMAIL: 'owner@example.com' })) { previous[key] = process.env[key]; process.env[key] = value; } });
  after(() => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  afterEach(() => sinon.restore());
  it('requires authentication', async () => {
    assert.equal((await request(app).post('/feedback').send({})).status, 401);
    assert.equal((await request(app).get(`/admin/support/${userId}/attachment`)).status, 401);
  });
  it('creates anonymous pending requests for every role and rejects invalid input', async () => {
    sinon.stub(Session, 'findOne').resolves({ _id: sessionId, isActive: true, lastActivityAt: new Date() });
    const user = { _id: userId, role: 'receptionist', email: 'private@example.com', fullName: 'Private Name', isActive: true, isOnline: true, lastSeen: null };
    sinon.stub(User, 'findById').resolves(user);
    const create = sinon.stub(SupportTicket, 'create').resolves({});
    const token = jwt.sign({ userId, sessionId }, process.env.ACCESS_SECRET);
    const payload = { requestType: 'BUG_REPORT', platform: 'Web', subject: 'Cannot open app', description: 'The application closes after login.', priority: 'NORMAL' };
    for (const role of ['receptionist', 'user', 'doctor', 'counsellor']) {
      user.role = role;
      const result = await request(app).post('/feedback').set('Authorization', `Bearer ${token}`).send(payload);
      assert.equal(result.status, 201);
      const saved = create.lastCall.args[0];
      assert.equal(saved.status, 'PENDING'); assert.equal(saved.feedback.role, role);
      assert.equal(saved.feedback.submitterId, userId); assert.equal(saved.userId, null);
      assert.equal(saved.requesterName, 'Anonymous feedback'); assert.notEqual(saved.requesterEmail, user.email);
      assert.equal(saved.messages[0].body, payload.description);
    }
    assert.equal((await request(app).post('/feedback').set('Authorization', `Bearer ${token}`).send({ ...payload, description: 'short' })).status, 400);
    assert.equal((await request(app).post('/feedback').set('Authorization', `Bearer ${token}`).field('requestType', 'BUG_REPORT').field('subject', payload.subject).field('description', payload.description).attach('attachment', Buffer.from('fake'), 'fake.png')).status, 400);
    assert.equal(create.callCount, 4);
  });
  it('does not expose submitter or private attachment identifiers to admin', async () => {
    const doc = { ticketNumber: 'SUP-123', feedback: { requestType: 'BUG_REPORT', submitterId: userId, attachment: { publicId: 'feedback/private', name: 'attachment.png', mime: 'image/png', resourceType: 'image' } } };
    sinon.stub(SupportTicket, 'findByIdAndUpdate').returns({ populate: async () => doc });
    const token = jwt.sign({ email: process.env.ADMIN_EMAIL, role: 'admin' }, process.env.ADMIN_JWT_SECRET);
    const response = await request(app).get(`/admin/support/${userId}`).set('Authorization', `Bearer ${token}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.data.feedback.submitterId, undefined);
    assert.equal(response.body.data.feedback.attachment.publicId, undefined);
    assert.equal(response.body.data.feedback.attachment.available, true);
  });
  it('stores an attachment as authenticated media and allows only authenticated admin access', async () => {
    sinon.stub(Session, 'findOne').resolves({ _id: sessionId, isActive: true, lastActivityAt: new Date() });
    sinon.stub(User, 'findById').resolves({ _id: userId, role: 'user', isActive: true, isOnline: true, lastSeen: null });
    const create = sinon.stub(SupportTicket, 'create').resolves({});
    const savedEnv = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'].map(key => [key, process.env[key]]);
    for (const [key] of savedEnv) process.env[key] = 'test';
    let options;
    sinon.stub(cloudinary.uploader, 'upload_stream').callsFake((config, callback) => {
      options = config;
      return new Writable({ write(_chunk, _encoding, done) { done(); }, final(done) { callback(null, { public_id: config.public_id }); done(); } });
    });
    try {
      const token = jwt.sign({ userId, sessionId }, process.env.ACCESS_SECRET);
      const response = await request(app).post('/feedback').set('Authorization', `Bearer ${token}`).field('requestType', 'BUG_REPORT').field('subject', 'Screen issue').field('description', 'The screen is not working.').attach('attachment', Buffer.from('89504e470d0a1a0a00000000', 'hex'), 'screen.png');
      assert.equal(response.status, 201);
      assert.equal(options.type, 'authenticated');
      assert.equal(create.firstCall.args[0].feedback.attachment.mime, 'image/png');
      assert.equal((await request(app).get(`/admin/support/${userId}/attachment`)).status, 401);
    } finally { for (const [key, value] of savedEnv) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
  });
  it('streams private media through the admin endpoint and blocks anonymous email replies', async () => {
    sinon.stub(SupportTicket, 'findById').resolves({ feedback: { requestType: 'BUG_REPORT', attachment: { publicId: 'feedback/private', resourceType: 'image', name: 'attachment.png', mime: 'image/png' } } });
    const url = sinon.stub(cloudinary, 'url').returns('https://example.com/private');
    sinon.stub(globalThis, 'fetch').resolves(new Response(Buffer.from('test image'), { status: 200 }));
    const token = jwt.sign({ email: process.env.ADMIN_EMAIL, role: 'admin' }, process.env.ADMIN_JWT_SECRET);
    const response = await request(app).get(`/admin/support/${userId}/attachment`).set('Authorization', `Bearer ${token}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers['content-type'], 'image/png');
    assert.equal(url.firstCall.args[1].type, 'authenticated');
    assert.equal(url.firstCall.args[1].sign_url, true);
    assert.equal((await request(app).post(`/admin/support/${userId}/reply`).set('Authorization', `Bearer ${token}`).send({ message: 'Reply' })).status, 400);
  });
});
