import { describe, expect, it } from 'vitest';
import { parseOsmHours } from '../../../scripts/osm-hours.mjs';

describe('parseOsmHours', () => {
  it('maps a simple overnight OSM range onto every weekday', () => {
    expect(parseOsmHours('Mo-Su 16:00-02:00')).toMatchObject({
      friday: '4:00 PM - 2:00 AM',
      saturday: '4:00 PM - 2:00 AM',
    });
  });

  it('omits hours it cannot parse instead of guessing', () => {
    expect(parseOsmHours('Mo-Fr 11:00-23:00; Sa-Su 12:00-00:00; PH off')).toMatchObject({
      monday: '11:00 AM - 11:00 PM',
      saturday: '12:00 PM - 12:00 AM',
    });
    expect(parseOsmHours('sunrise-sunset')).toBeNull();
    expect(parseOsmHours('Mo-Fr 11:30-24:00+')).toBeNull();
    expect(parseOsmHours('Mo-Su,PH 16:00-02:00')).toMatchObject({
      friday: '4:00 PM - 2:00 AM',
    });
    expect(parseOsmHours('Tu-Sa; 14:00-22:00')).toMatchObject({
      tuesday: '2:00 PM - 10:00 PM',
      saturday: '2:00 PM - 10:00 PM',
    });
    expect(parseOsmHours('Mo-Su 11:00-24:00 open')).toMatchObject({
      sunday: '11:00 AM - 11:59 PM',
    });
    expect(parseOsmHours('Mo-Th 16:00-22:00; Fr 16:00+; Sa 14:00+; Su closed')).toBeNull();
  });

  it('parses comma-separated day rules and weekday off clauses', () => {
    expect(parseOsmHours('Su-Th 12:00-24:00, Fr-Sa 12:00-02:00')).toMatchObject({
      sunday: '12:00 PM - 11:59 PM',
      friday: '12:00 PM - 2:00 AM',
    });
    expect(
      parseOsmHours('Mo off; Tu-Th 17:00-22:00; Fr-Sa 13:00-22:00; Su 13:00-19:00')
    ).toMatchObject({
      tuesday: '5:00 PM - 10:00 PM',
      friday: '1:00 PM - 10:00 PM',
    });
    expect(
      parseOsmHours('Mo off; Tu-Th 17:00-22:00; Fr-Sa 13:00-22:00; Su 13:00-19:00')?.monday
    ).toBeUndefined();
  });

  it('parses OSM overnight hours past 24:00 and split daily ranges', () => {
    expect(parseOsmHours('Mo-Su 16:00-26:00')).toMatchObject({
      friday: '4:00 PM - 2:00 AM',
    });
    expect(parseOsmHours('Mo-Su 00:00-02:00,11:00-24:00')).toMatchObject({
      saturday: '12:00 AM - 2:00 AM, 11:00 AM - 11:59 PM',
    });
    expect(parseOsmHours('Mo-Fr 11:00-02:00, Sa,Su 10:00-02:00')).toMatchObject({
      monday: '11:00 AM - 2:00 AM',
      saturday: '10:00 AM - 2:00 AM',
    });
    expect(parseOsmHours('Tu-Th 17:00-22:00, Fr-Sa 16:00-22:30, Su-Mo closed')).toMatchObject({
      tuesday: '5:00 PM - 10:00 PM',
      friday: '4:00 PM - 10:30 PM',
    });
    expect(
      parseOsmHours('Tu-Th 17:00-22:00, Fr-Sa 16:00-22:30, Su-Mo closed')?.sunday
    ).toBeUndefined();
  });
});
