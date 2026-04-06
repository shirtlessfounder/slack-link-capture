import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const migrationSql = readFileSync(
  fileURLToPath(new URL('../../../src/db/migrations/0001_init.sql', import.meta.url)),
  'utf8',
);

describe('0001_init.sql', () => {
  it('grants niyant privileges on slack link capture tables and sequences when the role exists', () => {
    expect(migrationSql).toContain("WHERE rolname = 'niyant'");
    expect(migrationSql).toContain('GRANT ALL PRIVILEGES ON TABLE sl_links TO niyant;');
    expect(migrationSql).toContain('GRANT ALL PRIVILEGES ON TABLE sl_link_media TO niyant;');
    expect(migrationSql).toContain('GRANT ALL PRIVILEGES ON TABLE sl_channel_cursors TO niyant;');
    expect(migrationSql).toContain('GRANT ALL PRIVILEGES ON TABLE sl_capture_attempts TO niyant;');
    expect(migrationSql).toContain('GRANT ALL PRIVILEGES ON SEQUENCE sl_links_id_seq TO niyant;');
    expect(migrationSql).toContain('GRANT ALL PRIVILEGES ON SEQUENCE sl_link_media_id_seq TO niyant;');
    expect(migrationSql).toContain(
      'GRANT ALL PRIVILEGES ON SEQUENCE sl_channel_cursors_id_seq TO niyant;',
    );
    expect(migrationSql).toContain(
      'GRANT ALL PRIVILEGES ON SEQUENCE sl_capture_attempts_id_seq TO niyant;',
    );
  });
});
