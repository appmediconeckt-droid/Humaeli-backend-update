import { strict as assert } from 'node:assert';
import { selectFestivalTheme, nextFestivalThemeChange, festivalThemeStatus } from '../src/services/festivalThemeSelection.js';

describe('festival theme selection', () => {
  const base = { id: 'one', status: 'published', startAt: '2026-12-20T00:00:00Z', endAt: '2026-12-26T00:00:00Z', platforms: ['web'], roles: ['user'], priority: 1 };
  const context = { platform: 'web', role: 'user' };
  const now = '2026-12-25T12:00:00Z';
  it('selects only a published theme within its schedule and targets', () => {
    assert.equal(selectFestivalTheme([base], context, now), base);
    for (const change of [{ status: 'draft' }, { platforms: ['ios'] }, { roles: ['doctor'] }, { endAt: now }]) {
      assert.equal(selectFestivalTheme([{ ...base, ...change }], context, now), null);
    }
  });
  it('requires matching country, region and language when restricted', () => {
    const theme = { ...base, countries: ['IN'], regions: ['Delhi'], languages: ['hi'] };
    assert.equal(selectFestivalTheme([theme], context, now), null);
    assert.equal(selectFestivalTheme([theme], { ...context, country: 'in', region: 'delhi', language: 'HI' }, now), theme);
  });
  it('resolves overlaps by priority and returns null for invalid context', () => {
    const high = { ...base, id: 'two', priority: 2 };
    assert.equal(selectFestivalTheme([base, high], context, now), high);
    assert.equal(selectFestivalTheme([base], { ...context, platform: 'unknown' }, now), null);
  });
  it('activates at the start and expires exactly at the end', () => {
    assert.equal(festivalThemeStatus(base, '2026-12-19T23:59:59.999Z'), 'scheduled');
    assert.equal(festivalThemeStatus(base, base.startAt), 'active');
    assert.equal(selectFestivalTheme([base], context, base.startAt), base);
    assert.equal(festivalThemeStatus(base, base.endAt), 'expired');
    assert.equal(selectFestivalTheme([base], context, base.endAt), null);
    assert.equal(festivalThemeStatus({ ...base, status: 'inactive' }, now), 'inactive');
  });
  it('reports upcoming matching boundaries and restores an overlapping theme', () => {
    const later = { ...base, id: 'two', priority: 2, startAt: '2026-12-25T13:00:00Z', endAt: '2026-12-25T14:00:00Z' };
    const other = { ...later, roles: ['doctor'], startAt: '2026-12-25T12:01:00Z' };
    assert.equal(nextFestivalThemeChange([base, later, other], context, now), later.startAt.replace('Z', '.000Z'));
    assert.equal(selectFestivalTheme([base, later], context, later.startAt), later);
    assert.equal(selectFestivalTheme([base, later], context, later.endAt), base);
    assert.equal(nextFestivalThemeChange([base], context, base.endAt), null);
  });
});
