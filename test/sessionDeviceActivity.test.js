import { expect } from 'chai';
import sinon from 'sinon';
import jwt from 'jsonwebtoken';
import Session from '../src/models/sessionModel.js';
import User from '../src/models/userModel.js';
import { authMiddleware } from '../src/middleware/authMiddleware.js';
import { sessionHeartbeat } from '../src/controllers/authController.js';

describe('session activity headers', () => {
  const secret = 'session-activity-test';
  let sandbox, originalSecret;
  beforeEach(() => { sandbox = sinon.createSandbox(); originalSecret = process.env.ACCESS_SECRET; process.env.ACCESS_SECRET = secret; });
  afterEach(() => { sandbox.restore(); if (originalSecret === undefined) delete process.env.ACCESS_SECRET; else process.env.ACCESS_SECRET = originalSecret; });

  for (const [headers, updated] of [[{}, false], [{ 'x-background-request': '1' }, false], [{ 'x-user-activity': '1' }, true], [{ 'x-user-activity': '1', 'x-background-request': '1' }, false]]) {
    it(`records activity=${updated} for ${JSON.stringify(headers)}`, async () => {
      const session = { _id: 'session', lastActivityAt: new Date(), isActive: true };
      sandbox.stub(Session, 'findOne').resolves(session);
      sandbox.stub(User, 'findById').resolves({ _id: 'user', isActive: true, isOnline: true, role: 'user' });
      const update = sandbox.stub(Session, 'updateOne').resolves({ matchedCount: 1 });
      const req = { headers: { authorization: `Bearer ${jwt.sign({ userId: 'user', sessionId: 'session' }, secret)}` }, get: key => headers[key] };
      const res = { status: sinon.stub().returnsThis(), json: sinon.spy() };
      const next = sinon.spy();
      await authMiddleware(req, res, next);
      expect(next.calledOnce).to.equal(true);
      expect(update.called).to.equal(updated);
    });
  }

  it('returns a session expiry code for an expired session', async () => {
    sandbox.stub(Session, 'findOne').resolves({ lastActivityAt: new Date(0), isActive: true });
    const req = { headers: { authorization: `Bearer ${jwt.sign({ userId: 'user', sessionId: 'session' }, secret)}` } };
    const res = { status: sinon.stub().returnsThis(), json: sinon.spy() };
    await authMiddleware(req, res, sinon.spy());
    expect(res.status.calledWith(401)).to.equal(true);
    expect(res.json.firstCall.args[0].code).to.equal('SESSION_EXPIRED');
  });

  it('does not update a heartbeat without an activity header', async () => {
    const update = sandbox.stub(Session, 'updateOne');
    const res = { status: sinon.stub().returnsThis(), send: sinon.spy(), json: sinon.spy() };
    await sessionHeartbeat({ sessionId: 'session', userId: 'user', get: () => undefined }, res);
    expect(res.status.calledWith(204)).to.equal(true);
    expect(update.called).to.equal(false);
  });
});
