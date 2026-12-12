import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import User from '../src/admin/models/User.js';
import { updateUser } from '../src/admin/controllers/userController.js';
import { updateCounselor } from '../src/admin/controllers/counselorController.js';

test('admin user update ignores record IDs and update operators', async () => {
  const original = User.findByIdAndUpdate;
  let call;
  User.findByIdAndUpdate = async (...args) => { call = args; return { _id: args[0], ...args[1].$set }; };
  const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  try {
    await updateUser({ params: { id: 'user-1' }, body: { _id: 'user-1', id: 'user-1', fullName: 'Updated', $unset: { email: 1 } } }, res);
    assert.equal(res.body.success, true);
    assert.equal(call[0], 'user-1');
    assert.deepEqual(call[1], { $set: { fullName: 'Updated' } });
  } finally {
    User.findByIdAndUpdate = original;
  }
});

test('admin counselor update ignores record IDs and update operators', async () => {
  const original = User.findByIdAndUpdate;
  let call;
  User.findByIdAndUpdate = async (...args) => { call = args; return { _id: args[0], ...args[1].$set }; };
  const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  try {
    await updateCounselor({ params: { id: 'counselor-1' }, body: { _id: 'counselor-1', id: 'counselor-1', fullName: 'Updated', $unset: { email: 1 } } }, res);
    assert.equal(res.body.success, true);
    assert.equal(call[0], 'counselor-1');
    assert.deepEqual(call[1], { $set: { fullName: 'Updated' } });
  } finally {
    User.findByIdAndUpdate = original;
  }
});
