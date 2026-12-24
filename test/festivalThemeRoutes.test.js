import { strict as assert } from 'node:assert';
import express from 'express';
import request from 'supertest';
import sinon from 'sinon';
import jwt from 'jsonwebtoken';
import router from '../src/routes/festivalThemeRoutes.js';
import FestivalTheme from '../src/models/FestivalTheme.js';
import User from '../src/models/userModel.js';
import AuditLog from '../src/admin/models/AuditLog.js';

describe('festival theme API', () => {
  const app = express().use(express.json()).use('/themes', router);
  const oldSecret = process.env.ADMIN_JWT_SECRET;
  const oldEmail = process.env.ADMIN_EMAIL;
  before(() => { process.env.ADMIN_JWT_SECRET = 'festival-test-secret'; process.env.ADMIN_EMAIL = 'owner@example.com'; });
  after(() => { if (oldSecret === undefined) delete process.env.ADMIN_JWT_SECRET; else process.env.ADMIN_JWT_SECRET = oldSecret; if (oldEmail === undefined) delete process.env.ADMIN_EMAIL; else process.env.ADMIN_EMAIL = oldEmail; });
  afterEach(() => sinon.restore());
  it('requires authentication for management', async () => {
    assert.equal((await request(app).get('/themes')).status, 401);
    const forged = jwt.sign({ email: 'other@example.com', role: 'admin' }, process.env.ADMIN_JWT_SECRET);
    assert.equal((await request(app).get('/themes').set('Authorization', `Bearer ${forged}`)).status, 401);
  });
  it('rejects a valid ordinary admin token', async () => {
    const id = '507f1f77bcf86cd799439012';
    sinon.stub(User, 'findOne').resolves({ _id: id, email: 'admin@example.com', fullName: 'Admin' });
    const token = jwt.sign({ id, email: 'admin@example.com', role: 'admin' }, process.env.ADMIN_JWT_SECRET);
    assert.equal((await request(app).get('/themes').set('Authorization', `Bearer ${token}`)).status, 403);
  });
  it('rejects invalid configuration before writing', async () => {
    const token = jwt.sign({ email: process.env.ADMIN_EMAIL, role: 'admin' }, process.env.ADMIN_JWT_SECRET);
    const create = sinon.stub(FestivalTheme, 'create');
    const response = await request(app).post('/themes').set('Authorization', `Bearer ${token}`).send({ name: 'x' });
    assert.equal(response.status, 400); assert.equal(create.called, false);
  });
  it('accepts video only for banner and login assets', async () => {
    const token = jwt.sign({ email: process.env.ADMIN_EMAIL, role: 'admin' }, process.env.ADMIN_JWT_SECRET);
    const create = sinon.stub(FestivalTheme, 'create').callsFake(async data => ({ ...data, _id: '507f1f77bcf86cd799439011' }));
    sinon.stub(AuditLog, 'create').resolves({});
    const data = { name: 'Video', festival: 'Christmas', platforms: ['web'], roles: ['public'], startAt: '2026-01-01T00:00:00Z', endAt: '2099-01-01T00:00:00Z', assets: { login: 'https://res.cloudinary.com/demo/video/upload/test.mp4' } };
    assert.equal((await request(app).post('/themes').set('Authorization', `Bearer ${token}`).send(data)).status, 201);
    data.assets = { icon: data.assets.login };
    assert.equal((await request(app).post('/themes').set('Authorization', `Bearer ${token}`).send(data)).status, 400);
    assert.equal(create.callCount, 1);
    const invalid = await request(app).post('/themes/assets').set('Authorization', `Bearer ${token}`).field('assetKey', 'icon').attach('file', Buffer.from('000000186674797069736f6d', 'hex'), 'test.mp4');
    assert.equal(invalid.status, 400);
  });
  it('accepts built-in artwork paths and rejects arbitrary local paths', async () => {
    const token = jwt.sign({ email: process.env.ADMIN_EMAIL, role: 'admin' }, process.env.ADMIN_JWT_SECRET);
    const data = { name: 'Christmas', festival: 'Christmas', platforms: ['web'], roles: ['public'], startAt: '2026-12-20T00:00:00Z', endAt: '2099-12-26T00:00:00Z', assets: { logo: '/api/festival-assets/logos/christmas.png', desktopBanner: '/api/festival-assets/banners/christmas.png' } };
    sinon.stub(FestivalTheme, 'create').callsFake(async value => ({ ...value, _id: '507f1f77bcf86cd799439011' }));
    sinon.stub(AuditLog, 'create').resolves({});
    assert.equal((await request(app).post('/themes').set('Authorization', `Bearer ${token}`).send(data)).status, 201);
    data.assets.logo = '/api/festival-assets/logos/../../other.png';
    assert.equal((await request(app).post('/themes').set('Authorization', `Bearer ${token}`).send(data)).status, 400);
  });
  it('returns only an applicable published theme without administrative data', async () => {
    const theme = { _id: '507f1f77bcf86cd799439011', name: 'Christmas', festival: 'Christmas', status: 'published', startAt: new Date('2020-01-01'), endAt: new Date('2099-01-01'), platforms: ['ios'], roles: ['user'], countries: [], regions: [], languages: [], assets: {}, createdBy: 'private@example.com', priority: 2 };
    sinon.stub(FestivalTheme, 'find').returns({ lean: async () => [theme] });
    const response = await request(app).get('/themes/active?platform=ios&role=user');
    assert.equal(response.status, 200); assert.equal(response.body.theme.name, 'Christmas');
    assert.equal(response.body.theme.createdBy, undefined); assert.equal(response.body.theme.priority, undefined);
    assert.equal((await request(app).get('/themes/active?platform=bad&role=user')).status, 400);
  });
  it('does not restore a logo from an overlapping theme', async () => {
    const common = { status: 'published', platforms: ['web'], roles: ['public'], countries: [], regions: [], languages: [], startAt: new Date('2020-01-01'), endAt: new Date('2099-01-01') };
    const page = { ...common, _id: '507f1f77bcf86cd799439011', priority: 2, assets: { icon: 'https://example.com/icon.png' }, sections: {} };
    const branding = { ...common, _id: '507f1f77bcf86cd799439012', priority: 1, assets: { logo: 'https://example.com/uploaded-logo.png' }, sections: {} };
    sinon.stub(FestivalTheme, 'find').returns({ lean: async () => [page, branding] });
    const response = await request(app).get('/themes/active?platform=web&role=public');
    assert.equal(response.body.theme.assets.logo, undefined);
    assert.equal(response.body.theme.assets.icon, page.assets.icon);
  });
  it('uses the latest published festival logo and respects its removal', async () => {
    const common = { festival: 'Christmas', status: 'published', platforms: ['web'], roles: ['public'], countries: [], regions: [], languages: [], startAt: new Date('2020-01-01'), endAt: new Date('2099-01-01'), sections: {} };
    const page = { ...common, _id: '507f1f77bcf86cd799439011', priority: 2, publishedAt: new Date('2025-01-01'), assets: { logo: 'https://res.cloudinary.com/demo/image/upload/old.png' } };
    const branding = { ...common, _id: '507f1f77bcf86cd799439012', priority: 1, publishedAt: new Date('2026-01-01'), assets: { logo: 'https://res.cloudinary.com/demo/image/upload/new.png' } };
    sinon.stub(FestivalTheme, 'find').returns({ lean: async () => [page, branding] });
    let response = await request(app).get('/themes/active?platform=web&role=public');
    assert.equal(response.body.theme.assets.logo, branding.assets.logo);
    branding.assets = {};
    response = await request(app).get('/themes/active?platform=web&role=public');
    assert.equal(response.body.theme.assets.logo, undefined);
  });
  it('combines a missing public login background from an active overlapping theme', async () => {
    const common = { status: 'published', platforms: ['web'], roles: ['public'], countries: [], regions: [], languages: [], startAt: new Date('2020-01-01'), endAt: new Date('2099-01-01') };
    const branding = { ...common, _id: '507f1f77bcf86cd799439011', name: 'Branding', priority: 2, assets: { logo: '/api/festival-assets/logos/christmas.png' }, sections: {} };
    const login = { ...common, _id: '507f1f77bcf86cd799439012', name: 'Login', priority: 1, assets: { login: 'https://res.cloudinary.com/demo/image/upload/login.png' }, sections: { login: true } };
    sinon.stub(FestivalTheme, 'find').returns({ lean: async () => [branding, login] });
    let response = await request(app).get('/themes/active?platform=web&role=public');
    assert.equal(response.body.theme.name, 'Branding');
    assert.equal(response.body.theme.assets.logo, undefined);
    assert.equal(response.body.theme.assets.login, login.assets.login);
    assert.equal(response.body.theme.sections.login, true);
    branding.sections.login = false;
    response = await request(app).get('/themes/active?platform=web&role=public');
    assert.equal(response.body.theme.assets.login, undefined);
    assert.equal(response.body.theme.sections.login, false);
    delete branding.sections.login;
    login.endAt = new Date('2021-01-01');
    response = await request(app).get('/themes/active?platform=web&role=public');
    assert.equal(response.body.theme.assets.login, undefined);
  });
  it('uses an overlapping icon without replacing the selected theme logo', async () => {
    const common = { status: 'published', platforms: ['web'], roles: ['public'], countries: [], regions: [], languages: [], startAt: new Date('2020-01-01'), endAt: new Date('2099-01-01') };
    const page = { ...common, _id: '507f1f77bcf86cd799439011', priority: 2, assets: { logo: '/api/festival-assets/logos/christmas.png' }, sections: {} };
    const branding = { ...common, _id: '507f1f77bcf86cd799439012', priority: 1, assets: { logo: 'https://res.cloudinary.com/demo/image/upload/logo.png', icon: 'https://res.cloudinary.com/demo/image/upload/icon.png' }, sections: {} };
    sinon.stub(FestivalTheme, 'find').returns({ lean: async () => [page, branding] });
    let response = await request(app).get('/themes/active?platform=web&role=public');
    assert.equal(response.body.theme.assets.logo, undefined);
    assert.equal(response.body.theme.assets.icon, branding.assets.icon);
    page.assets.logo = 'https://res.cloudinary.com/demo/image/upload/primary.png';
    response = await request(app).get('/themes/active?platform=web&role=public');
    assert.equal(response.body.theme.assets.logo, page.assets.logo);
    branding.endAt = new Date('2021-01-01');
    response = await request(app).get('/themes/active?platform=web&role=public');
    assert.equal(response.body.theme.assets.icon, undefined);
  });
});
