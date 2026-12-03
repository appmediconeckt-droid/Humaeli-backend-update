import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import mysql from 'mysql2/promise';
import mongoose from '../src/persistence/mongoose.js';
import { mysqlConfig } from '../src/persistence/mysqlDriver.js';
import { loadModels } from '../src/persistence/models.js';
import Appointment from '../src/models/appointmentModel.js';
import { FollowUp, WalkinAppointment } from '../src/models/clinicModels.js';
import { createLinkedOnlineAppointment, saveCompletedVisit, reclaimLinkedPaymentDraft } from '../src/services/followUpAtomicService.js';
import { reconcileFollowUp } from '../src/services/followUpLifecycle.js';
import User from '../src/models/userModel.js';
import { slotRepository } from '../src/services/appointmentSlotService.js';
import { matchReceptionistFollowUps, bookReceptionistWalkin } from '../src/controllers/receptionistBookingController.js';
import { updateDoctorAppointment } from '../src/controllers/appointmentController.js';
import { linkFollowUpAppointment } from '../src/controllers/followupController.js';

// Opt-in: never connect to or clear the user's application database in npm test.
const suite = process.env.MYSQL_TEST_DATABASE ? describe : describe.skip;
suite('MySQL storage integration', function () {
  this.timeout(30000);
  let Account, Entry, pool;
  before(async () => {
    const database = process.env.MYSQL_TEST_DATABASE;
    assert.match(database, /^humaeli_test_[a-z0-9_]+$/);
    const config = { ...mysqlConfig(), database };
    const { database: ignored, connectionLimit, ...serverConfig } = config;
    pool = await mysql.createConnection(serverConfig);
    await pool.query(`CREATE DATABASE IF NOT EXISTS \`${database}\``);
    await mongoose.connect('mysql://test', { mysql: config });
    const schema = new mongoose.Schema({
      email: { type: String, unique: true, required: true },
      phone: String, balance: { type: Number, default: 0 },
      password: { type: String, select: false },
      nested: { state: String }, items: [{ name: String, value: Number }],
      tags: [String], expiresAt: Date,
    }, { timestamps: true });
    schema.index({ phone: 1 }, { unique: true, partialFilterExpression: { phone: { $type: 'string' } } });
    schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    Account = mongoose.models.SQLTestAccount || mongoose.model('SQLTestAccount', schema);
    Entry = mongoose.models.SQLTestEntry || mongoose.model('SQLTestEntry', new mongoose.Schema({ owner: { type: mongoose.Schema.Types.ObjectId, ref: 'SQLTestAccount' }, amount: Number }));
    await loadModels();
    for (const model of Object.values(mongoose.models)) { await model.createCollection(); await model.createIndexes(); }
  });
  beforeEach(async () => { await Account.deleteMany({}); await Entry.deleteMany({}); });
  it('commits and rolls back updates across SQL tables together', async () => {
    const account = await Account.create({ email: 'atomic@example.test', balance: 1 });
    const accountTable = Account.collection.name;
    const entryTable = Entry.collection.name;
    await assert.rejects(mongoose.connection.db.mutateCollections([accountTable, entryTable], async tables => {
      tables[accountTable].find(item => String(item._id) === String(account._id)).balance = 2;
      tables[entryTable].push({ _id: new mongoose.Types.ObjectId(), owner: account._id, amount: 2 });
      throw new Error('simulate failure');
    }), /simulate failure/);
    assert.equal((await Account.findById(account._id)).balance, 1);
    assert.equal(await Entry.countDocuments(), 0);
    await mongoose.connection.db.mutateCollections([accountTable, entryTable], async tables => {
      tables[accountTable].find(item => String(item._id) === String(account._id)).balance = 3;
      tables[entryTable].push({ _id: new mongoose.Types.ObjectId(), owner: account._id, amount: 3 });
    });
    assert.equal((await Account.findById(account._id)).balance, 3);
    assert.equal(await Entry.countDocuments(), 1);
  });
  it('books and completes a linked online follow-up atomically', async () => {
    const patient = new mongoose.Types.ObjectId(), doctor = new mongoose.Types.ObjectId(), clinic = new mongoose.Types.ObjectId();
    const follow = await FollowUp.create({ patient_id: patient, doctor_id: doctor, clinic_id: clinic, follow_up_date: new Date(), status: 'due_today' });
    const values = { patient, counselor: doctor, clinic_id: clinic, date: new Date(Date.now() + 86400000), status: 'pending', queue_status: 'booked' };
    await assert.rejects(createLinkedOnlineAppointment({ ...values, clinic_id: new mongoose.Types.ObjectId() }, follow.id), /does not match/);
    const visit = await createLinkedOnlineAppointment(values, follow.id);
    let updated = await FollowUp.findById(follow.id).lean();
    assert.equal(updated.status, 'booked'); assert.equal(String(updated.follow_up_appointment_id), visit.id);
    await assert.rejects(createLinkedOnlineAppointment(values, follow.id), /changed/);
    const appointment = await Appointment.findById(visit.id);
    const original = appointment.toObject({ depopulate: true });
    appointment.status = 'completed'; appointment.queue_status = 'completed'; appointment.consultation_ended_at = new Date();
    await saveCompletedVisit(appointment, original, 'online');
    updated = await FollowUp.findById(follow.id).lean();
    assert.equal(updated.status, 'completed'); assert(updated.completed_at);
    assert.equal((await Appointment.findById(visit.id)).status, 'completed');
  });
  it('releases a follow-up when an unpaid draft is cancelled', async () => {
    const patient = new mongoose.Types.ObjectId(), doctor = new mongoose.Types.ObjectId(), clinic = new mongoose.Types.ObjectId();
    const follow = await FollowUp.create({ patient_id: patient, doctor_id: doctor, clinic_id: clinic, follow_up_date: new Date(Date.now() + 86400000), status: 'upcoming' });
    const visit = await createLinkedOnlineAppointment({ patient, counselor: doctor, clinic_id: clinic, date: new Date(Date.now() + 86400000), status: 'awaiting_payment', queue_status: 'awaiting_payment' }, follow.id);
    await Appointment.updateOne({ _id: visit.id }, { $set: { queue_status: 'canceled' } });
    await reconcileFollowUp(await FollowUp.findById(follow.id).lean());
    const updated = await FollowUp.findById(follow.id).lean();
    assert.equal(updated.status, 'upcoming'); assert.equal(updated.follow_up_appointment_id, null);
    const draft = await Appointment.findById(visit.id, null, { includePaymentDrafts: true });
    await reclaimLinkedPaymentDraft(draft);
    const reclaimed = await FollowUp.findById(follow.id).lean();
    assert.equal(reclaimed.status, 'booked'); assert.equal(String(reclaimed.follow_up_appointment_id), visit.id);
  });
  it('completes a linked walk-in follow-up and visit together', async () => {
    const doctor = new mongoose.Types.ObjectId(), clinic = new mongoose.Types.ObjectId();
    const visit = await WalkinAppointment.create({ doctor_id: doctor, clinic_id: clinic, patient_name: 'Test patient', phone_number: '9876543210', symptoms: 'Review', appointment_date: '2099-01-01', appointment_time: '10:00:00', token_number: 1 });
    const follow = await FollowUp.create({ doctor_id: doctor, clinic_id: clinic, follow_up_date: new Date(), follow_up_walkin_id: visit.id, status: 'booked' });
    const appointment = await WalkinAppointment.findById(visit.id);
    const original = appointment.toObject({ depopulate: true });
    appointment.appointment_status = 'completed'; appointment.queue_status = 'completed';
    await saveCompletedVisit(appointment, original, 'walkin');
    assert.equal((await FollowUp.findById(follow.id)).status, 'completed');
    assert.equal((await WalkinAppointment.findById(visit.id)).appointment_status, 'completed');
  });
  it('reconciles follow-up arrival, consultation start and missed dates from MySQL', async () => {
    const doctor = new mongoose.Types.ObjectId(), clinic = new mongoose.Types.ObjectId();
    const visit = await WalkinAppointment.create({ doctor_id: doctor, clinic_id: clinic, patient_name: 'Test Patient', phone_number: '9876543210', symptoms: 'Review', appointment_date: '2099-01-02', appointment_time: '10:00:00', token_number: 1, queue_status: 'booked' });
    const follow = await FollowUp.create({ doctor_id: doctor, clinic_id: clinic, follow_up_walkin_id: visit.id, follow_up_date: new Date('2099-01-02T00:00:00+05:30'), status: 'booked' });
    await WalkinAppointment.updateOne({ _id: visit.id }, { $set: { queue_status: 'waiting', checked_in_at: new Date() } });
    await reconcileFollowUp(await FollowUp.findById(follow.id).lean(), '2099-01-02');
    assert.equal((await FollowUp.findById(follow.id)).status, 'arrived');
    await WalkinAppointment.updateOne({ _id: visit.id }, { $set: { queue_status: 'in_progress' } });
    await reconcileFollowUp(await FollowUp.findById(follow.id).lean(), '2099-01-02');
    assert.equal((await FollowUp.findById(follow.id)).status, 'in_progress');
    const missed = await FollowUp.create({ doctor_id: doctor, clinic_id: clinic, follow_up_date: new Date('2099-01-01T00:00:00+05:30'), status: 'upcoming' });
    await reconcileFollowUp(await FollowUp.findById(missed.id).lean(), '2099-01-02');
    assert.equal((await FollowUp.findById(missed.id)).status, 'missed');
  });
  it('allows only one concurrent booking for the same follow-up', async () => {
    const patient = new mongoose.Types.ObjectId(), doctor = new mongoose.Types.ObjectId(), clinic = new mongoose.Types.ObjectId();
    const follow = await FollowUp.create({ patient_id: patient, doctor_id: doctor, clinic_id: clinic, follow_up_date: new Date(), status: 'upcoming' });
    const values = { patient, counselor: doctor, clinic_id: clinic, date: new Date(Date.now() + 86400000), status: 'pending', queue_status: 'booked' };
    const results = await Promise.allSettled([createLinkedOnlineAppointment(values, follow.id), createLinkedOnlineAppointment(values, follow.id)]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(results.filter(result => result.status === 'rejected').length, 1);
  });
  it('doctor completion closes the linked follow-up and schedules the next one', async () => {
    const patient = new mongoose.Types.ObjectId(), doctor = new mongoose.Types.ObjectId(), clinic = new mongoose.Types.ObjectId();
    const previous = await FollowUp.create({ patient_id: patient, doctor_id: doctor, clinic_id: clinic, follow_up_date: new Date(), status: 'due_today' });
    const visit = await createLinkedOnlineAppointment({ patient, counselor: doctor, clinic_id: clinic, date: new Date(Date.now() + 86400000), status: 'pending', queue_status: 'booked' }, previous.id);
    const res = { code: 200, status(code) { this.code = code; return this; }, json(data) { this.body = data; return this; } };
    await updateDoctorAppointment({ params: { id: visit.id }, user: { _id: doctor }, body: { status: 'completed', follow_up_required: true, follow_up_date: '2099-01-10' } }, res);
    assert.equal(res.code, 200, JSON.stringify(res.body));
    assert.equal((await FollowUp.findById(previous.id)).status, 'completed');
    const next = await FollowUp.findOne({ appointment_id: visit.id }).lean();
    assert(next); assert.equal(next.status, 'upcoming'); assert.equal(String(next.patient_id), String(patient)); assert.equal(String(next.clinic_id), String(clinic));
  });
  it('matches and books an accountless receptionist walk-in follow-up', async () => {
    const doctor = new mongoose.Types.ObjectId(), clinic = new mongoose.Types.ObjectId(), suffix = String(new mongoose.Types.ObjectId());
    const receptionist = await User.create({ fullName: 'Receptionist', email: `${suffix}@example.test`, phoneNumber: `9${Date.now().toString().slice(-9)}`, password: 'testing123', role: 'receptionist', assignedDoctor: doctor, clinic_id: clinic });
    const prior = await WalkinAppointment.create({ doctor_id: doctor, clinic_id: clinic, patient_name: 'Walkin Patient', phone_number: '9876543210', symptoms: 'Review', appointment_date: '2099-01-01', appointment_time: '09:00:00', token_number: 1 });
    const follow = await FollowUp.create({ doctor_id: doctor, clinic_id: clinic, walkin_id: prior.id, patient_name: 'Walkin Patient', follow_up_date: new Date(), status: 'due_today' });
    const response = () => ({ code: 200, set() { return this; }, status(code) { this.code = code; return this; }, json(data) { this.body = data; return this; } });
    const match = response();
    await matchReceptionistFollowUps({ userId: receptionist.id, query: { name: 'Walkin Patient', phone: '9876543210' } }, match);
    assert.equal(match.code, 200); assert(match.body.some(row => row.id === follow.id));
    const old = { ...slotRepository };
    try {
      slotRepository.ranges = async () => [{ availability_date: '2099-01-02', start_time: '10:00', end_time: '11:00', slot_duration: 15, clinic_id: clinic }];
      slotRepository.unavailable = async () => null; slotRepository.online = async () => []; slotRepository.walkins = async () => [];
      const result = response();
      await bookReceptionistWalkin({ userId: receptionist.id, body: { name: 'Walkin Patient', phone: '9876543210', symptoms: 'Review', date: '2099-01-02', time: '10:00', followUpId: follow.id } }, result);
      assert.equal(result.code, 201, JSON.stringify(result.body));
      const linked = await FollowUp.findById(follow.id).lean();
      assert.equal(linked.status, 'booked'); assert.equal(String(linked.follow_up_walkin_id), result.body.data.id);
      assert.equal((await WalkinAppointment.findById(result.body.data.id)).is_follow_up, true);
    } finally { Object.assign(slotRepository, old); }
  });
  it('links an existing appointment and prevents a second follow-up taking it', async () => {
    const suffix = String(new mongoose.Types.ObjectId()), patient = new mongoose.Types.ObjectId(), clinic = new mongoose.Types.ObjectId();
    const doctor = await User.create({ fullName: 'Doctor', email: `${suffix}@example.test`, phoneNumber: `8${Date.now().toString().slice(-9)}`, password: 'testing123', role: 'doctor', qualification: 'MD', experience: 5, location: 'Test clinic' });
    const visit = await Appointment.create({ patient, counselor: doctor.id, clinic_id: clinic, date: new Date(Date.now() + 86400000), status: 'pending', queue_status: 'booked' });
    const first = await FollowUp.create({ patient_id: patient, doctor_id: doctor.id, clinic_id: clinic, follow_up_date: new Date(), status: 'due_today' });
    const second = await FollowUp.create({ patient_id: patient, doctor_id: doctor.id, clinic_id: clinic, follow_up_date: new Date(), status: 'due_today' });
    const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(data) { this.body = data; return this; } });
    const req = follow => ({ userId: doctor.id, params: { id: follow.id }, body: { source: 'online', appointment_id: visit.id } });
    const a = response(); await linkFollowUpAppointment(req(first), a);
    assert.equal(a.code, 200, JSON.stringify(a.body));
    assert.equal(String((await Appointment.findById(visit.id)).follow_up_id), first.id);
    const b = response(); await linkFollowUpAppointment(req(second), b);
    assert.equal(b.code, 409); assert.equal((await FollowUp.findById(second.id)).status, 'due_today');
  });
  after(async () => { await mongoose.disconnect(); await pool?.end(); });
  it('preserves schema defaults, validation, IDs, dates, projections and populated references', async () => {
    await assert.rejects(Account.create({}), /required/);
    const account = await Account.create({ email: 'a@example.test', password: 'hidden' });
    assert.equal(account.balance, 0);
    const entry = await Entry.create({ owner: account._id, amount: 3 });
    const populated = await Entry.findById(entry._id).populate('owner');
    assert.equal(populated.owner.email, account.email);
    const plain = await Account.findById(account._id).lean();
    assert(plain._id.equals(account._id)); assert(plain.createdAt instanceof Date);
    assert.equal(plain.password, undefined);
    assert.equal((await Account.findById(account._id).select('+password')).password, 'hidden');
    account.balance = 7; await account.save();
    assert.equal((await Account.findById(account._id)).balance, 7);
  });
  it('enforces partial uniqueness and prevents concurrent overdrafts', async () => {
    const account = await Account.create({ email: 'a', balance: 10 });
    await Account.create({ email: 'b' });
    const inserts = await Promise.allSettled([Account.create({ email: 'c', phone: '123' }), Account.create({ email: 'd', phone: '123' })]);
    assert.equal(inserts.filter(item => item.status === 'fulfilled').length, 1);
    assert.equal(inserts.find(item => item.status === 'rejected').reason.code, 11000);
    const debits = await Promise.all(Array.from({ length: 8 }, () => Account.updateOne({ _id: account._id, balance: { $gte: 3 } }, { $inc: { balance: -3 } })));
    assert.equal(debits.reduce((sum, item) => sum + item.modifiedCount, 0), 3);
    assert.equal((await Account.findById(account._id)).balance, 1);
  });
  it('supports upserts, return metadata, arrays, positional updates and pipeline updates', async () => {
    const first = await Account.findOneAndUpdate({ email: 'upsert' }, { $set: { balance: 4 }, $setOnInsert: { phone: '1' } }, { upsert: true, returnDocument: 'after', includeResultMetadata: true });
    assert.equal(first.value.balance, 4); assert.equal(first.lastErrorObject.updatedExisting, false);
    await Account.updateOne({ email: 'upsert' }, { $setOnInsert: { phone: '2' }, $push: { items: { name: 'x', value: 1 } }, $addToSet: { tags: 'hello' } }, { upsert: true });
    await Account.updateOne({ email: 'upsert', 'items.name': 'x' }, { $inc: { 'items.$.value': 2 } });
    await Account.collection.updateOne({ email: 'upsert' }, [{ $set: { balance: { $add: ['$balance', 2] } } }]);
    const doc = await Account.findOne({ email: 'upsert' });
    assert.equal(doc.phone, '1'); assert.equal(doc.items[0].value, 3); assert.equal(doc.balance, 6);
    assert.deepEqual(await Account.distinct('tags'), ['hello']);
    const before = await Account.findOneAndDelete({ email: 'upsert' });
    assert.equal(before.email, 'upsert'); assert.equal(await Account.countDocuments(), 0);
  });
  it('supports aggregation joins, dates, regex, sorting and cursor iteration', async () => {
    const account = await Account.create({ email: 'Alice' });
    await Entry.create([{ owner: account._id, amount: 2 }, { owner: account._id, amount: 5 }]);
    const result = await Entry.aggregate([{ $match: { owner: account._id } }, { $group: { _id: '$owner', total: { $sum: '$amount' } } }, { $lookup: { from: Account.collection.name, localField: '_id', foreignField: '_id', as: 'account' } }, { $unwind: '$account' }]);
    assert.equal(result[0].total, 7); assert.equal(result[0].account.email, 'Alice');
    assert.equal(await Account.countDocuments({ email: /^ali/i, createdAt: { $lte: new Date() } }), 1);
    const ids = []; for await (const doc of Account.find().lean().cursor()) ids.push(String(doc._id));
    assert.deepEqual(ids, [String(account._id)]);
  });
  it('expires OTP-style records and persists across reconnects', async () => {
    await Account.create({ email: 'expired', expiresAt: new Date(Date.now() - 1000) });
    const live = await Account.create({ email: 'live', expiresAt: new Date(Date.now() + 60000) });
    assert.equal(await Account.countDocuments(), 1);
    const config = { ...mysqlConfig(), database: process.env.MYSQL_TEST_DATABASE };
    await mongoose.disconnect(); await mongoose.connect('mysql://test', { mysql: config });
    assert.equal((await Account.findById(live._id)).email, 'live');
  });
  it('rolls back uniqueness conflicts and handles bulk operations', async () => {
    const first = await Account.create({ email: 'first', balance: 2 });
    await Account.create({ email: 'second', balance: 5 });
    await assert.rejects(Account.updateMany({}, { $set: { email: 'duplicate' } }), error => error.code === 11000);
    assert.deepEqual(await Account.distinct('email'), ['first', 'second']);
    const result = await Account.bulkWrite([
      { updateOne: { filter: { _id: first._id }, update: { $inc: { balance: 1 } } } },
      { deleteOne: { filter: { email: 'second' } } },
    ]);
    assert.equal(result.modifiedCount, 1); assert.equal(result.deletedCount, 1);
    assert.equal((await Account.findById(first._id)).balance, 3);
  });
  it('allows nullish values in sparse unique indexes while enforcing real values', async () => {
    const schema = new mongoose.Schema({
      email: { type: String, required: true },
      externalId: { type: String, unique: true, sparse: true },
    });
    const SparseAccount = mongoose.models.SQLTestSparseAccount || mongoose.model('SQLTestSparseAccount', schema);
    await SparseAccount.createCollection();
    await SparseAccount.createIndexes();
    await SparseAccount.deleteMany({});

    await SparseAccount.create({ email: 'absent-a' });
    await SparseAccount.create({ email: 'absent-b' });
    await SparseAccount.create({ email: 'null-a', externalId: null });
    await SparseAccount.create({ email: 'null-b', externalId: null });
    await SparseAccount.create({ email: 'real-a', externalId: 'gid-1' });
    await assert.rejects(
      SparseAccount.create({ email: 'real-b', externalId: 'gid-1' }),
      error => error.code === 11000,
    );
  });
  it('ignores blank values in partial unique indexes and refreshes compatible definitions', async () => {
    const schema = new mongoose.Schema({
      email: { type: String, required: true },
      phone: String,
    });
    schema.index({ phone: 1 }, {
      unique: true,
      name: 'phone_1',
      partialFilterExpression: { phone: { $type: 'string', $regex: /^\+?\d{7,15}$/ } },
    });
    const BlankPhoneAccount = mongoose.models.SQLTestBlankPhoneAccount || mongoose.model('SQLTestBlankPhoneAccount', schema);
    await BlankPhoneAccount.createCollection();
    await BlankPhoneAccount.deleteMany({});

    await BlankPhoneAccount.create({ email: 'blank-a', phone: '' });
    await BlankPhoneAccount.create({ email: 'blank-b', phone: '' });
    await BlankPhoneAccount.create({ email: 'invalid-a', phone: 'pending' });
    await BlankPhoneAccount.create({ email: 'invalid-b', phone: 'pending' });
    await mongoose.connection.db.pool.execute(
      'INSERT INTO `_humaeli_indexes` (collection_name, index_name, definition) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE definition = VALUES(definition)',
      [
        BlankPhoneAccount.collection.name,
        'phone_1',
        JSON.stringify({ unique: true, name: 'phone_1', partialFilterExpression: { phone: { $type: 'string' } }, key: { phone: 1 } }),
      ],
    );

    await BlankPhoneAccount.createIndexes();
    const refreshed = (await BlankPhoneAccount.collection.indexes()).find(index => index.name === 'phone_1');
    assert.equal(String(refreshed.partialFilterExpression.phone.$regex), String(/^\+?\d{7,15}$/));

    await BlankPhoneAccount.create({ email: 'real-a', phone: '1234567' });
    await assert.rejects(
      BlankPhoneAccount.create({ email: 'real-b', phone: '1234567' }),
      error => error.code === 11000,
    );
  });
  it('resumes imports only while target records still match the saved baseline', async () => {
    const collection = mongoose.connection.db.collection(Account.collection.name);
    const id = new mongoose.Types.ObjectId();
    const original = { _id: id, email: 'imported', balance: 5 };
    const equal = isDeepStrictEqual;
    await collection.importDocuments([original], equal);
    assert.equal((await collection.importDocuments([original], equal)).skipped, 1);
    const baseline = new Map([[String(id), original]]);
    await collection.importDocuments([{ ...original, balance: 6 }], equal, baseline);
    assert.equal((await Account.findById(id)).balance, 6);
    await assert.rejects(collection.importDocuments([{ ...original, balance: 7 }], equal, baseline), /conflict/);
    assert.equal((await Account.findById(id)).balance, 6);
    const current = { ...original, balance: 6 };
    const removed = await collection.importDocuments([], equal, new Map([[String(id), current]]));
    assert.equal(removed.removed, 1); assert.equal(await Account.countDocuments(), 0);
  });
  it('stores exactly the top-level schema columns, with SQL edits visible to model reads', async () => {
    const account = await Account.create({ email: 'columns', balance: 12.5, nested: { state: 'ready' }, tags: ['one', 'two'] });
    const db = mongoose.connection.db.pool;
    const [columns] = await db.query(`SHOW COLUMNS FROM \`${Account.collection.name}\``);
    const names = columns.map(column => column.Field);
    const expected = [...new Set(Object.keys(Account.schema.paths).map(path => path.split('.')[0] === '_id' ? 'id' : path.split('.')[0]))];
    assert.deepEqual([...names].sort(), expected.sort());
    const [rows] = await db.execute(`SELECT email, balance, nested, tags FROM \`${Account.collection.name}\` WHERE id = ?`, [String(account._id)]);
    assert.equal(rows[0].email, 'columns'); assert.equal(rows[0].balance, 12.5);
    assert.equal((typeof rows[0].nested === 'string' ? JSON.parse(rows[0].nested) : rows[0].nested).state, 'ready');
    assert.deepEqual(typeof rows[0].tags === 'string' ? JSON.parse(rows[0].tags) : rows[0].tags, ['one', 'two']);
    await db.execute(`UPDATE \`${Account.collection.name}\` SET balance = ?, nested = JSON_SET(nested, '$.state', ?) WHERE id = ?`, [15, 'updated', String(account._id)]);
    const loaded = await Account.findById(account._id);
    assert.equal(loaded.balance, 15); assert.equal(loaded.nested.state, 'updated');
  });
});
