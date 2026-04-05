import { describe, expect, it } from 'vitest';

import { buildPoolConfig } from '../../../src/db/pool';

describe('buildPoolConfig', () => {
  it('keeps plain local postgres urls unchanged', () => {
    const config = buildPoolConfig({
      databaseUrl: 'postgres://postgres:postgres@localhost:54329/slack_link_capture',
    });

    expect(config).toEqual({
      connectionString: 'postgres://postgres:postgres@localhost:54329/slack_link_capture',
    });
  });

  it('sanitizes ssl query params when sslmode=require is present', () => {
    const config = buildPoolConfig({
      databaseUrl:
        'postgres://user:pass@db.example/slack_link_capture?sslmode=require&application_name=slack-link-capture&sslrootcert=%2Ftmp%2Ffrom-url.pem',
    });

    expect(config.connectionString).toBe(
      'postgres://user:pass@db.example/slack_link_capture?application_name=slack-link-capture',
    );
    expect(config.ssl).toEqual({
      rejectUnauthorized: false,
    });
  });

  it('loads the aws rds ca file into the explicit ssl config', () => {
    const config = buildPoolConfig({
      databaseUrl:
        'postgres://user:pass@db.example/slack_link_capture?sslmode=require&sslrootcert=%2Ftmp%2Fignored.pem',
      awsRdsCaCertPath: '/tmp/rds-ca.pem',
      readFile: (path, encoding) => {
        expect(path).toBe('/tmp/rds-ca.pem');
        expect(encoding).toBe('utf8');
        return 'RDS CERT';
      },
    });

    expect(config.connectionString).toBe('postgres://user:pass@db.example/slack_link_capture');
    expect(config.ssl).toEqual({
      rejectUnauthorized: true,
      ca: 'RDS CERT',
    });
  });
});
