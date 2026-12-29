import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { join } from 'node:path';
import { buildApp } from '../apps/server/src/api/app.ts';
import { loadConfig } from '../apps/server/src/config.ts';
import { seedTeam } from '../apps/server/src/org/demo.ts';
import { fakeCopilot, fakeOpenRouter } from '../apps/server/test/sahte-giris.ts';
import { memorySecrets } from '../apps/server/src/connections/secrets.ts';
import type { AgentAdapter, AgentEvent, SessionRequest } from '../apps/server/src/providers/types.ts';

const task = (id: string, agentId: string, title: string, dependsOn: string[] = []) => ({
  id, agentId, title, dependsOn, goal: title, context: '', acceptanceCriteria: ['Çalışmalı'], fileScope: [], complexity: 2,
});

/** Telefon için harcama uygulaması: önce araştırma ve mimari, sonra senior, mid ve junior ekip. */
function expenses(req: SessionRequest, boss: string) {
  const hire = (id: string, roleId: string, managerId: string, reason: string, level?: string) => ({ id, roleId, managerId, reason, ...(level && { level }) });
  if (!req.prompt.includes('Keşif aşaması bitti')) return {
    stage: 'discovery', summary: 'Önce benzer uygulamalar araştırılacak, sonra mimari seçilecek.', questions: [],
    tasks: [task('r', 'ar', 'Benzer uygulamalar ve teknolojiler'), task('m', 'mi', 'Mimari ve teknoloji seçimi', ['r'])],
    newAgents: [hire('ar', 'arastirmaci', boss, 'Literatür ve teknoloji taraması'), hire('mi', 'mimar', boss, 'Mimari kararlar')],
  };
  return {
    stage: 'build', summary: 'Telefona kurulabilen bir web uygulaması yapılacak.', questions: [],
    tasks: [{ ...task('a', 's', 'Harcama ekranları'), complexity: 5 }],
    newAgents: [
      hire('s', 'frontend', boss, 'Ekranların bütünü', 'senior'),
      hire('m1', 'frontend', 's', 'Harcama girişi', 'mid'), hire('m2', 'frontend', 's', 'Aylık özet', 'mid'),
      hire('j1', 'frontend', 'm1', 'Form', 'junior'), hire('j2', 'frontend', 'm1', 'Liste', 'junior'), hire('j3', 'frontend', 'm2', 'Grafik', 'junior'),
      hire('i', 'inceleyici', boss, 'Son denetim'),
    ],
  };
}

async function* team(req: SessionRequest): AsyncGenerator<AgentEvent> {
  const [project, role] = req.agentId.split(':');
  const at = (key: string) => `${project}:${key}`;
  if (req.purpose === 'rescue') {
    yield { type: 'done', text: '', data: { action: 'retry', note: 'Daha küçük adımlarla ilerle.', tasks: [] } };
  } else if (req.purpose === 'review') {
    yield { type: 'done', text: '', data: { verdict: 'accept', feedback: '', criteria: [] } };
  } else if (req.purpose === 'quality') {
    const findings = role === 'test' ? [{ severity: 'low', file: 'kontrol.cjs', line: 1, description: 'Kontrol yalnızca metin dosyalarına bakıyor.', taskId: 't0' }] : [];
    yield { type: 'done', text: '', data: { findings } };
  } else if (req.purpose === 'triage') {
    const taskId = /- (t\d+) \(Backend/.exec(req.prompt)![1];
    yield { type: 'done', text: '', data: { fixes: [{ taskId, description: 'backend.txt içinde HATA var.' }] } };
  } else if (role === 'orkestrator' && req.prompt.includes('Rol önerisi')) {
    // Kullanıcının tanımladığı rol, sistem mesajındaki listeden seçilir.
    const roleId = /(ozel-[0-9a-f]+) \(/.exec(req.systemPrompt ?? '')![1];
    yield { type: 'done', text: '', data: {
      summary: 'Ekran tanımı ve başlıklar.', questions: [],
      tasks: [{ ...task('a', at('uiux'), 'Ekran tanımı'), complexity: 4, tier: 'strong' }, { ...task('b', at('frontend'), 'Arama ekranı', ['a']), complexity: 4, tier: 'strong' }, task('c', 'yeni', 'Başlıklar', ['b'])],
      newAgents: [{ id: 'yeni', roleId, managerId: at('yazilim-y'), reason: 'Arama görünürlüğü' }],
    } };
  } else if (role === 'orkestrator' && /harcama|Keşif aşaması/.test(req.prompt)) {
    yield { type: 'done', text: '', data: expenses(req, req.agentId) };
  } else if (req.purpose === 'plan' && role!.startsWith('frontend-')) {
    const reports = [...req.systemPrompt!.matchAll(/\(kimlik: ([^,]+), (?:mid|junior)/g)].map((m) => m[1]!);
    yield { type: 'done', text: '', data: { summary: 's', tasks: reports.map((id, i) => ({ ...task(`x${i}`, id, `Parça ${i + 1}`), fileScope: [`${i}/**`] })) } };
  } else if (role === 'orkestrator') {
    yield { type: 'done', text: '', data: {
      summary: 'Önce tasarım, sonra uygulama yapılacak.', questions: [], tasks: [task('a', at('tasarim-y'), 'Sayfa tasarımı'), task('b', at('yazilim-y'), 'Sayfanın uygulanması', ['a'])],
      newAgents: [],
    } };
  } else if (role === 'tasarim-y') {
    yield { type: 'done', text: '', data: { summary: 's', tasks: [task('x', at('uiux'), 'Ekran tanımı')] } };
  } else if (role === 'yazilim-y') {
    yield { type: 'done', text: '', data: { summary: 's', tasks: [task('x', at('backend'), 'Form ucu'), task('y', at('frontend'), 'Form ekranı')] } };
  } else {
    const call = { name: 'Write', input: { file_path: join(req.cwd, 'src', `${role}.txt`) } };
    yield { type: 'tool', ...call };
    await sleep(900);
    // "Aksayan" işte frontend önce düşer, yeniden denenince de uzun süre ses vermez.
    if (role === 'frontend' && existsSync(join(req.cwd, 'aksa.txt'))) {
      if (!req.prompt.includes('Daha küçük adımlarla')) throw new Error('Bağlantı kesildi');
      await sleep(5000);
    }
    mkdirSync(join(req.cwd, 'src'), { recursive: true });
    // Kontrolü olan projede backend ilk seferde bilerek hatalı yazar.
    const broken = role === 'backend' && existsSync(join(req.cwd, 'kontrol.cjs')) && !req.prompt.includes('Kalite denetimi');
    writeFileSync(call.input.file_path, broken ? 'HATA\n' : `${role}\n`);
    yield { type: 'tool_done', ...call };
    yield { type: 'done', text: '', data: { status: 'completed', summary: `${role} hazır`, openIssues: [] } };
  }
}

/** Model kullanmadan gerçek iş akışını yürütür: git, izin ve aktarma gerçektir. */
const adapter: AgentAdapter = {
  async *run(req) {
    yield { type: 'session', ref: 'sahte' };
    if (req.schema) {
      await sleep(600);
      yield* team(req);
      return;
    }
    const { allow } = await req.authorize('Bash', { command: 'npm test', description: 'Testleri çalıştırır' });
    const call = { name: 'Write', input: { file_path: join(req.cwd, 'src', 'Sepet.ts') } };
    yield { type: 'tool', ...call };
    writeFileSync(call.input.file_path, `export const sepet = '${req.prompt}';\n`);
    yield { type: 'tool_done', ...call };
    yield { type: 'done', text: `Sepeti güncelledim. Test izni: ${allow ? 'var' : 'yok'}.` };
  },
};

const config = loadConfig();
// Codex oturumu kapalı başlar, sahte giriş dosyayı oluşturunca açılır.
const scratch = mkdtempSync(join(tmpdir(), 'orca-codex-'));
Object.assign(process.env, { SAHTE_CODEX: 'giris', SAHTE_CODEX_GUNLUK: join(scratch, 'gunluk'), SAHTE_CODEX_HESAP: join(scratch, 'hesap') });
const codex: [string, string[]] = [process.execPath, [fileURLToPath(new URL('../apps/server/test/sahte-codex.mjs', import.meta.url))]];
const app = await buildApp({ ...config, tools: { codex, copilot: fakeCopilot(1500).runtime, openRouter: await fakeOpenRouter() }, ...(!process.env.ORCA_TEST_EMPTY && { seed: seedTeam }), secrets: memorySecrets(), ports: [config.port], adapters: { 'claude-code': adapter }, ...(process.env.ORCA_TEST_SILENCE && { silenceMs: Number(process.env.ORCA_TEST_SILENCE) }) });
await app.listen({ host: '127.0.0.1', port: config.port });
