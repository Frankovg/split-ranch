import { describe, expect, it } from 'vitest';
import { sentryRelease } from './sentry-release';

describe('sentryRelease', () => {
  it('builds the native SDK format: id@version+build, dist = build', () => {
    expect(sentryRelease('com.splitranch.app', '0.1.5', '42')).toEqual({
      release: 'com.splitranch.app@0.1.5+42',
      dist: '42',
    });
  });

  it('sets nothing when a part is unknown', () => {
    expect(sentryRelease(null, '0.1.5', '42')).toEqual({});
    expect(sentryRelease('com.splitranch.app', null, '42')).toEqual({});
    expect(sentryRelease('com.splitranch.app', '0.1.5', null)).toEqual({});
  });
});
