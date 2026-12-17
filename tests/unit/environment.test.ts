import { describe, expect, it } from 'vitest';
import {
  getApiEnvironment,
  getTestDatabaseUrl,
  getWebEnvironment,
} from '@saithoon/config';

const valid = {
  DATABASE_URL: 'postgresql://local:local@localhost:5432/saithoon',
};

describe('environment boundaries', () => {
  it('accepts minimal local configuration with a bounded pool', () => {
    expect(getApiEnvironment(valid)).toMatchObject({
      API_PORT: 4000,
      API_HOST: '127.0.0.1',
      DB_POOL_MAX: 5,
    });
    expect(getWebEnvironment({}).PUBLIC_SITE_URL).toBe('http://localhost:3000');
  });

  it.each(['0', '65536', '-1', '1.2', '', 'not-a-port'])(
    'rejects invalid API_PORT %s',
    (API_PORT) => {
      expect(() => getApiEnvironment({ ...valid, API_PORT })).toThrow(
        'API_PORT',
      );
    },
  );

  it.each(['0', '21', '1.5'])(
    'rejects invalid DB_POOL_MAX %s',
    (DB_POOL_MAX) => {
      expect(() => getApiEnvironment({ ...valid, DB_POOL_MAX })).toThrow(
        'DB_POOL_MAX',
      );
    },
  );

  it('requires a PostgreSQL connection and does not reveal invalid secrets', () => {
    expect(() => getApiEnvironment({})).toThrow('DATABASE_URL');
    const secret = 'mysql://name:do-not-print-me@localhost/db';
    expect(() => getApiEnvironment({ DATABASE_URL: secret })).toThrow(
      'Invalid environment: DATABASE_URL.',
    );
    expect(() => getApiEnvironment({ DATABASE_URL: secret })).not.toThrow(
      'do-not-print-me',
    );
  });

  it('rejects unsupported environment, log level and web URL', () => {
    expect(() => getApiEnvironment({ ...valid, APP_ENV: 'unknown' })).toThrow(
      'APP_ENV',
    );
    expect(() => getApiEnvironment({ ...valid, LOG_LEVEL: 'verbose' })).toThrow(
      'LOG_LEVEL',
    );
    expect(() =>
      getWebEnvironment({ PUBLIC_SITE_URL: 'ftp://localhost' }),
    ).toThrow('PUBLIC_SITE_URL');
  });

  it('requires an explicit dedicated test database', () => {
    expect(() => getTestDatabaseUrl({})).toThrow('TEST_DATABASE_URL');
    expect(() =>
      getTestDatabaseUrl({ TEST_DATABASE_URL: valid.DATABASE_URL }),
    ).toThrow('ending in _test');
    expect(
      getTestDatabaseUrl({ TEST_DATABASE_URL: `${valid.DATABASE_URL}_test` }),
    ).toBe(`${valid.DATABASE_URL}_test`);
  });
});
