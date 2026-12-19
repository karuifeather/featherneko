import { formatLocalTime, getTimeZoneLabel } from '../dateTime';

describe('dateTime timezone formatting', () => {
  // 2024-01-15T18:30:00Z
  const ts = Date.UTC(2024, 0, 15, 18, 30) / 1000;

  it('formats in the requested timezone', () => {
    expect(formatLocalTime(ts, 'UTC')).toMatch(/6:30\s?PM/);
    expect(formatLocalTime(ts, 'America/Los_Angeles')).toMatch(/10:30\s?AM/);
  });

  it('labels the timezone', () => {
    expect(getTimeZoneLabel('America/Los_Angeles', new Date(ts * 1000))).toBe('PST');
  });
});

describe('getTimeZoneLabel device zone', () => {
  const at = new Date(Date.UTC(2024, 6, 1, 12));
  it('derives from the given IANA zone, not a hardcoded one', () => {
    expect(getTimeZoneLabel('UTC', at)).toMatch(/UTC|GMT/);
    expect(getTimeZoneLabel('America/Chicago', at)).toBe('CDT');
    expect(getTimeZoneLabel('Not/AZone', at)).toBe('Not/AZone');
  });
});
