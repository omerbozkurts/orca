import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

// Her dosya kendi sunucusunu ve veritabanını kullanır, bu yüzden birlikte çalışabilirler.
interface Suite { name: string; port: number; speed: number; server?: string; empty?: boolean; silence?: number; trace?: 'off' }

export const suites = (list: Suite[]) => defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  // Fazlası bilgisayarı yorar, git adımları zaman aşımına uğrar.
  workers: Math.min(list.length, 6),
  // Windows 11 ile gelir, ayrıca tarayıcı indirmek gerekmez.
  use: { channel: 'msedge', actionTimeout: 8_000, viewport: { width: 1440, height: 860 } },
  projects: list.map((s) => ({
    name: s.name, testMatch: `${s.name}.spec.ts`,
    use: { baseURL: `http://127.0.0.1:${s.port}`, trace: s.trace ?? 'retain-on-failure' },
  })),
  webServer: list.map((s) => ({
    command: `node ${s.server ?? 'apps/server/src/main.ts'}`,
    port: s.port,
    reuseExistingServer: false,
    env: {
      ORCA_PORT: String(s.port), ORCA_FAKE_SPEED: String(s.speed), ORCA_TEST_EMPTY: s.empty ? '1' : '', ORCA_TEST_SILENCE: s.silence ? String(s.silence) : '',
      ORCA_DATA_DIR: mkdtempSync(join(tmpdir(), 'orca e2e Ömer ')),
    },
  })),
});
