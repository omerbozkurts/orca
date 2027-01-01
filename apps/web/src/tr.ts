import type { AgentStatus, ApiFormat, CheckResult, ConnectionProvider, ContextItem, HandoffKind, Permission, QualityReport, Method, RoleArea, RoleIcon, RunStatus, Severity, TaskStatus, Tier } from '@orca/shared';
import { locale } from '@orca/shared';
import { en } from './en.ts';
import { language } from './lang.ts';

const money = (usd: number) => (usd < 0.01 ? '0,01 $ altı' : `${usd.toFixed(2).replace('.', ',')} $`);

/** Arayüz metinleri burada, İngilizceleri `en.ts` dosyasındadır. Eksik çeviriyi derleyici bulur. */
const turkish = {
  runStatus: {
    draft: 'Hazırlanıyor', analyzing: 'İstek inceleniyor', awaiting_plan_approval: 'Plan onayı bekliyor',
    running: 'Çalışıyor', integrating: 'Birleştiriliyor', quality: 'Kalite kontrolünde',
    awaiting_final_approval: 'Son onayı bekliyor', completed: 'Tamamlandı', paused: 'Duraklatıldı',
    failed: 'Başarısız', cancelled: 'İptal edildi',
  } satisfies Record<RunStatus, string>,
  taskStatus: {
    pending: 'Sırada', ready: 'Hazır', running: 'Çalışıyor', waiting_children: 'Alt görev bekliyor',
    waiting_approval: 'Onay bekliyor', reviewing: 'İnceleniyor', revision: 'Düzeltilecek',
    done: 'Tamamlandı', failed: 'Başarısız', cancelled: 'İptal edildi',
  } satisfies Record<TaskStatus, string>,
  agentStatus: {
    idle: 'Boşta', working: 'Çalışıyor', waiting: 'Bekliyor', approval: 'Onay istiyor', done: 'Tamamladı', failed: 'Hata',
  } satisfies Record<AgentStatus, string>,
  handoff: {
    assign: 'Görev', deliver: 'Teslim', revise: 'Düzeltme', question: 'Soru', answer: 'Yanıt', escalate: 'Üste taşıma',
  } satisfies Record<HandoffKind, string>,
  contextNames: { system: 'Sistem talimatı', tools: 'Temel araçlar' } as Record<string, string>,
  contextKind: {
    system: 'Sistem', tools: 'Araçlar', mcp: 'MCP sunucuları', skill: 'Skill’ler', memory: 'Bellek dosyaları',
  } satisfies Record<ContextItem['kind'], string>,
  tier: { expert: 'Uzman', strong: 'Güçlü', balanced: 'Dengeli', fast: 'Hızlı' } satisfies Record<Tier, string>,

  simulation: 'Simülasyon',
  tasksDone: (done: number, all: number) => `${done}/${all} görev`,
  pause: 'Duraklat', resume: 'Sürdür', cancel: 'İptal et', theme: 'Temayı değiştir',
  reconnecting: 'Sunucu bağlantısı koptu, yeniden deneniyor',
  loading: 'Çalışma alanı yükleniyor',
  loadFailed: 'Çalışma alanı açılamadı. Sunucunun çalıştığından emin ol.', retry: 'Yeniden dene',
  chat: 'Orkestratör sohbeti', you: 'Sen', orchestrator: 'Orkestratör',
  chatEmpty: 'Ne yapılmasını istediğini yaz. Ekip işi bölüşüp burada sana rapor verecek.',
  chatEmptyNote: 'Şu an gerçek model çalışmıyor. Ne yazarsan yaz, “yeni sayfa” örneği oynatılır.',
  chatEmptyRealTitle: 'Ne yapmak istediğini kısaca yaz. Orkestratör gereken ekibi kurar, işi böler ve önce sana planı gösterir.',
  emptyTeam: 'Ekip henüz kurulmadı. İşini yazınca orkestratör gereken ajanları önerir, onayladıkça burada belirirler.',
  discoveryNote: 'Bu aşamada kod yazılmaz. Araştırma ve mimari bitince yapım planı ayrıca onayına gelir.',
  level: 'Kıdem', noLevel: 'Kıdemsiz', levelHint: 'Senior güçlü, mid dengeli, junior hızlı modelle çalışır. Senior ve mid altına ajan bağlanabilir.',
  chatEmptyReal: 'Küçük işler için tek bir ajan da seçebilirsin, daha az token harcar. Ajanlar projenin ayrı kopyalarında çalışır. Sen değişiklikleri inceleyip onaylayana kadar dosyaların değişmez.',
  realPlaceholder: 'Yapılacak işi yaz', setupPlaceholder: 'Önce yukarıdaki eksiği tamamla', revisePlaceholder: 'Düzeltme istiyorsan yaz',
  worker: 'İşi yapacak', wholeTeam: 'Ekip (orkestratör dağıtır)', planPlaceholder: 'Planda değişiklik istiyorsan yaz', workerCannot: 'Bu ajanın bağlantısı kaldırılmış. Ajanın panelinden bir model seç.',
  noGit: 'Bu projede git yok.', skipGit: 'Git’siz devam et', gitSkipped: 'Git’siz çalışıyor.', useGit: 'Git’e geç',
  skipGitHint: 'Projene git eklenmez. Orca değişiklikleri kendi veri klasöründe takip eder.',
  noCommit: 'Projede henüz commit yok.', initGit: 'Git’i hazırla ve ilk commit’i at',
  dirty: (n: number) => `${n} dosyada commit edilmemiş değişiklik var, ajan bunları görmez. Son commit’ten başla`,
  approveRun: 'Bu iş boyunca izin ver', showChanges: 'Değişiklikleri gör',
  changesEmpty: 'Ajan işi bitirince değişiklikler burada görünür.', changesClosed: 'Bu işin bekleyen değişikliği yok.', diffCut: 'Değişiklik çok büyük, yalnızca başı gösteriliyor.',
  requestPlaceholder: 'Web siteme yeni bir sayfa ekle', answerPlaceholder: 'Yanıtını yaz',
  busyPlaceholder: 'İş sürüyor', pausedPlaceholder: 'İş duraklatıldı', approvalPlaceholder: 'Önce yukarıdaki isteği yanıtla',
  send: 'Gönder',
  approve: { clarification: 'Varsayımla devam et', plan: 'Planı onayla', permission: 'Bu kez izin ver', checks: 'Onayla', escalation: 'Olduğu gibi kabul et', final: 'Aktar' },
  reject: { clarification: '', plan: 'İşi iptal et', permission: 'Reddet', checks: 'Bu işte atla', escalation: 'İşi iptal et', final: 'İşi iptal et' },
  checks: 'Kontroller', editChecks: 'Düzenle', checksLoading: 'Komutlar aranıyor',
  checksSaved: 'Her iş bitince bu komutlar çalışır. Biri başarısız olursa iş düzeltmeye döner.',
  checksDetected: 'Projende bu komutları bulduk. Onaylarsan her iş bitince çalışırlar, biri başarısız olursa iş düzeltmeye döner.',
  checksNone: 'Projede bilinen bir kontrol komutu bulunamadı. Varsa kendin ekleyebilirsin.',
  checksSetup: 'Hazırlık komutu', checksSetupHint: 'npm ci (gerekmiyorsa boş bırak)', checksCommands: 'Kontrol komutları',
  checkName: (n: number) => `${n}. kontrolün adı`, checkCommand: (n: number) => `${n}. komut`, removeCheck: (n: number) => `${n}. kontrolü sil`,
  addCheck: 'Kontrol ekle', useDetected: 'Bulunanları kullan', saveChecks: 'Onayla ve kaydet',
  checksRisk: 'Komutlar projenin ayrı bir kopyasında ama senin yetkinle çalışır ve ajanların yazdığı kodu çalıştırır.',
  launch: 'Çalıştır', launchHint: 'Projeyi çalıştır', launchTitle: 'Projeyi çalıştır', launchDetails: 'Çalıştırma komutu ve çıktısı',
  launchRunning: 'Çalışıyor', openSite: 'Siteyi aç', stop: 'Durdur', launchStop: 'Projeyi durdur',
  launchFailed: 'Çalışmadı, nedenini gör', launchEnded: 'Bitti, çıktıyı gör', launchOutput: 'Projenin çıktısı', launchCommand: 'Başlatma komutu',
  launchSaved: 'Proje bu komutla çalışır.', launchDetected: 'Projende bu komutu bulduk. Onaylarsan sonraki açılışlar tek tıkla olur.',
  launchPage: 'Projedeki sayfa doğrudan açılır, komut gerekmez. İstersen kendi komutunu yazabilirsin.',
  launchNone: 'Projeyi başlatacak bir şey bulunamadı. Henüz bir şey yapılmadıysa önce ekibe iş ver, komutu biliyorsan kendin yaz.',
  launchSetup: 'Gerekli paketler kurulu değil, önce bu komutla kurulacak:', useDetectedCommand: 'Bulunan komutu kullan',
  launchRisk: 'Komut proje klasöründe, senin yetkinle çalışır. Süren işin değişiklikleri ancak aktarıldıktan sonra görünür.',
  launchLive: 'Proje çalışıyor. Orca kapanınca o da durur.',
  quality: 'Kalite denetimi', qualityRound: (n: number) => `${n}. tur`,
  qualityResult: { passed: 'Kalite denetimi geçti', failed: 'Kalite denetimi sorun buldu', incomplete: 'Yeni sorun yok ama denetim eksik' } satisfies Record<QualityReport['result'], string>,
  checkStatus: { passed: 'geçti', failed: 'başarısız', known: 'önceden de başarısızdı' } satisfies Record<CheckResult['status'], string>,
  severity: { critical: 'Kritik:', high: 'Önemli:', medium: 'Orta:', low: 'Not:' } satisfies Record<Severity, string>,
  seconds: (ms: number) => `${(ms / 1000).toFixed(1)} sn`, messages: 'Mesajlar', checkOutput: 'Kontrol çıktısı', noOutput: 'Çıktı yok.', checksSkipped: 'Kontroller bu işte senin isteğinle çalıştırılmadı.',
  checksAbsent: 'Çalıştırılacak kontrol komutu yok.', noTests: 'Projede test yok.', notReviewed: 'Ajan incelemesi yapılmadı.',
  permissionFrom: (name: string) => `${name} komut çalıştırmak istiyor`, webFrom: (name: string) => `${name} bu siteden sayfa okumak istiyor`,
  pendingApprovals: (n: number) => (n ? `Onay bekleyen: ${n}` : 'Bekleyen onay yok'),
  lastEvent: (text: string) => `Son olay: ${text}`,
  canvas: 'Organizasyon şeması', lastHandoff: 'Son aktarım', more: (n: number) => `ve ${n} aktarım daha`,
  close: 'Kapat', artifacts: 'Teslimler',
  tabs: { model: 'Model', settings: 'Ayarlar', task: 'Görev', activity: 'Etkinlik', context: 'Bağlam' },
  noTask: 'Bu ajana henüz görev verilmedi.', noActivity: 'Henüz etkinlik yok.',
  goal: 'Beklenen sonuç', criteria: 'Kabul ölçütleri', usage: 'Harcanan token',
  cost: (usd: number) => `tahmini ${money(usd)}`,
  budget: 'İş başına bütçe ($)', noBudget: 'Sınır yok', budgetHint: 'API anahtarıyla çalışan modellerin tahmini harcaması bu sınıra gelince iş duraklar. Abonelikler sayılmaz.',
  spent: (usd: number) => `Bu işte şu ana kadar ${money(usd)}.`,
  tiers: 'Seviyeler', tiersHint: 'Orkestratör görevin zorluğuna göre seviye seçer. Boş seviyede ajanın kendi modeli çalışır.', agentsOwn: 'Ajanın kendi modeli',
  pricesHint: 'Fiyatlar 1 milyon token başına dolardır, önce girdi sonra çıktı. Bütçe kullanıyorsan gerekir.', addPrice: 'Fiyat ekle', input: 'Girdi', output: 'Çıktı',
  priceModel: (n: number) => `${n}. fiyatın modeli`, priceInput: (n: number) => `${n}. fiyat, girdi`, priceOutput: (n: number) => `${n}. fiyat, çıktı`, removePrice: (n: number) => `${n}. fiyatı kaldır`,
  usageValue: (i: string, o: string) => `${i} girdi, ${o} çıktı`,

  overviewHint: 'Bağlamdaki her öge, ajanın her isteğinde yeniden gönderilir. Ayrıntı için bir ajan seç.',
  finishedAgents: (n: number, t: string) => `${n} ajanın işi bitti. Bağlamlarında ${t} token konuşma duruyor.`,
  clearAll: 'Hepsini temizle',
  contextTotal: (used: string, max: string) => `${used} / ${max} token`,
  fixedPart: (t: string) => `Her istekte sabit ${t}`, conversation: 'Konuşma',
  used: 'kullanılıyor', unused: 'kullanılmıyor', off: 'kapalı', required: 'gerekli',
  disableUnused: 'Kullanılmayanları kapat', saves: (t: string) => `İstek başına ${t} token kazandırır`,
  autoCompact: 'Otomatik sıkıştırma',
  autoCompactHint: (t: string) => `Bağlam ${t} tokena ulaşınca konuşma özetlenir.`,
  autoCompactOff: 'Bağlam dolana kadar konuşma özetlenmez.',
  compactWindow: 'Sıkıştırma boyutu', compactNow: 'Şimdi sıkıştır',
  autoClear: 'Görev bitince temizle', autoClearHint: 'Ajanın açık görevi kalmayınca konuşması silinir.',
  finished: 'Bu ajanın işi bitti.', finishedHint: (t: string) => `Konuşmayı temizlersen sonraki görev ${t} token daha hafif başlar. Teslimler silinmez.`,
  clear: 'Bağlamı temizle', clearBlocked: 'Açık görevi varken temizlenemez.',
  effectNote: 'Değişiklikler ajanın sonraki oturumunda geçerli olur.',
  effectNoteSample: 'Değişiklikler ajanın sonraki turunda geçerli olur. Değerler simülasyona aittir.',
  noContext: 'Bağlam dökümü, ajan ilk işini bitirince görünür.',

  addProject: 'Proje aç', closeProject: (n: string) => `${n} sekmesini kapat`,
  pickTitle: 'Hangi projede çalışalım?', pickHint: 'Klasör kopyalanmaz, olduğu yerde açılır.',
  recent: 'Son projeler', noRecent: 'Açtığın projeler burada görünecek.', sampleProject: 'Simülasyonun dosya yazdığı örnek proje',
  folderPath: 'Klasör yolu', folderPlaceholder: 'Klasör yolunu yapıştır veya aşağıdan seç', places: 'Bilgisayar', up: 'Üst klasör',
  openFolder: 'Bu klasörü aç', noFolders: 'Burada başka klasör yok.',
  files: 'Dosyalar', emptyFolder: 'Klasör boş',
  mark: { active: 'çalışılıyor', ai: 'YZ', added: 'yeni', modified: 'değişti' },
  activeHint: (n: string) => `${n} şu an burada`, aiHint: (n: string) => `${n} değiştirdi`,
  timelineKey: { plan: 'Planlanan', real: 'Gerçekleşen', now: 'Şimdi' }, columnEmpty: 'Görev yok',
  views: { team: 'Ekip', tasks: 'İş akışı', code: 'Kod', changes: 'Değişiklikler', history: 'Geçmiş' }, viewsLabel: 'Görünüm', overview: 'Ekip özeti', agentTabs: 'Ajan ayrıntıları',
  canvasKeys: 'Ok tuşlarıyla ajanlar arasında gezilir, Enter ayrıntıları açar, Home orkestratöre döner.',
  viewFailed: 'Bu görünüm açılırken hata oluştu.',

  workflowModes: 'İş akışı görünümü', workflowMode: { board: 'Pano', list: 'Liste', timeline: 'Zaman çizelgesi' },
  columns: { waiting: 'Bekliyor', ready: 'Hazır', doing: 'Yapılıyor', review: 'İncelemede', over: 'Bitti' },
  method: 'Çalışma biçimi', methods: { free: 'Serbest', kanban: 'Kanban', scrum: 'Scrum' } satisfies Record<Method, string>,
  methodHint: {
    free: 'Serbest biçimde hazır olan görev hemen başlar.',
    kanban: 'Kanban’da aynı anda yapılan görev sayısı sınırlıdır, biri bitince sıradaki başlar.',
    scrum: 'Scrum’da iş sprintlere bölünür. Bir sprint bitmeden sonraki başlamaz.',
  } satisfies Record<Method, string>,
  wip: (n: number) => `Süren ${n} /`, wipLimit: 'Aynı anda yapılan görev sınırı', wipHint: 'Yeni sınır süren işe de hemen uygulanır.',
  task: 'Görev', agent: 'Ajan', agentAndRole: 'Ajan ve rolü', status: 'Durum', planned: 'Planlanan', actual: 'Gerçekleşen', duration: 'Süre', unplanned: 'Planlanmadı',
  complexity: 'Büyüklük', points: (n: number) => `${n} puan`, sprint: (n: number) => `Sprint ${n}`, sprintLabel: 'Sprint', partOf: 'Üst görevi', late: (t: string) => `${t} gecikti`,
  allAgents: 'Bütün ajanlar', allSprints: 'Bütün sprintler', filterAgent: 'Ajana göre süz', filterSprint: 'Sprinte göre süz',
  timelineEmpty: 'Zaman çizelgesi, plan onaylanıp görevler dağıtılınca dolar.',
  basis: (n: number) => (n ? `Planlanan zamanlar, son ${n} görevin hızından çıkarılan tahmindir.` : 'Planlanan zamanlar kaba tahmindir. Birkaç görev bitince senin projelerindeki hıza göre hesaplanır.'),
  basisSample: 'Planlanan zamanlar simülasyonun hızına göredir.',
  tasksEmpty: 'Bir iş başlayınca görevler, kimin yaptığı ve planlanan zamanı burada görünür.', waitsFor: 'Beklediği', blocks: 'Bunu bekleyen', showAgent: (n: string) => `${n} ajanını göster`,

  historyEmpty: 'Bu projede henüz iş yok.', historyLoading: 'Geçmiş yükleniyor', tokenCount: (n: string) => `${n} token`,
  play: 'Oynat', pausePlay: 'Oynatmayı duraklat', playRun: (r: string) => `${r} işini oynat`, backToHistory: 'Geçmiş listesine dön', replaying: 'Tekrar oynatma',
  timeline: 'Zaman çizgisi', speed: 'Oynatma hızı', replayHint: 'Mesajlar oynatıldıkça burada görünür. Şemada bir ajana tıklayınca o andaki görevi açılır.',

  settings: 'Ayarlar', settingsLoading: 'Ayarlar yükleniyor', saveSettings: 'Kaydet',
  limits: { maxSessions: 'Aynı anda çalışan ajan', maxPerProvider: 'Aynı bağlantıyı kullanan ajan' },
  autoSwitch: 'Kota dolunca başka modele geç', autoSwitchHint: 'Kotası dolan ajan, bağlı olduğun başka bir araca geçer ve sana haber verilir. Proje kodun o aracın sağlayıcısına da gider. Senin seçtiğin modeller değişmez.',
  record: 'Ajan dosyası', recordHint: 'Rolü başka bir model devralınca işi buradan öğrenir. Orca bunu kendiliğinden günceller.',
  limitsHint: 'Yüksek sınır işi hızlandırır ama abonelik kotasını daha çabuk doldurur. Süren işe de hemen uygulanır.',

  silent: (n: string, minutes: number) => `${n} ${minutes} dakikadır yanıt vermiyor. Beklemeye devam ediliyor.`,
  estimate: (low: string, high: string, runs: number) => `Son ${runs} işe göre yaklaşık ${low === high ? low : `${low} ile ${high} arası`} token.`,
  prepareTasks: 'Bu komutu her görevin kopyasında da çalıştır', prepareTasksHint: 'Ajanlar kendi kopyalarında test çalıştırabilir. Büyük projede her görevi yavaşlatır.',
  older: (n: number) => `Önceki ${n} kaydı göster`,

  codeEmpty: 'İncelemek için soldan bir dosya seç.', outline: 'Yapı', noOutline: 'Bu dosyada listelenecek yapı bulunamadı.',
  binary: 'Bu dosya metin değil, gösterilemiyor.', large: 'Dosya 1 MB üzerinde, gösterilmiyor.',
  closeFile: (n: string) => `${n} dosyasını kapat`,
  resizeChat: 'Sohbet yüksekliği',

  modelsTab: 'Modeller', tokensTab: 'Token', modelsHint: 'Aracını veya modelini değiştirmek için bir ajana tıkla.',
  tool: 'Araç', pickModel: 'Model seç', loadingModels: 'Modeller alınıyor', typeModel: 'Model adını yaz', manual: 'Elle yaz…',
  save: 'Kaydet', details: 'Görev, etkinlik ve bağlam', managers: 'Bağlı olduğu yöneticiler', applyDown: (n: number) => `Altındaki ${n} ajana da uygula`,
  modelNote: 'Proje kodun, seçtiğin modelin sağlayıcısına gönderilir. Ajanlar dosya düzenlemek için araç çağırabilen bir modele ihtiyaç duyar.',
  connections: 'Bağlantılar', connectionsHint: 'Hesabınla oturum aç veya API anahtarı ekle.',
  signIn: 'Oturum aç', signInHint: {
    codex: 'ChatGPT hesabınla giriş yapman yeterli. Giriş sayfası tarayıcıda açılır, Orca parolanı görmez.',
    copilot: 'Copilot kullanan GitHub hesabınla giriş yap. Giriş sayfası tarayıcıda açılır, Orca parolanı görmez.',
  } as Partial<Record<ConnectionProvider, string>>,
  signInOpenRouter: 'OpenRouter hesabınla giriş yap, bağlantı kendiliğinden eklensin. Kullanım OpenRouter bakiyenden düşer.', signInOrKey: 'Anahtarın varsa aşağıya da yazabilirsin.',
  signInOpening: 'Giriş sayfası açılıyor',
  signInWaiting: 'Girişi açılan sayfada tamamla. Bitince burası kendiliğinden güncellenir.', signInPage: 'Sayfa açılmadıysa buradan aç', signInCancel: 'Vazgeç',
  connected: (n: number) => (n ? `Bağlı, ${n} model` : 'Bağlı, model adı elle yazılır'), checking: 'Kontrol ediliyor', recheck: 'Yeniden kontrol et',
  addConnection: 'Yeni bağlantı', provider: 'Sağlayıcı', name: 'Ad', address: 'Adres', apiKey: 'API anahtarı', optional: 'gerekmiyorsa boş bırak',
  keyNote: 'Anahtar Windows Kimlik Bilgisi Yöneticisi’nde saklanır. Proje kodun, bu bağlantıyı kullanan ajanlar çalıştığında seçtiğin sağlayıcıya gönderilir.',
  presetServices: 'Bulut servisleri', presetLocal: 'Bu bilgisayarda', presetOther: 'Diğer', customApi: 'Özel API',
  apiFormat: 'API biçimi', formats: { openai: 'OpenAI uyumlu', anthropic: 'Anthropic uyumlu', gemini: 'Gemini uyumlu' } satisfies Record<ApiFormat, string>,
  keyHeader: 'Anahtar başlığı', keyHeaderHint: { openai: 'Authorization', anthropic: 'x-api-key', gemini: 'x-goog-api-key' } satisfies Record<ApiFormat, string>,
  addHeader: 'Ek başlık ekle', headerName: (n: number) => `${n}. başlık adı`, headerValue: (n: number) => `${n}. başlık değeri`, removeHeader: (n: number) => `${n}. başlığı sil`,
  headerNameHint: 'Başlık adı', headerValueHint: 'Değer',
  test: 'Dene', testing: 'Deneniyor', testModel: 'Denenecek model', testHint: 'Modele kısa bir mesaj gönderilir, çok az token harcar.',
  testOk: (ms: number) => `Yanıt verdi ve araç kullanabiliyor (${(ms / 1000).toFixed(1)} sn).`,
  testNoTools: (ms: number) => `Yanıt verdi (${(ms / 1000).toFixed(1)} sn) ama araç çağırmadı. Dosya düzenleyen ajan için uygun olmayabilir.`,

  addAgent: 'Ajan ekle', addManagerAbove: (n: string) => `${n} üstüne yönetici ekle`, departments: 'Departmanlar', roles: 'Roller', templates: 'Şablonlar',
  insertHint: (up: string, down: string) => `Yeni yönetici ${up} ile ${down} arasına girer.`, insertTitle: 'Araya yönetici ekle',
  role: 'Rol', nameHint: 'Boş bırakırsan rolün adı kullanılır', manager: 'Yönetici', department: 'Departman', managersDepartment: 'Yöneticisinin departmanı', noDepartment: 'Departmansız',
  add: 'Ekle', newRole: 'Yeni rol tanımla', customRoles: 'Senin rollerin',
  roleAreas: { product: 'Ürün ve proje', design: 'Tasarım', software: 'Yazılım', data: 'Veri ve yapay zekâ', ops: 'Altyapı', quality: 'Kalite ve güvenlik', docs: 'İçerik ve belge' } satisfies Record<RoleArea, string>,
  collapse: (d: string) => `${d} departmanını daralt`, expand: (d: string, n: number) => `${d} departmanını aç, ${n} ajan gizli`, hidden: (n: number) => `+${n} ajan`,
  proposed: 'Öneri', dropHint: 'Bağlanacağı yöneticinin üzerine bırak',
  instructions: 'Talimat', instructionsHint: 'Bu ajanın her görevde uyacağı kurallar', permission: 'Yetki',
  permissions: { readonly: 'Yalnızca okur', reviewer: 'Okur ve kontrolleri çalıştırır', developer: 'Dosya yazar' } satisfies Record<Permission, string>,
  lockedByYou: 'Sen belirledin, orkestratör değiştirmez.', unlock: 'Kilidi aç', unlockField: (f: string) => `${f} kilidini aç`,
  modelLocked: 'Bu modeli sen seçtin. Orkestratör işin zorluğuna göre değiştiremez.',
  removeAgent: 'Ekipten çıkar', removeAgentConfirm: (n: string, up: string | null) => `${n} ekipten çıkarılsın mı?${up ? ` Altındakiler ${up} altına geçer.` : ''}`, yesRemove: 'Çıkar', cancelEdit: 'Vazgeç',
  autoTeam: 'Gereken ajanları sormadan ekle', autoTeamHint: 'Açıkken iş planı yine sorulur, ekibe eklenen ajanlar sorulmaz.', autoTeamFuture: 'Bundan sonra gereken ajanları sormadan ekle',
  addDepartment: 'Departman ekle', departmentName: 'Departman adı', parentDepartment: 'Üst departman', topLevel: 'En üstte', color: 'Renk',
  removeDepartment: (n: string) => `${n} departmanını sil`, departmentsHint: 'Silinen departmandaki ajanlar bir üst departmana geçer.', noDepartments: 'Henüz departman yok.',
  rolesHint: 'Orkestratör, tanımladığın uzman rollerini ihtiyaç duyarsa kendisi de önerir.', roleEditNote: 'Rolü değiştirmek ekipteki ajanları etkilemez, sonra eklenenlerde geçerli olur.',
  icon: 'Simge', iconName: { layers: 'Katman', pen: 'Kalem', server: 'Sunucu', window: 'Pencere', flask: 'Deney', search: 'Büyüteç', board: 'Pano', cycle: 'Döngü', target: 'Hedef', chart: 'Grafik', chip: 'Çip', cloud: 'Bulut', shield: 'Kalkan', text: 'Metin' } satisfies Record<RoleIcon, string>,
  kind: 'Tür', kinds: { manager: 'Yönetici', specialist: 'Uzman' }, tierLabel: 'Model seviyesi', roleInstructionsHint: 'Örneğin: Sayfa başlıklarını ve açıklamalarını düzelt, içerik metnine dokunma.',
  editRole: (n: string) => `${n} rolünü düzenle`, removeRole: (n: string) => `${n} rolünü sil`, startFrom: 'Hazır bir rolden başla', blank: 'Boş rol', saveRole: 'Rolü kaydet', noRoles: 'Henüz kendi rolün yok.',
  templatesHint: 'Ekibi modelleri, talimatları ve kilitleriyle saklar. Başka bir projede uygulayabilirsin.', templateName: 'Şablon adı', saveTemplate: 'Bu ekibi kaydet', noTemplates: 'Henüz şablon yok.',
  templateSize: (n: number) => `${n} ajan`, apply: 'Uygula', applyConfirm: (n: string) => `Bu projenin ekibi “${n}” ile değişecek.`, yesApply: 'Ekibi değiştir',
  removeTemplate: (n: string) => `${n} şablonunu sil`, sampleTemplate: 'Örnek projenin ekibi sabittir, şablonu kendi projende uygulayabilirsin.',
  taskTier: (t: string) => `${t}: model seviyesi`, yourChoice: 'sen seçtin', willJoin: (n: string, up: string, model: string) => `Ekibe eklenecek: ${n}, ${up} altında. Model: ${model}.`, after: (n: string) => `(${n} bitince)`,

  connect: 'Bağlan', connecting: 'Bağlanıyor', remove: (n: string) => `${n} bağlantısını sil`,

  sessionFailed: 'Oturum açılamadı', requestFailed: 'İstek tamamlanamadı',
  /** Kod ana hatlarındaki tür adları. Listede olmayan olduğu gibi yazılır. */
  symbols: {} as Record<string, string>,
  money, tokens: { million: 'mn', thousand: 'bin' }, units: { second: 'sn', minute: 'dk', hour: 'sa' },
};
export type Dictionary = typeof turkish;
export const tr: Dictionary = language === 'en' ? en : turkish;

const compact = new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 });
export const tokens = (n: number) =>
  n >= 1_000_000 ? `${compact.format(n / 1_000_000)} ${tr.tokens.million}` : n >= 1000 ? `${compact.format(n / 1000)} ${tr.tokens.thousand}` : String(n);

export const time = (at: string | number, seconds = false) => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', ...(seconds && { second: '2-digit' }) });
/** 14:20 - 14:35. Bir dakikadan kısa aralıkta saniye, başka günde tarih de yazılır. */
export const when = (start: string, end?: string) => {
  const day = new Date(start).toDateString() === new Date().toDateString() ? '' : `${new Date(start).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })} `;
  const short = !!end && Date.parse(end) - Date.parse(start) < 60_000;
  return `${day}${time(start, short)}${end ? ` - ${time(end, short)}` : ''}`;
};

/** 75000 → 1:15 */
export const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
export const span = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} ${tr.units.second}` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} ${tr.units.minute}` : `${Math.floor(ms / 3_600_000)} ${tr.units.hour} ${Math.round(ms / 60_000) % 60} ${tr.units.minute}`);
