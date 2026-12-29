import { mkdirSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CopilotClient, RuntimeConnection, type CreateSessionOptions } from '@microsoft/copilot-sdk';
import { type ModelOption, tx } from '@orca/shared';
import { subscriptionEnv } from '../../connections/cli.ts';
import { AppError } from '../../errors.ts';

export interface CopilotRuntime {
  /** Orca'nın Copilot klasörü. Kullanıcının kendi Copilot ayarları ve kancaları buraya karışmaz. */
  home: string;
  open: (cwd: string, extra?: NodeJS.ProcessEnv) => CopilotClient;
  /** Yalnızca testte: GitHub yerine yerel bir model kullanılır. */
  local?: Pick<CreateSessionOptions, 'inference' | 'github'>;
}

/** Ortamdaki GitHub anahtarları başka işler içindir. Copilot onları kullanmaz, çalıştırdığı komutlar da göremez. */
const env = () => Object.fromEntries(Object.entries(subscriptionEnv())
  .filter(([key]) => !/^(COPILOT_.*|GITHUB_COPILOT_.*|(GH|GITHUB)(_ENTERPRISE)?_TOKEN)$/i.test(key)));

export function copilotRuntime(home: string): CopilotRuntime {
  return {
    home,
    open: (cwd, extra) => {
      mkdirSync(home, { recursive: true });
      return new CopilotClient({
        mode: 'empty', observability: { logLevel: 'error' },
        runtime: RuntimeConnection.forSpawnedStdio({ baseDirectory: home, workingDirectory: cwd, env: { ...env(), ...extra } }),
      });
    },
  };
}

export async function closeCopilot(client: CopilotClient) {
  const stopped = client.stop().then(() => true, () => false);
  const late = new Promise<boolean>((r) => { setTimeout(() => r(false), 5000).unref(); });
  if (!await Promise.race([stopped, late])) await client.forceStop().catch(() => {});
}

const choice = (runtime: CopilotRuntime) => join(runtime.home, 'orca-hesap');
export const saveAccount = (runtime: CopilotRuntime, accountId: string) => writeFile(choice(runtime), accountId);

/**
 * Orca'dan açılan hesap önce gelir. Yoksa Copilot'un bu bilgisayarda bulduğu GitHub girişi (örneğin `gh`) kullanılır
 * ve sonuç boştur. Hiçbiri yoksa hata verir.
 */
export async function copilotAccount(runtime: CopilotRuntime, client: CopilotClient): Promise<string | undefined> {
  const chosen = await readFile(choice(runtime), 'utf8').catch(() => '');
  if (chosen && (await client.rpc.account.list()).some((a) => a.accountId === chosen)) return chosen;
  if (!(await client.getAuthStatus()).isAuthenticated) throw new AppError(409, tx("GitHub oturumu açık değil. Bağlantılar'dan oturum aç.", 'You are not signed in to GitHub. Sign in from Connections.'), 'login');
  return undefined;
}

export async function listCopilotModels(runtime: CopilotRuntime): Promise<ModelOption[]> {
  const client = runtime.open(tmpdir());
  try {
    await client.start().catch(() => { throw new AppError(502, tx('GitHub Copilot başlatılamadı', 'Could not start GitHub Copilot')); });
    const accountId = await copilotAccount(runtime, client);
    const account = accountId && (await client.rpc.account.list()).find((a) => a.accountId === accountId);
    const selectionId = account && (await client.rpc.account.getAllUsers()).find(({ authInfo: a }) => a.type === 'user' && a.login === account.login)?.selectionId;
    const models = await client.rpc.models.list(selectionId ? { selectionId } : {}).then((r) => r.models, () => []);
    const usable = models.filter((m) => !m.utility && m.policy?.state !== 'disabled');
    if (!usable.length) throw new AppError(409, tx('Copilot bu GitHub hesabı için model vermedi. İnternet bağlantını kontrol et veya Copilot açık olan bir hesapla oturum aç.', 'Copilot returned no models for this GitHub account. Check your internet connection or sign in with an account that has Copilot.'), 'login');
    return usable.map((m) => ({ id: m.id, name: m.name, note: m.vendor ?? '' }));
  } finally {
    await closeCopilot(client);
  }
}
