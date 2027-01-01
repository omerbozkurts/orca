# Orca: Çok Ajanlı Proje Orkestrasyon Aracı

> **Bu belge nedir?** Orca'nın mimarisi ve yapım planıdır. Proje bu belge üzerinden, bölüm 16'daki faz sırasıyla geliştirilecek.
> **Tarih:** 24 Aralık 2026 · **Durum:** Faz 0–7 ve 6b tamamlandı (28 Aralık 2026), Faz 8 isteğe bağlı · Projenin eski adı Orke'dir.

---

## 1. Özet

Orca, bir yazılım projesini **şirket gibi örgütlenmiş yapay zekâ ajanlarına** geliştirten, yerelde çalışan bir araçtır.

1. Kullanıcı mevcut projesinin klasörünü Orca'ya ekler.
2. En üstteki ajana (**Orkestratör**) isteğini yazar: *"Web siteme yeni bir sayfa ekle."*
3. Orkestratör gereken departmanları, rolleri ve modelleri belirler, kullanıcı isterse değiştirir.
4. İş yukarıdan aşağıya bölünür, sonuçlar aşağıdan yukarıya birleşir.
5. Birleşen iş Kalite departmanından geçer, kullanıcının onayıyla projeye aktarılır.
6. Bütün süreç canlı bir şemada izlenir: ajanlar arasındaki çizgilerde ışık hüzmeleri kayar, her ajanın altında o an ne yaptığı yazar.

### 1.1 Temel kararlar

| Konu | Karar | Neden |
|---|---|---|
| Çalışma şekli | Yerel sunucu + tarayıcı arayüzü | Proje dosyalarına ve bilgisayardaki CLI oturumlarına erişim gerekir |
| Dil | Uçtan uca TypeScript | Arayüz ve sunucu aynı veri tiplerini paylaşır |
| Kontrol | Akışı **kod** yönetir, kararları **modeller** verir | Akışı modele bırakmak sonsuz döngü ve kayıp görev üretir |
| Ajan çalıştırma | Claude Code, Codex ve Gemini CLI'ları | Dosya düzenleme, komut çalıştırma ve oturum açma bunlarda hazır |
| Dosya izolasyonu | Yazan her göreve ayrı git worktree | Ajanlar paralel çalışırken birbirinin dosyasını ezmez |
| Veri | SQLite, tek dosya | Kurulum gerektirmez |
| Görselleştirme | Gerçek olaylardan beslenir | Süs animasyonu yok: hüzme varsa gerçekten görev gitmiştir |

### 1.2 İlk sürümün kapsamı dışında

Çok kullanıcılı kullanım, bulutta barındırma, mobil arayüz, otomatik canlıya alma ve başkalarına dağıtım. Dağıtım istenirse önce bölüm 7.3 okunmalıdır.

---

## 2. Kavramlar

| Kavram | Anlamı |
|---|---|
| **Proje** | Orca'ya eklenen klasör |
| **Organizasyon** | Projedeki departman ve ajanların ağacı. Kalıcıdır, işler arasında yeniden kullanılır |
| **Departman** | Yazılım, Tasarım, Kalite gibi birim. İç içe olabilir |
| **Rol** | Ajan şablonu: talimat, araç izinleri, varsayılan model seviyesi |
| **Ajan** | Bir rolün organizasyondaki örneği |
| **İş (run)** | Kullanıcının tek bir isteği ve onun bütün yaşam döngüsü |
| **Görev (task)** | İşin bir ajana verilen parçası. Alt görevlere bölünebilir |
| **Oturum (session)** | Bir ajanın bir görev için yaptığı tek model çalıştırması |
| **Teslim (artifact)** | Görevin çıktısı: commit, rapor, tasarım notu, test sonucu |

**İki ayrı yapı karıştırılmamalıdır:**

- **Hiyerarşi:** Kim kime bağlı? Her zaman ağaçtır, her ajanın tek üstü vardır.
- **Görev bağımlılığı:** Hangi görev hangisini bekliyor? Döngüsüz yönlü çizgedir (DAG). Örneğin "arayüzü kodla", "ekranı tasarla" görevini bekler.

Arayüz hiyerarşiyi düz çizgiyle, bağımlılığı istenince açılan kesik çizgiyle gösterir.

---

## 3. Genel mimari

```mermaid
flowchart TB
    subgraph UI["Tarayıcı arayüzü (React)"]
        Canvas["Canlı organizasyon şeması"]
        Chat["Orkestratör sohbeti"]
        Panel["Ajan / görev / onay panelleri"]
    end
    subgraph Server["Yerel sunucu (Node.js)"]
        API["REST + WebSocket"]
        Engine["Orkestrasyon motoru"]
        Org["Organizasyon servisi"]
        Router["Model yönlendirici"]
        Git["Git / worktree servisi"]
        Perm["İzin ve bütçe denetimi"]
        Bus["Olay kaydı"]
        DB[("SQLite")]
    end
    subgraph Adapters["Sağlayıcı adaptörleri"]
        A1["Claude"]
        A2["Codex / OpenAI"]
        A3["Gemini"]
        A4["OpenAI uyumlu API"]
        A5["Sahte sağlayıcı (test)"]
    end
    UI <--> API
    API --> Engine
    API --> Org
    Engine --> Router --> Adapters
    Engine --> Git
    Adapters --> Perm
    Adapters --> Bus
    Engine --> Bus --> DB
    Bus --> API
```

**Ana ilke:** Modeller yalnızca şemaya uygun *kararlar* üretir ("bu görevi şu üç parçaya böl"). Görev oluşturma, sıralama, başlatma, yeniden deneme, birleştirme ve durdurma motorun kodundadır.

### 3.1 Teknoloji yığını

| Katman | Seçim | Not |
|---|---|---|
| Çalışma ortamı | Node.js 24 | Makinede kurulu |
| Paket yönetimi | npm workspaces | pnpm kurulu değil, ek kurulum gerektirmez |
| Sunucu | Fastify + WebSocket | |
| Doğrulama | Zod | Tüm model çıktıları ve API girdileri |
| Veritabanı | `node:sqlite` | Yerel derleme gerektirmez, `Repository` arayüzünün arkasında durur |
| Arayüz | React + Vite + TypeScript + Tailwind CSS | |
| Şema tuvali | React Flow (`@xyflow/react`) | Özel düğüm ve kenar desteği |
| Yerleşim | Kendi ağaç yerleşimimiz (`canvas/layout.ts`) | Genel yerleşim kütüphaneleri kalabalık ekibi ekrana sığmayacak kadar yayıyordu |
| Arayüz durumu | Zustand + TanStack Query | Canlı olaylar / sunucu verisi |
| Gizli bilgiler | `@napi-rs/keyring` | Windows Kimlik Bilgisi Yöneticisi |
| Test | Vitest + Playwright | |

### 3.2 Klasör yapısı

```text
orca/
├─ MIMARI.md
├─ package.json
├─ packages/
│  └─ shared/            # Zod şemaları, olay ve API tipleri
├─ apps/
│  ├─ server/src/
│  │  ├─ api/            # REST uçları, WebSocket
│  │  ├─ engine/         # Durum makinesi, zamanlayıcı, birleştirme
│  │  ├─ org/            # Departman, rol, ajan
│  │  ├─ providers/      # claude/ codex/ api/ (Gemini ve uyumlu servisler) fake/
│  │  ├─ routing/        # Model seviyesi seçimi
│  │  ├─ git/            # Worktree, commit, merge
│  │  ├─ security/       # İzinler, anahtarlar, bütçe
│  │  ├─ events/         # Olay kaydı ve yayını
│  │  ├─ prompts/        # Rol ve karar talimatları
│  │  └─ db/             # Şema, migration, repository
│  └─ web/src/
│     ├─ canvas/         # Düğümler, kenarlar, hüzme
│     ├─ features/       # projects, runs, agents, approvals, settings
│     └─ store/
└─ e2e/
```

Orca'nın verisi `%LOCALAPPDATA%\Orca\` altında tutulur (`orca.db`, `worktrees\`, `sohbetler\`, `logs\`). Kullanıcının projesine Orca dosyası yazılmaz.

---

## 4. Organizasyon ve ajanlar

### 4.1 Örnek yapı

Yeni projede yalnızca orkestratör vardır. Aşağıdaki gibi bir ekip, iş geldikçe kurulur ve ajanlar onaylandıkça şemada belirir.

```mermaid
flowchart TD
    O["Orkestratör"] --> Y["Yazılım Yöneticisi"]
    O --> T["Tasarım Yöneticisi"]
    O --> K["Kalite Yöneticisi"]
    Y --> B["Backend Geliştirici"]
    Y --> F["Frontend Geliştirici"]
    T --> U["UI/UX Tasarımcısı"]
    K --> TE["Test Mühendisi"]
    K --> R["Kod İnceleyici"]
```

### 4.2 Ajan türleri

| Tür | Yapar | Yapmaz |
|---|---|---|
| **Orkestratör** | İsteği analiz eder, ekibi kurar, işi departmanlara böler, son özeti verir | Kod yazmaz |
| **Yönetici** | Teknik kararı verir, görevi böler, sonuçları inceler ve birleştirir | Kural olarak kod yazmaz (istisna: birleştirme çakışması) |
| **Uzman** | Görevi yapar: kod, tasarım, test, inceleme | Alt görev açmaz, gerekirse üstünden ister (istisna: altında ekip olan senior ve mid) |

Her projede tek orkestratör bulunur ve silinemez. Yönetici katmanı sayısı serbesttir, varsayılan derinlik sınırı 5'tir.

**Kıdem.** Uzmana isteğe bağlı olarak senior, mid veya junior kıdemi verilir. Kıdem, bağlantının model seviyesini belirler: senior güçlü (Opus 5.6), mid dengeli (Sonnet 5.6), junior hızlı (Haiku 5.5). Başka sağlayıcıda o bağlantının seviye eşlemesi kullanılır. Senior ve mid altına daha düşük kıdemli uzman bağlanabilir. Altında ekip olan kıdemli ajan görevi böler, zor parçayı kendine ayırabilir, teslimleri inceler ve birleştirir. Karmaşıklık sınırı junior için 2, mid için 4'tür. Sınır, daha kıdemli bir aday varsa uygulanır.

### 4.3 Ekip nasıl kurulur?

1. Motor projeyi tarar: dosya ağacı, diller, bağımlılık dosyaları, README, varsa `CLAUDE.md` ve `AGENTS.md`.
2. Orkestratör mevcut organizasyonu ve rol kataloğunu görür, yapılandırılmış bir **ekip önerisi** üretir. Uzman, yönetici ve kıdem piramidi önerebilir, yeni bir ajan başka bir yeni ajanın altına bağlanabilir. Bir planda en çok 12 yeni ajan olur.
3. Öneri şemada yarı saydam görünür. Her ajan için gerekçe, model ve model seçim nedeni yazar.
4. Kullanıcı onaylar, düzenler veya "bundan sonra otomatik kur" der.

**Var olanı kullanma önceliklidir.** Uygun ajan varsa yenisi açılmaz. **Ekip işe göre ölçeklenir:** tek satırlık düzeltme için beş departman kurulmaz, bir uzman ve bir kalite kontrolü yeterlidir. Ara katman yalnızca altında en az iki ajan olacaksa önerilir. Kıdem piramidi ancak aynı alanda çok paralel iş varsa veya kullanıcı isterse kurulur, çünkü her katman ek planlama ve inceleme maliyeti getirir.

### 4.4 Kullanıcının yapabildikleri

- Departman ve alt departman oluşturma, yeniden adlandırma, silme
- Yeni rol tanımlama ve bu rolden ajan oluşturma
- İki katman arasına yönetici ekleme (çizgideki **+** düğmesi)
- Ajanı sürükleyerek başka yöneticiye bağlama (döngü oluşturan bağlantı reddedilir)
- Ajanın modelini, talimatını ve izinlerini değiştirme
- Organizasyonu şablon olarak kaydedip başka projede kullanma

Kullanıcının değiştirdiği alan **kilitlenir** (`lockedFields`), orkestratör üzerine yazamaz. Çalışan bir görevi olan ajanda yapılan değişiklik sonraki görevde geçerli olur.

### 4.5 Hazır roller

Orkestratör her projede vardır. Diğer roller alanlarına göre gruplanır, orkestratör yalnızca işin gerektirdiğini ekibe önerir:

| Alan | Roller |
|---|---|
| Ürün ve proje | Proje Yöneticisi, Scrum Master, Ürün Sahibi, İş Analisti, Araştırmacı |
| Yazılım | Yazılım Yöneticisi, Sistem Mimarı, Backend Geliştirici, Frontend Geliştirici, Full Stack Geliştirici, Mobil Geliştirici, Masaüstü Geliştirici, Oyun Geliştirici, Gömülü Yazılım Geliştirici, Entegrasyon Geliştirici |
| Tasarım | Tasarım Yöneticisi, UI/UX Tasarımcısı, Kullanıcı Deneyimi Araştırmacısı, Marka ve Grafik Tasarımcısı |
| Kalite ve güvenlik | Kalite Yöneticisi, Test Mühendisi, Test Otomasyon Mühendisi, Performans Mühendisi, Kod İnceleyici, Güvenlik İnceleyicisi, Erişilebilirlik Uzmanı, Gizlilik ve Uyum Uzmanı |
| Veri ve yapay zekâ | Veri Platformu Yöneticisi, Veritabanı Geliştirici, Veri Mühendisi, Veri Analisti, Yapay Zekâ Mühendisi |
| Altyapı | Altyapı Yöneticisi, DevOps Geliştirici, Bulut Mühendisi, Güvenilirlik Mühendisi (SRE), Sürüm Mühendisi, Destek Mühendisi |
| İçerik ve belge | Teknik Yazar, Ürün Metni Yazarı, Çeviri ve Yerelleştirme Uzmanı, İçerik ve SEO Uzmanı |

Proje Yöneticisi ve Scrum Master ayrı alanlardan uzmanları yönetebilir. Ürün Sahibi `docs/gereksinimler.md`, İş Analisti `docs/analiz.md` dosyasını yazar.

Araştırmacı benzer ürünleri, teknolojileri ve yayınları tarar, `docs/arastirma.md` dosyasını yazar. Sistem Mimarı mimariyi ve teknolojileri seçer, `docs/mimari.md` dosyasını yazar. Web'e yalnızca bu iki rol çıkabilir.

Tasarımcının ilk sürümdeki çıktısı görsel dosya değil, uygulanabilir tasarım tanımıdır: yerleşim, bileşenler, renk ve boşluk değerleri, durumlar, gerekirse HTML prototip.

---

## 5. Bir işin yaşam döngüsü

### 5.1 Örnek: "Web siteme yeni bir sayfa ekle"

```mermaid
sequenceDiagram
    actor K as Kullanıcı
    participant O as Orkestratör
    participant T as Tasarım Yön.
    participant Y as Yazılım Yön.
    participant U as Uzmanlar
    participant Q as Kalite
    K->>O: Yeni sayfa isteği
    O-->>K: Gerekirse netleştirme sorusu
    O->>K: Plan, ekip, tahmini kullanım
    K->>O: Onay
    O->>T: Sayfa tasarımı
    T->>U: Ekran tanımı
    U-->>T: Tasarım teslimi
    T-->>O: Onaylı tasarım
    O->>Y: Tasarımı uygula
    Y->>U: Backend ve frontend görevleri
    U-->>Y: Commit'ler
    Y-->>O: Birleştirilmiş departman işi
    O->>Q: Bütünü doğrula
    alt Hata var
        Q-->>Y: Bulgular
        Y->>U: Düzeltme görevi
        U-->>Q: Yeniden kontrol
    end
    Q-->>O: Geçti
    O->>K: Özet ve değişiklikler
    K->>O: Projeye aktar
```

### 5.2 İş durumları

`draft → analyzing → awaiting_plan_approval → running → integrating → quality → awaiting_final_approval → completed`

Her aşamadan `paused`, `failed` ve `cancelled` durumlarına geçilebilir.

**Keşif aşaması.** İstek yeni bir ürünse veya mimarisi belli değilse orkestratörün ilk planı `stage: discovery` olur: araştırma ve ona bağlı mimari görevi. Bu görevler bitince iş `running → analyzing` durumuna döner, orkestratör belgeleri okuyup yapım planını (`stage: build`) verir ve bu plan ayrıca onaya gelir. Projenin boş olduğunu motor saptar ve orkestratöre yeni ürün isteğinde keşfin zorunlu olduğunu bildirir. Bir işte en çok bir keşif olur. Yolu belli küçük işte keşif yapılmaz.

### 5.3 Görev durum makinesi

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> ready: bağımlılıklar tamam
    ready --> running: boş kapasite var
    running --> waiting_children: alt görevlere bölündü
    waiting_children --> reviewing: alt görevler bitti
    running --> waiting_approval: izin gerekli
    waiting_approval --> running: yanıtlandı
    running --> reviewing: teslim edildi
    reviewing --> done: kabul
    reviewing --> revision: düzeltme istendi
    revision --> running
    running --> failed: deneme hakkı bitti
    failed --> ready: yönetici veya kullanıcı yeniden başlattı
    failed --> cancelled: yönetici görevi böldü veya iş iptal edildi
    done --> [*]
```

Şemada gösterilmese de her etkin durumdan `cancelled` durumuna geçilebilir. Geçişler tek bir `transition(task, event)` fonksiyonundan yapılır, tanımsız geçiş hata verir. Durum değişikliği ve olayı aynı veritabanı işleminde yazılır.

### 5.4 Görev paketi

Bir ajan üst ajanın bütün konuşmasını almaz, kendine yeten bir paket alır:

```ts
interface TaskPacket {
  title: string;
  goal: string;                 // Beklenen sonuç
  context: string;              // Üst görevden gereken bilgi
  acceptanceCriteria: string[]; // Kontrol edilebilir maddeler
  fileScope: string[];          // Değiştirmesi beklenen yollar (glob)
  inputs: ArtifactRef[];        // Bağımlı görevlerin teslimleri
  constraints: string[];
  complexity: 1 | 2 | 3 | 4 | 5;
}
```

### 5.5 Karar şemaları

Yönetici ajanlar serbest metin değil, aşağıdaki kararları döndürür:

```ts
interface Decomposition {
  mode: 'delegate' | 'needs_clarification';
  technicalDecisions: { decision: string; reason: string }[];
  tasks: {
    tempId: string;
    assigneeAgentId?: string;   // Mevcut ajan
    newAgentRoleId?: string;    // Yoksa hangi rolden açılacak
    dependsOn: string[];        // tempId listesi
    packet: TaskPacket;
  }[];
  questions: string[];
}

interface Review {
  verdict: 'accept' | 'revise' | 'escalate';
  criteria: { criterion: string; met: boolean; evidence: string }[];
  feedback: string;
}

interface TaskResult {
  status: 'completed' | 'blocked';
  summary: string;
  artifacts: ArtifactRef[];
  openIssues: string[];
}
```

Çıktı Zod ile doğrulanır. Hatalıysa doğrulama hatası modele bir kez geri gönderilir, yine hatalıysa oturum başarısız sayılır. Motor ayrıca bağımlılıklarda döngü olmadığını, atanan ajanın yöneticinin altında bulunduğunu ve sınırların aşılmadığını denetler.

### 5.6 Zamanlayıcı

- Bağımlılığı biten görevleri `ready` yapar, kapasite oldukça başlatır.
- Varsayılan eşzamanlılık: toplam 4 oturum, sağlayıcı başına 3. Ayarlardan 1-20 arasında değişir, süren işler yeni sınıra hemen uyar (çalışan oturum kesilmez).
- Dosya kapsamı çakışan iki yazma görevini aynı anda çalıştırmaz.
- **Çalışma biçimi** proje başına seçilir (`projects.method`):
  - `free`: Hazır görev, kapasite varsa hemen başlar.
  - `kanban`: Süren görev sayısı `wip_limit`'i aşamaz. Alt görevlerini bekleyen yönetici sayılmaz, sayılsaydı sınır dolunca ekibi hiç başlayamazdı. Yeni sınır süren işe hemen uygulanır.
  - `scrum`: Orkestratör her göreve sprint numarası verir. Motor sprint n'nin görevlerini n-1'in bütün görevlerine bağlar, geçişi sohbete yazar. Keşif planında sprint yoktur.
- **Takvim** (`engine/schedule.ts`) başlamamış görevlerin tahmini başlangıç ve bitişidir. Bağımlılık, ajan başına tek iş ve eşzamanlılık sınırına uyar. Süre, karmaşıklık puanı × puan başına süredir. Puan başına süre son 10 işin biten görevlerinden çıkar, üçten az örnekte 4 dakika sayılır. Görev eklenince, iş sürdürülünce ve ayar değişince yenilenir. Başlayan görevin ilk planı korunur, böylece gecikme görünür.
- Alt görevlerini bekleyen yönetici açık oturum tutmaz. Sonuçlar gelince oturumu sürdürülür veya özetle yenisi açılır.

### 5.7 Sınırlar ve hata yönetimi

| Durum | Davranış |
|---|---|
| Geçici hata (ağ, 429, 5xx) | Artan beklemeyle 3 deneme |
| Kota veya bakiye doldu | O bağlantı durur, ajanları hazır başka bir bağlantıya geçer (7.4) ve kullanıcıya bildirilir. Bütçe dolunca geçiş yapılmaz. Uygun bağlantı yoksa diğer ajanlar sürer, ilerleyecek iş kalmayınca iş duraklar, kullanıcı başka model seçer veya bekler |
| Görev başarısız | Diğer ajanlar sürer. Görevi veren yönetici karar verir: yeniden dene, bir üst seviyenin modelini kullan, böl veya kullanıcıya taşı (aşağıda) |
| Düzeltme döngüsü | Görev başına en fazla 3, sonra kullanıcıya sorulur |
| Kalite döngüsü | İş başına en fazla 3 |
| Sessiz kalan oturum | 10 dakika olay gelmezse uyarı, kullanıcı durdurabilir. İzin beklenirken süre işlemez |
| Görev sayısı | İş başına en fazla 50 |
| Sunucu kapandı | Açılışta yarım oturumlar `interrupted` olur, iş `paused` durumunda açılır |

**Başarısız görev.** Kapsam: üst görevi olan bir görevin çalışma veya planlama oturumunun hata vermesi. Orkestratörün kendi görevi, inceleme, birleştirme ve kalite adımı hata verirse iş eskisi gibi duraklar, kota hatası da bu yola girmez.
- Yönetici salt okunur bir oturumda `Rescue` kararı verir: `retry` (notuyla yeni oturum), `stronger` (yalnızca işi yapan uzmanda, bir üst seviye eşlenmişse ve kullanıcı modeli kilitlememiş veya seçmemişse; `expert` seviyesine çıkılmaz), `split` (görev iptal edilir, yerine aynı üst görevin altında yenileri açılır, onu bekleyenler yenilerini bekler) veya `escalate`.
- Bir görev için en çok 2 kurtarma denenir. Sonra, `escalate` seçilince veya yönetici karar üretemeyince iş duraklar ve neden sohbette yazar. Kullanıcı ajanın modelini değiştirip sürdürebilir. Sürdürünce görev, sayacı sıfırlanmış olarak yeniden başlar.
- Yarıda kalan dosyalar görevin çalışma kopyasında durur, yeniden deneyen oturum bunları görür.

**Görev kopyasını hazırlama.** Kullanıcı kontrol ayarlarında açarsa hazırlık komutu (ör. `npm ci`), dosya değiştiren uzmanın çalışma kopyasında da ilk oturumdan önce bir kez çalışır. Komutun ürettiği dosyalar teslime girmez. Komut başarısız olursa görev durmaz, ajana bildirilir.

---

## 6. Dosya izolasyonu ve birleştirme

"Alt ekiplerden üst ekiplere doğru birleşme" git dallarıyla gerçekleşir:

```mermaid
flowchart BT
    G1["görev: backend"] --> D1["departman: yazılım"]
    G2["görev: frontend"] --> D1
    G3["görev: tasarım"] --> D2["departman: tasarım"]
    D1 --> R["iş dalı"]
    D2 --> R
    R -->|Kalite geçti ve kullanıcı onayladı| M["kullanıcının dalı"]
```

- Dal adları: `orca/<isId>/run`, `orca/<isId>/d-<departman>`, `orca/<isId>/t-<gorevId>`.
- Yazan her görev kendi worktree'sinde çalışır. Salt okunur görevler ilgili dalın worktree'sini salt okuma izniyle kullanır.
- Bağımlı görevin dalı, girdi teslimleri birleştirilmiş üst daldan açılır. Departmanlar arası bağımlılıkta kaynak departman önce iş dalına birleşir.
- Ajan commit atmaz. Görev bitince motor değişiklikleri denetler ve commit'ler.
- **Çakışma:** Motor birleştirmeyi durdurur, çakışan dosyaları ve iki görevin amacını ilgili yöneticiye verir. Yönetici çözer, departman testleri yeniden çalışır.

**Kullanıcının projesini koruma kuralları**

- Kullanıcının çalışma dizinine son onaya kadar dokunulmaz.
- Commit edilmemiş değişiklik varsa kullanıcı uyarılır, çünkü bunlar worktree'lere gelmez. Seçenekler: önce commit'le veya son commit'ten devam et. Otomatik stash yapılmaz.
- Klasör git deposu değilse veya commit'i yoksa kullanıcı seçer: projede `git init` ve ilk commit (`.gitignore` yoksa eklenir) ya da git'siz devam. Git'siz projede takip deposu veri klasöründedir (`takip/<projeId>`), projeye `.git` eklenmez. Projenin hali iş başlarken ve aktarmadan önce bu depoya kaydedilir. Bağımlılık klasörleri ve `.env` gibi gizli dosyalar kaydedilmez. Süren iş varken seçim değişmez.
- `node_modules` ve `.env` worktree'ye gelmez. Proje ayarında bir hazırlık komutu (ör. `npm ci`) tanımlanır. `.env` kopyalamak açık izin gerektirir.
- Uzak depoya asla otomatik push yapılmaz.

---

## 7. Sağlayıcılar, modeller ve oturum açma

### 7.1 Ortak adaptör arayüzü

```ts
interface AgentAdapter {
  run(request: SessionRequest): AsyncIterable<AgentEvent>;
}

interface SessionRequest {
  agentId: string;
  purpose: 'work' | 'plan' | 'review' | 'merge' | 'quality' | 'triage';
  access: 'read' | 'write';
  schema?: object;            // doluysa sonuç bu JSON şemasına uyar
  cwd: string;
  systemPrompt: string;
  prompt: string;
  model: string;
  resumeRef?: string;         // doluysa önceki oturum sürer
  context: AgentContext;
  target?: ApiTarget;         // yalnızca API bağlantılarında: adres, anahtar, başlıklar
  signal: AbortSignal;
  authorize(tool, input): Promise<{ allow: boolean; reason: string }>;
}
```

Motor sağlayıcıyı bilmez. Yeni sağlayıcı eklemek yeni bir adaptör yazmaktır. Her adaptör her komutu ve dosya değişikliğini `authorize` ile sorar. Kota bittiğinde `QuotaError` fırlatır.

### 7.2 Bağlantı yöntemleri

| Sağlayıcı | API anahtarı olmadan | API anahtarıyla | Entegrasyon |
|---|---|---|---|
| **Claude** | Claude Code'da açılmış kendi oturumun | Anthropic anahtarı | Claude Agent SDK |
| **OpenAI** | Codex'te ChatGPT hesabıyla açılmış oturum | OpenAI anahtarı | `codex app-server`. `codex exec` canlı onay veremediği için kullanılmaz |
| **GitHub Copilot** | GitHub hesabıyla oturum, Copilot aboneliği gerekir | Yok | Copilot SDK (`@microsoft/copilot-sdk`), ayrı süreç |
| **Gemini** | Desteklenmez (7.3) | Google AI Studio anahtarı | Gemini API, Orca'nın kendi döngüsü |
| **Diğerleri** | Ollama, LM Studio gibi yerel modeller. OpenRouter'da hesapla giriş | OpenRouter, DeepSeek, Mistral, EVREN vb. | OpenAI, Anthropic veya Gemini biçimli uç nokta, Orca'nın kendi döngüsü |

İlk üçünde dosya düzenleme ve komut çalıştırma döngüsü CLI/SDK tarafından sağlanır. Diğerlerinde bu döngüyü Orca yazar. Araç adları Claude ile aynıdır (`Read`, `Write`, `Edit`, `Glob`, `Grep`, `Bash`), böylece aynı izin kuralları geçerlidir.

**Oturum açma akışı**

1. Bağlantılar ekranı her aracın oturum durumunu gösterir.
2. Codex: "Oturum aç" düğmesi `codex app-server` üzerinden girişi başlatır (`account/login/start`), OpenAI'ın giriş sayfası tarayıcıda açılır. Terminal gerekmez.
3. Giriş bitince Codex haber verir (`account/login/completed`), Orca modelleri kendiliğinden yeniler. Yarım kalan giriş 10 dakika sonra kapanır.
4. GitHub Copilot: giriş Copilot'un kendi çalışma zamanıyla yapılır (`account.authenticate`), oturumu o saklar. Oturum şifresiz dosyaya yazılacaksa giriş kabul edilmez. Orca'dan açılan hesap, bilgisayarda bulunan GitHub girişinden (`gh`) önce gelir.
5. OpenRouter: OAuth PKCE. Tarayıcı, `127.0.0.1` üzerinde rastgele porttaki geçici bir adrese döner. `state` değeri uymayan kod kabul edilmez. Alınan anahtar kasaya yazılır ve bağlantı kendiliğinden eklenir.
6. Claude: 7.3'teki kısıt yüzünden Orca içinde giriş düğmesi yoktur. Kullanıcı Claude Code'un kendisinde oturum açar veya Anthropic API anahtarı ekler.

**Copilot izinleri:** Her araç çağrısı `preToolUse` kancasıyla onaya düşürülür ve araç adı Orca'nın izin kurallarındaki karşılığına çevrilip `authorize`'a sorulur. Kancadan geçmeyen istek reddedilir. Arama sonucundan gizli dosyaların satırları çıkarılır. Projedeki kancalar ve ortamdaki GitHub anahtarları kullanılmaz.

Orca parola istemez. Oturum jetonlarını okumaz ve kopyalamaz, yalnızca OpenRouter'ın verdiği API anahtarını kasada saklar. Web sohbet arayüzleri (claude.ai, chatgpt.com) tarayıcı otomasyonuyla sürülmez.

**Beklenmedik ücret koruması:** Ortamda `ANTHROPIC_API_KEY` gibi bir değişken varsa CLI abonelik yerine anahtarı kullanabilir. Abonelik bağlantısı seçildiğinde alt süreç bu değişkenler çıkarılarak başlatılır. Her ajanda hangi bağlantının kullanıldığı görünür.

### 7.3 Kullanım koşulları

Aralık 2026'da resmî belgelerden kontrol edildi. Hukuki görüş değildir ve değişebilir.

| Sağlayıcı | Kendi bilgisayarında kişisel kullanım | Orca'yı başkalarına dağıtmak |
|---|---|---|
| **Claude** | Kendi planınla Agent SDK ve `claude -p` kullanımı belgelenmiş, plan limitlerinden düşer | Önceden onay olmadan ürün içinde claude.ai girişi sunmak yasak, API anahtarı gerekir |
| **Codex** | `codex exec` kayıtlı oturumu kullanır. Otomasyon için API anahtarı öneriliyor | İncelenen sayfalarda açık izin bulunamadı. "Sign in with ChatGPT" programı araştırılmalı |
| **GitHub Copilot** | Copilot SDK, uygulamaların kullanıcının GitHub hesabıyla çalışması için sunuluyor, plan kotasından düşer | Aynı yol kullanılabilir |
| **OpenRouter** | Hesapla giriş (PKCE) üçüncü taraf uygulamalar için sunuluyor, kullanıcının bakiyesinden düşer | Aynı yol kullanılabilir, kayıt gerekmez |
| **Gemini** | **Riskli.** Üçüncü taraf yazılımla Gemini CLI OAuth kullanımı koşul ihlali sayılıyor ve hesap kapatma nedeni olabilir. CLI'yi headless saran yerel araçların durumu net değil | Aynı kısıt geçerli, API anahtarı gerekir |

**Tasarıma etkisi**

- Orca kişisel ve yerel araç olarak tasarlanır.
- Gemini yalnızca API anahtarıyla çalışır. Google oturumu Faz 6'da bilerek eklenmedi: hesabın kapatılma riski, sağlayacağı kolaylıktan büyük.
- Google, 18 Haziran 2026'da ücretsiz ve Google One kullanıcıları için Gemini CLI'nin yerine Antigravity CLI'yi getirdi.
- Dağıtım kararı verilirse abonelik bağlantıları bir yapılandırma bayrağıyla kapatılabilmelidir.

Kaynaklar: [Claude Code yasal koşulları](https://code.claude.com/docs/en/legal-and-compliance) · [Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) · [Agent SDK ve Claude planı](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) · [Codex kimlik doğrulama](https://learn.chatgpt.com/docs/auth) · [Codex etkileşimsiz mod](https://learn.chatgpt.com/docs/non-interactive-mode) · [Gemini CLI koşulları](https://geminicli.com/docs/resources/tos-privacy/) · [Gemini CLI duyurusu](https://github.com/google-gemini/gemini-cli/discussions/22970)

### 7.4 Model seçimi

Orkestratör doğrudan model adı değil **seviye** seçer. Seviye, kullanıcının etkin bağlantılarına göre modele çevrilir. Böylece yeni model çıktığında yalnızca eşleme tablosu değişir.

| Seviye | Kullanım | Claude varsayılanı |
|---|---|---|
| `expert` | Çok zor mimari ve uzun soluklu işler | `claude-fable-5-2` |
| `strong` | Orkestrasyon, yöneticilik, karmaşık kod | `claude-opus-5-6` |
| `balanced` | Olağan geliştirme, test, inceleme | `claude-sonnet-5-6` |
| `fast` | Basit düzenleme, özet, sınıflandırma | `claude-haiku-5-5` |

Diğer sağlayıcıların eşlemesi koda sabitlenmez. Kullanıcı bağlantının altında her seviyeye model seçer, listeleme desteklenmiyorsa model kimliğini elle yazar. Boş bırakılan seviyede ajanın kendi modeli kullanılır.

**Seviye kuralı:** karmaşıklık 1 → `fast`, 2–3 → `balanced`, 4–5 → `strong`. Orkestratör gerekçe yazarak bir seviye oynatabilir. Ödeme, kimlik doğrulama ve veri silme gibi riskli işler en az `strong` olur. `expert` yalnızca kullanıcı izin verdiyse kullanılır.

**Ajan başına seçim:** Kullanıcı her ajana ayrı bağlantı ve model atar, listeler sağlayıcıdan canlı alınır (Claude: `supportedModels()`, Codex: `app-server` `model/list`, API'ler: `/models`). Yönetici, seçimini altındaki ekibe uygulayabilir.

**Öncelik:** kullanıcının görev seçimi → kullanıcının ajan kilidi → orkestratörün seçimi → rol varsayılanı.

Kod inceleyici mümkünse kodu yazandan farklı bir sağlayıcı veya modelle çalışır.

**Yeni ajanın bağlantısı** (`connections/pool.ts`): Orkestratöre hazır bağlantılar ve seviyelerinin modelleri verilir. Model listesi alınamayan bağlantı hazır sayılmaz. Eşleme yapılmamışsa seviye model adından tahmin edilir, 60'tan çok modeli olan katalogda tahmin yapılmaz. Orkestratörün seçimi doğrulanır. Boş bıraktığında Orca seviyeye en yakın modeli, eşitlikte en az kullanılan bağlantıyı seçer. Araştırma rolüne web'de arayabilen araç aranır. Ücretli bağlantı, ekip onu zaten kullanmıyorsa kendiliğinden seçilmez. Seçim plan onayında görünür.

**Kota dolunca otomatik geçiş** varsayılan olarak açıktır, Ayarlar'dan kapatılır. Ajan en çok bir seviye farkla başka hazır bağlantıya geçer ve sohbette bildirilir. Kullanıcının kilitlediği model değişmez. Ücretli bağlantı yalnızca projede zaten kullanılıyorsa veya proje bütçesi varsa seçilir. Geçiş, proje kodunun gideceği sağlayıcıyı değiştirir, bu yüzden ayarın yanında yazar.

**Ajan dosyası** (`org/agent-files.ts`): Her ajanın birimi, görev tanımı, yapacağı ve yaptığı iş, veri klasöründeki `ajanlar/<proje>/<ajan>.md` dosyasında tutulur. Veritabanından üretilir, elle düzenlenmez. Yarım görevi devralan model bu kaydı isteminde alır.

---

## 8. Kalite departmanı

Her kod değişikliği kaliteden geçer ve bu adım orkestratör tarafından atlanamaz. İki katmanı vardır:

1. **Kesin kontroller (kod çalıştırır):** derleme, tip kontrolü, lint, testler. Komutlar projeden algılanır, kullanıcı onaylar. Sonuç çıkış kodudur, modelin yorumu değildir.
2. **Değerlendirme (ajanlar yapar):** kabul ölçütleri, kod incelemesi, eksik test, güvenlik, tasarıma uygunluk.

Bulgular `{ önem, dosya, satır, açıklama, sorumluGörev }` biçimindedir ve sorumlu departmana düzeltme görevi olarak döner. Kesin kontrol başarısızken iş "geçti" sayılamaz. Başarısız olan kontrol, işin başladığı commit'te de çalıştırılır, böylece önceden var olan hatalar ajanlara yüklenmez. Projede test yoksa son raporda açıkça belirtilir.

---

## 9. Olay sistemi

Arayüzdeki her hareketin kaynağı bu olaylardır. Olaylar önce kaydedilir, sonra yayınlanır.

```ts
interface OrcaEvent {
  seq: number;            // Artan sıra, yeniden bağlanmada kullanılır
  id: string;
  projectId: string;
  runId: string | null;   // İş dışındaki bağlam değişikliklerinde boş
  ts: string;
  type: EventType;
  agentId?: string;
  taskId?: string;
  payload: unknown;       // type'a göre Zod ile doğrulanır
}
```

| Grup | Olaylar |
|---|---|
| İş | `run.created`, `run.status_changed`, `run.completed` |
| Organizasyon | `org.proposed`, `agent.created`, `agent.updated`, `agent.removed` |
| Görev | `task.created`, `task.status_changed`, `task.updated` (bağımlılığı değişti), `plan.scheduled` (tahmini başlangıç ve bitişler) |
| **Aktarım** | `handoff.sent` |
| Dosya ve model | `file.activity`, `agent.updated` |
| Oturum | `session.started`, `session.activity`, `session.message`, `session.usage`, `session.silent`, `session.ended` |
| Onay | `approval.requested`, `approval.resolved` |
| Git | `git.committed`, `git.merged`, `git.conflict` |
| Kalite | `quality.reported` (her turun kontrolleri ve bulguları) |
| Bağlam | `context.updated` (kullanım, ayar, sıkıştırma, temizleme) |

```ts
interface HandoffPayload {
  fromAgentId: string;
  toAgentId: string;
  kind: 'assign' | 'deliver' | 'revise' | 'question' | 'answer' | 'escalate';
  title: string;        // "Ödeme sayfasının tasarımı"
  summary: string;      // Hüzmenin üstüne gelince görünen açıklama
  artifacts: ArtifactRef[];
}
```

**Yeniden bağlanma:** Arayüz son `seq` değerini gönderir, sunucu eksik olayları tamamlar. Metin akışının ara parçaları kaydedilmez, yalnızca canlı yayınlanır. Aynı kayıt sonradan **tekrar oynatma** özelliğini de sağlar.

### 9.1 "Ajan şu an ne yapıyor?" yazısı

1. **Ajanın bildirdiği amaç:** Ajan işin anlamlı adımlarında `report_status` aracını çağırır: *"OdemeAltyapi sınıfı oluşturuluyor"*. Araç yerel bir MCP sunucusuyla verilir.
2. **Araç çağrısından türetilen metin:** Bildirim yoksa veya 30 saniyeden eskiyse şablon kullanılır, ek model çağrısı yapılmaz.

| Araç olayı | Görünen metin |
|---|---|
| Yeni dosya `OdemeAltyapi.java` | `OdemeAltyapi.java oluşturuluyor` |
| Düzenleme | `OdemeServisi.java düzenleniyor` |
| Komut `mvn test` | `Testler çalıştırılıyor` |
| Arama veya okuma | `Proje inceleniyor` |
| Alt görev bekleme | `2 alt görev bekleniyor` |

Metin 60 karakterde kısaltılır, tamamı üzerine gelince görünür.

---

## 10. Arayüz

### 10.1 Ana ekran

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ Orca │ web-sitem ▾ │ Yeni sayfa        ● Çalışıyor  2/7 görev   ⏸  ■      │
├──────────────┬──────────────────────────────────────────┬──────────────────┤
│ Orkestratör  │              ┌──────────────┐            │ Backend          │
│ sohbeti      │              │ Orkestratör  │            │ Geliştirici      │
│              │              └──┬────────┬──┘            │                  │
│ Sen:         │         ●━━━━━━━┛        ┗━━━━━━━┓       │ Görev            │
│ Yeni sayfa   │   ┌─────┴──────┐        ┌───────┴────┐  │ Etkinlik         │
│ ekle         │   │ Tasarım    │        │ Yazılım    │  │ Değişiklikler    │
│              │   └────────────┘        └──┬──────┬──┘  │ Ayarlar          │
│ Orkestratör: │                      ┌─────┴──┐ ┌─┴────┐│                  │
│ Plan hazır   │                      │Backend │ │Front.││ Model: Sonnet ▾  │
│              │                      └────────┘ └──────┘│                  │
│ [Mesaj yaz]  │                       OdemeAltyapi…     │                  │
├──────────────┴──────────────────────────────────────────┴──────────────────┤
│ Onay bekleyen: 1 │ Son olay: Tasarım teslim edildi           Tümünü göster │
└────────────────────────────────────────────────────────────────────────────┘
```

### 10.2 Ajan kartı

- Rol simgesi, ad, departman rengi
- Model ve bağlantı türü (abonelik veya API)
- Durum: boşta, çalışıyor, bekliyor, onay istiyor, tamamladı, hata. Kendi görevi olmayan inceleyici, denetimini teslim edince "tamamladı" görünür ve kartında sonucu yazar
- Kartın altında canlı iş metni ve çalışılan süre. İş duraklatılınca, Orca kapalıyken ve ajan alt görev, inceleme veya onay beklerken süre durur

Durum yalnızca renkle değil, simge ve metinle de belirtilir.

### 10.3 Işık hüzmesi

| Aktarım | Yön | Görünüm |
|---|---|---|
| Görev atama | Yukarıdan aşağı | Mavi |
| Teslim | Aşağıdan yukarı | Yeşil |
| Düzeltme isteği | Yukarıdan aşağı | Turuncu |
| Soru / üste taşıma | Aşağıdan yukarı | Mor |

- Her hüzme tek bir `handoff.sent` olayına karşılık gelir.
- Kenar yolu üzerinde yaklaşık 1,6 saniyede kayan, kuyruklu parlak bir noktadır. Aktarım anlık olduğundan süre görünürlük içindir.
- **Üzerine gelince** hüzme durur ve kart açılır: kimden kime, görev adı, özet, teslimler. Tıklanınca sabitlenir ve görev açılır.
- Hareketli hedefi yakalamak zor olduğundan tıklama alanı görünenden geniştir. Hüzme geçtikten sonra çizgide **son aktarım işareti** kalır, aynı bilgi oradan da açılır.
- Aynı çizgideki hüzmeler sıraya girer, üçten fazlası sayılı tek hüzmede birleşir.
- Birbirine doğrudan bağlı olmayan ajanlar arasındaki aktarım (ör. Kalite → Yazılım) ortak üstten geçen yolu izler.
- Alıcı çalışırken çizgi hafif aydınlık kalır, böylece "yolda" ile "üzerinde çalışılıyor" ayrılır.

**Teknik:** Özel React Flow kenarı, SVG yolu ve `offset-path` animasyonu. Yalnızca `offset-distance` ve `opacity` değişir, hareket React state'iyle sürülmez. Hedef: 50 ajan ve 20 eşzamanlı hüzmede akıcı çalışma. `prefers-reduced-motion` açıksa hareket yerine kısa çizgi vurgusu gösterilir.

### 10.4 Ekranlar

| Ekran | İçerik |
|---|---|
| **Projeler** | Klasör seçici, son projeler. Her açık proje üstte bir sekmedir |
| **Çalışma alanı** | Solda dosya ağacı, ortada Ekip veya Kod görünümü, altta sohbet, sağda modeller ve ajan ayrıntısı |
| **Kod** | Salt okunur, renklendirilmiş kod ve dosyanın yapı listesi |
| **Bağlantılar** | CLI oturumlarının durumu, API ekleme, modelleri kontrol etme |
| **Organizasyon düzenleme** | Ekleme, sürükleme, yönetici katmanı, şablonlar |
| **İş akışı** | Süren işin görevleri: ajan, rol, durum, planlanan ve gerçekleşen zaman. Pano (yalnızca işin yapıldığı görevler), liste ve zaman çizelgesi görünümü, ajan ve sprint süzgeci, çalışma biçimi seçimi. Görev seçilince ayrıntısı ve bağlı görevleri sağ panelde açılır. Kart sürüklenmez, durumu motor değiştirir |
| **Değişiklikler** | Dosya farkları, görev ve ajan bazında, son onay |
| **Geçmiş** | Projenin bütün işleri (sonuç, süre, token, tahmini ücret). Seçilen iş aynı şemada tekrar oynatılır: başlat, duraklat, hız, zaman çizgisi. Canlı durumdan ayrıdır, süren işi etkilemez |
| **Ayarlar** | Eşzamanlı oturum sınırları ve kota dolunca otomatik geçiş. Model eşleme Bağlantılar'da, izinler ajan panelinde, bütçe proje seçeneklerindedir |

**Dil:** Varsayılan Türkçedir, sağ üstteki **TR** ve **EN** düğmeleriyle değişir. Arayüz metinleri `apps/web/src/tr.ts` ve `en.ts` dosyalarında, sunucunun ve ortak paketin metinleri kullanıldıkları yerde `tx(tr, en)` ile yazılır. Dil değişince hazır rol, ajan ve departman adları çevrilir, kullanıcının verdiği adlara dokunulmaz. İngilizcede her oturumun istemine kullanıcıya görünen metinleri İngilizce yazma kuralı eklenir. İstemlerin kendisi Türkçedir. Geçmiş kayıtlar yazıldıkları dilde kalır.

**Projeyi çalıştırma:** Dosya ağacının altındaki "Çalıştır" düğmesi (başlatma yolu biliniyorsa mavi, yoksa koyu) projeyi kendi klasöründe başlatır (`apps/server/src/launch/`). Komut bilinen adlardan bulunur, ilk seferde kullanıcı onaylar ve projeye kaydedilir. Yalnızca `index.html` varsa komut gerekmez, sayfayı Orca yayınlar. Adres, komutun çıktısından okunur ve "Siteyi aç" bağlantısı olur. Sayfa kendiliğinden açılmaz, çünkü bazı projeler onu zaten kendisi açar. Süren işin aktarılmamış kopyası çalıştırılmaz. Proje durdurulunca, sekmesi veya Orca kapanınca süreç alt süreçleriyle biter. Komutu bir bekçi süreç (`guard.ts`) başlatır. Orca çökerse veya zorla kapatılırsa bekçi aradaki hattın kapandığını görüp projeyi bitirir.

**Dosya renkleri** (öncelik sırasıyla, kapalı klasörde yazıyla belirtilir): camgöbeği = ajan şu an üzerinde çalışıyor, turuncu = son işte yapay zekâ değiştirdi, yeşil = Orca açıldığından beri diskte değişti. Renge ek olarak yazı da gösterilir. İlk ikisinin kaynağı `file.activity` olayı, yeşilin kaynağı klasör izleyicisidir. `node_modules` gibi klasörler izlenmez.

**Proje ekleme:** Tarayıcı, sürüklenen klasörün gerçek yolunu vermez. Bu yüzden klasör, sunucunun sağladığı bir klasör seçiciyle veya yol yapıştırarak eklenir. Dosyalar kopyalanmaz. Gerçek sürükle-bırak, istenirse masaüstü paketiyle gelir (Faz 8).

### 10.5 Görsel dil

Yerleşim tek bir yapraktır: üst çubuk ve dosya ağacı aynı tonda geri çekilen bir çerçevedir, iş onun içindeki 12 px köşeli yaprakta yapılır. Yaprağın başlığında işin adı, durumu ve her görevi durum rengiyle gösteren görev şeridi bulunur. Gölge yalnızca yüzen kartlardadır. 1024 pikselden dar pencerede dosyalar ve sağ panel çekmeceye dönüşür.

Kimlik sadedir: nötr zemin, tek vurgu rengi olarak camgöbeği (ana düğme, seçili sekme, seçim). İşaret, yuvarlatılmış bir gövdenin boşluğunda beliren kod ayracıdır: solda orkestratör, sağda ona oturan üç ajan, camgöbeği olan etkin iş (`apps/web/src/Logo.tsx`, dosyalar ve kullanım kuralları `docs/logo/`). Koyu tema varsayılan, açık tema mevcut. Sakin ve düşük kontrastlı zemin, dikkat yalnızca etkin ajan ve hüzmelerde. Arayüz dili Türkçe, metinler çeviriye uygun tek dosyada. Uzak zoom'da kartlar sadeleşir, departmanlar daraltılabilir. Boş, yükleniyor, hata ve bağlantı koptu durumları tasarlanır.

---

## 11. Veri modeli

| Tablo | Başlıca alanlar |
|---|---|
| `projects` | id, name, path, checks (hazırlık ve kontrol komutları), launch (onaylanmış başlatma komutu), auto_team, budget_usd (iş başına), method (`free`, `kanban`, `scrum`), wip_limit, sample, opened_at |
| `connections` | id, provider, label, base_url, has_key, options (API biçimi, anahtar başlığı, ek başlık adları, seviye eşlemesi, fiyatlar) |
| `roles` | id, name, kind, instructions, permission, tier, icon (yalnızca kullanıcının rolleri, hazır roller koddadır) |
| `departments` | id, project_id, parent_id, name, color |
| `agents` | id, project_id, department_id, role_id, manager_id, name, model, connection_id, instructions, permission, locked_fields, level, context, position, archived_at |
| `templates` | id, name, data (departmanlar, ajanlar, özel roller), created_at |
| `runs` | id, project_id, request, status, mode (`fake`, `agent`), base_commit, base_branch, worktree, quality (kalite adımı, tur, sonuçlar), created_at |
| `tasks` | id, run_id, parent_id, agent_id, packet, status, worktree, revisions, prompt (sıradaki istem), interrupted, output, accepted |
| `task_dependencies` | task_id, depends_on_id |
| `sessions` | id, task_id, agent_id, model, provider_ref (`bağlantı|oturum`), status, token sayıları |
| `artifacts` | id, task_id, kind, title, content veya path, commit_sha |
| `approvals` | id, run_id, session_id, kind, request, status, decision, scope |
| `events` | seq, id, run_id, agent_id, task_id, type, payload, ts |
| `messages` | id, run_id, author, content, ts |
| `settings` | key, value (bütün projelerde geçerli sınırlar) |

`secret_ref` yalnızca kimlik bilgisi deposundaki kaydın adıdır, anahtar veritabanına yazılmaz. Geçmiş bozulmasın diye ajanlar silinmez, arşivlenir.

---

## 12. API

| Yöntem ve yol | İşlev |
|---|---|
| `GET/POST /api/projects` | Projeleri listele, klasör ekle |
| `POST /api/projects/:id/close` | Sekmeyi kapat (veri silinmez) |
| `GET /api/projects/:id/files?path=`, `/file?path=` | Klasör listesi, dosya içeriği (proje dışına çıkamaz) |
| `PUT /api/agents/:id/model` | Ajanın bağlantısı ve modeli |
| `GET /api/connections/:id/models` | Bağlantının erişebildiği modeller |
| `GET/POST/DELETE /api/connections/:id/login` | Codex, Copilot veya OpenRouter (`openrouter` kimliğiyle) girişinin durumu, başlatılması ve iptali |
| `GET/POST /api/projects/:id/git` | Git durumu, takibin yeri (`place`: `project` veya `orca`) |
| `GET/PUT /api/projects/:id/checks` | Kayıtlı ve algılanan kalite kontrolleri |
| `GET/POST/DELETE /api/projects/:id/launch` | Projenin çalışma durumu, başlatılması ve durdurulması |
| `GET /api/runs/:id/diff` | Onay bekleyen değişiklikler |
| `GET /api/fs/directories` | Klasör seçici (yalnızca klasör adları) |
| `GET /api/projects/:id/org` | Organizasyon |
| `POST/PATCH/DELETE /api/departments`, `/agents`, `/roles` | Organizasyon düzenleme (`PATCH /agents/:id` kilit de açar) |
| `PATCH /api/projects/:id` | Gereken ajanları sormadan ekleme seçeneği, iş başına bütçe, çalışma biçimi, Kanban sınırı |
| `GET/POST /api/templates`, `DELETE …/:id`, `POST /api/projects/:id/template` | Şablonlar, projeye uygulama |
| `POST /api/projects/:id/runs` | Yeni iş |
| `POST /api/runs/:id/plan/approve` | Planı düzenlemeleriyle onayla |
| `POST /api/runs/:id/pause`, `/resume`, `/cancel` | İş kontrolü |
| `POST /api/runs/:id/messages` | Orkestratöre mesaj |
| `GET /api/projects/:id/runs` | Geçmiş işlerin özeti |
| `GET /api/runs/:id/history` | Tekrar oynatma: işin olayları, o işteki ajanlar (arşivdekiler dahil) ve departmanlar |
| `GET/PUT /api/settings` | Eşzamanlılık sınırları |
| `POST /api/approvals/:id` | İzin isteğini yanıtla |
| `GET /api/runs/:id/diff` | Değişiklikler |
| `POST /api/runs/:id/apply` | Projeye aktar |
| `GET/POST /api/connections`, `PATCH/DELETE …/:id`, `POST …/:id/test` | Bağlantılar, seviye eşlemesi ve fiyatlar |
| `PATCH /api/agents/:id/context` | Bağlam ögelerini ve sıkıştırma ayarlarını değiştir |
| `POST /api/agents/:id/context/compact`, `/clear` | Sıkıştır, temizle |
| `POST /api/projects/:id/context/clear-finished` | İşi biten ajanları temizle |
| `WS /api/events?projectId=&afterSeq=` | Canlı olaylar |

**Çalışırken mesaj gönderme:** Mesaj orkestratöre gider. Orkestratör etkilenen görevleri belirler, yeni görev ekler veya bekleyenleri günceller. Çalışan görev ancak açıkça gerekiyorsa durdurulur.

---

## 13. Güvenlik ve izinler

Ajanlar bilgisayarda komut çalıştırdığı için bu bölüm isteğe bağlı değildir.

| Profil | Okuma | Yazma | Komut |
|---|---|---|---|
| `readonly` | Worktree | Yok | Yok |
| `reviewer` | Worktree | Yok | Onaylı kontrol komutları |
| `developer` | Worktree | Worktree | Güvenli liste serbest, diğerleri onaylı |

- **Her zaman onay:** paket kurma, ağa erişen komutlar, worktree dışına erişim, veritabanı migration'ı.
- **Her zaman ret:** `git push`, worktree dışında silme, kimlik dosyalarını okuma, sistem ayarı değiştirme.
- Onay kartında komut, ajan ve gerekçe görünür. Seçenekler: bir kez, bu iş boyunca, reddet.
- Canlı onay veremeyen sağlayıcıda izin dışı işlem reddedilir ve görev `blocked` döner.
- Web araçları yalnızca Araştırmacı ve Sistem Mimarı'nda, görev sırasında açılır. Arama serbesttir. Sayfa açmak her site için sorulur, yerel ağ adresleri reddedilir. Codex'te arama hazır dizinden yapılır. API ile çalışan modellerde web yoktur, ajana kaynak uydurmaması söylenir.
- CLI'ların "bütün izinleri atla" modları kullanılmaz.
- **Worktree güvenlik sınırı değildir.** Yalnızca dosya çakışmasını önler. Asıl sınır CLI'nin kendi sandbox'ı ve izin kurallarıdır. Windows'ta her sağlayıcının sandbox davranışı kendi fazında test edilmelidir. Docker ile sıkı izolasyon Faz 8'dedir.
- Proje dosyalarındaki metinler veridir. Bir README'deki "şu komutu çalıştır" ifadesi izin kurallarını değiştiremez.
- Sunucu yalnızca `127.0.0.1` dinler. Başlangıçta üretilen oturum jetonu, `Origin` ve `Host` denetimi uygulanır, çünkü açık bir web sitesi yerel sunucuya istek atabilir.
- "Çalıştır" düğmesi projeyi kullanıcının yetkisiyle, sandbox olmadan başlatır. Bu yüzden komutu yalnızca kullanıcı onaylar, ajan değiştiremez. Orca'nın yayınladığı sayfa yalnızca `127.0.0.1` dinler, `Host` denetler ve nokta ile başlayan dosyaları vermez.
- Loglarda ve olaylarda anahtar biçimindeki değerler maskelenir.
- Bağlantı ekranı, proje kodunun hangi sağlayıcıya gönderildiğini belirtir.

---

## 14. Maliyet ve kullanım

Çok ajanlı çalışma tek ajandan belirgin biçimde fazla token harcar. Önlemler:

- Plan onayında görev sayısı ve seviyeler gösterilir. İlk sürümde kesin ücret tahmini verilmez, geçmiş veri biriktikçe aralık gösterilir.
- API bağlantılarında iş başına bütçe sınırı bulunur. %80'de uyarı verilir, %100'de yeni oturum başlatılmaz.
- Abonelikte dolar yerine token gösterilir, kotanın yenileneceği saat ancak sağlayıcı bildiriyorsa yazılır.
- Fiyatları kullanıcı bağlantının altında girer (1 milyon token başına dolar), koda eskiyecek fiyat yazılmaz. Hesaplanan değer "tahmini" olarak işaretlenir. Bütçe varken fiyatı bilinmeyen ücretli model çalıştırılmaz.
- Ajanlara tam geçmiş değil görev paketi gönderilir.

### 14.1 Bağlam yönetimi

Bir ajanın bağlamındaki her öge her istekte yeniden gönderilir. Bu yüzden her ajanın panelinde bir **Bağlam** sekmesi bulunur.

| Özellik | Davranış |
|---|---|
| **Döküm** | `/context` çıktısının karşılığı: sistem talimatı, araçlar, MCP sunucuları, skill'ler, bellek dosyaları, konuşma. Her ögenin token değeri yazar |
| **Kullanım etiketi** | Her ögenin yanında "kullanılıyor" veya "kullanılmıyor" yazar. Kaynağı ajanın gerçek araç ve skill çağrılarıdır |
| **Kapatma** | Öge tıklanarak kapatılır veya açılır. "Kullanılmayanları kapat" hepsini birden kapatır ve kazancı gösterir. Sistem talimatı ve temel araçlar kapatılamaz |
| **Otomatik sıkıştırma** | Ajan başına açılıp kapatılır, hangi bağlam boyutunda çalışacağı seçilir. Elle sıkıştırma düğmesi de vardır |
| **Temizleme önerisi** | Ajanın açık görevi kalmayınca "işi bitti, bağlamı temizleyebilirsin" uyarısı ve düğmesi çıkar. Biten bütün ajanlar tek düğmeyle temizlenebilir |
| **Otomatik temizleme** | İsteğe bağlı, varsayılan kapalı: görev bitince konuşma kendiliğinden temizlenir |

- Açık görevi olan ajan temizlenemez, çünkü çalışma hafızası kaybolur. Teslimler ve olay kaydı temizlemeden etkilenmez.
- Sıkıştırma da konuşmayı okuyan bir model çağrısıdır ve token harcar. İş bittiyse temizleme önerilir.
- Değişiklikler çalışan oturumu bozmaz, ajanın sonraki turunda veya oturumunda geçerli olur.

**Claude karşılıkları** (Aralık 2026 belgeleri, Faz 2 başında yeniden doğrulanır): döküm `getContextUsage()`, skill kapatma `skillOverrides`, sıkıştırma `autoCompactEnabled` ve `autoCompactWindow` (en az 100.000 token), elle sıkıştırma `/compact`, temizleme `/clear` veya yeni oturum. Desteklemeyen sağlayıcıda ilgili denetim gizlenir.

---

## 15. Windows notları

Geliştirme makinesi Windows 11'dir ve proje yolu hem boşluk hem Türkçe karakter içerir (`C:\Users\Ömer Can Bozkurt\...`).

- Alt süreçler `shell: true` ile değil, argüman dizisiyle başlatılır.
- npm ile kurulan `claude`, `codex` ve `gemini` komutları `.cmd` sarmalayıcısıdır ve Node bunları kabuksuz başlatamaz. Adaptör gerçek çalıştırılabilir dosyayı veya JS giriş noktasını bulur.
- Uzun prompt'lar komut satırıyla değil stdin ile verilir (Windows uzunluk sınırı).
- Akış UTF-8 olarak ve satır tamponuyla okunur, çok baytlı karakter parça sınırında bölünebilir.
- Worktree yolları kısa tutulur, gerekiyorsa depo düzeyinde `core.longpaths` kullanılır.
- İptalde yalnızca Orca'nın başlattığı süreç ağacı PID ile kapatılır.
- Testlerde boşluklu ve Türkçe karakterli yol zorunlu senaryodur.

---

## 16. Yapım planı

Her faz çalışan bir sonuç verir. Kabul ölçütleri sağlanmadan sonrakine geçilmez.

### Faz 0: İskelet
Workspace'ler, TypeScript, lint, test, sunucu, arayüz, veritabanı, paylaşılan şemalar.
**Kabul:** Tek komutla açılır (`npm run dev`), arayüz sunucuya bağlanır, testler geçer.

### Faz 1: Canlı şema ve sahte sağlayıcı
Organizasyon şeması, ajan kartları, hüzmeler, üzerine gelme kartı, olay sistemi, bağlam paneli (14.1). `fake` sağlayıcı "yeni sayfa" senaryosunu oynatır.
**Kabul:** Model kullanmadan bölüm 5.1 baştan sona izlenir. Sayfa yenilenince durum korunur. Her hüzme bir olaya karşılık gelir. Bağlam ögesi kapatılınca token toplamı düşer, işi biten ajan temizlenebilir.

> Görsel deneyim en ayırt edici parça olduğu için başta ve ücretsiz doğrulanır.

**Faz 1 notları**

- Senaryo, adım listesi olarak `providers/fake/` altında durur ve kaldığı adım kaydedilir. `ProviderAdapter` arayüzü ilk gerçek sağlayıcıyla Faz 2'de yazılır.
- Yanıtlar modelden gelmez: istek ne olursa olsun "yeni sayfa" örneği oynar. Bağlam değerleri de örnektir.
- Kullanıcı isteğiyle öne alınanlar (28 Aralık 2026): proje açma ve sekmeler, dosya ağacı, kod ekranı, bağlantılar, ajan başına model seçimi. Seçilen modelleri çalıştıran adaptörler Faz 2 ve 6'dadır.
- Simülasyon yalnızca örnek projeye (`%LOCALAPPDATA%\Orca\ornek-proje`) dosya yazar.
- TypeScript 6.0 kullanılır, `typescript-eslint` henüz 7'yi desteklemiyor.
- Tarayıcı testleri Windows ile gelen Edge'de çalışır.

### Faz 2: Tek gerçek ajan
Claude adaptörü, gerçek bağlam verisi ve ayarları (14.1), proje ekleme, worktree, izin onayı, değişiklik ekranı, projeye aktarma.
**Kabul:** Tek ajan gerçek projede küçük bir değişiklik yapar. Onaydan önce kullanıcının çalışma dizini değişmez. İptal, süreci gerçekten durdurur.

**Faz 2 notları**

- Kullanıcı işi yapacak uzmanı sohbetten seçer. Orkestratörün dağıtması Faz 3'tedir. Örnek proje simülasyonla çalışmayı sürdürür.
- Her işin tek dalı ve worktree'si vardır (`orca/<isId>/run`, `isId` ilk 8 karakter). Son onayda `--no-ff` ile birleşir, çakışma önce `git merge-tree` ile denenir. İptalde yarım iş dalda kalır.
- Orca'nın commit ve birleştirmelerinde projenin git kancaları çalışmaz.
- İzin kararı her araç çağrısından önce `PreToolUse` kancasında verilir (`security/policy.ts`). Yalnızca okuyan komutlar serbesttir, tanınmayan komut sorulur, bilinmeyen araç reddedilir. Metin denetimi sandbox değildir: onaylanan komut kullanıcının yetkisiyle çalışır. Satır sonu sayılabilen gizli karakter taşıyan komut her zaman sorulur.
- Anthropic API anahtarı Claude Code'a ortam değişkeniyle verilir, çalıştırdığı komutlardan gizlenir (`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`).
- Orca'nın ve ajanların git komutları, projenin kendi `.git/config` dosyasındaki programları (filtre, fark, birleştirme, imza, `fsmonitor`) ve kancaları çalıştırmaz (`safeGitEnv`). Kullanıcının genel git ayarları ve Git LFS geçerlidir.
- Komut denetimi tırnaksız ve ters bölüsüz okunuşa da bakar, geçen yolları bağlantıları çözerek denetler. Klasörün tamamında `grep -r` sorulur, arama için `rg` serbesttir. Claude'un `Grep` aracı gizli dosyaları atlar.
- "Bu iş boyunca" izni yalnızca birebir aynı komutu kapsar ve sunucu kapanınca unutulur.
- Projenin `.claude/settings.json` dosyasında izin kuralı dışında bir ayar (ör. kanca) varsa proje ayarları ve skill'leri yüklenmez. Ajan `.claude` ve `.git` içine yazamaz. MCP sunucuları bu fazda kapalıdır.
- İptal ve duraklatma, CLI'yi alt süreçleriyle birlikte kapatır. Sunucu yeniden başlarsa iş duraklatılmış açılır ve aynı oturumdan sürer.
- Son onay beklerken yazılan mesaj aynı oturumda düzeltme olur.
- Elle sıkıştırma yalnızca simülasyondadır, gerçek ajanda otomatik sıkıştırma çalışır. Proje hazırlık komutu (`npm ci`) Faz 3'e kaldı.
- Bağlantılar genişletildi: hazır servis listesi, özel API (OpenAI, Anthropic veya Gemini biçimi, anahtar başlığı, ek başlıklar) ve araç çağırma denemesi. Gerçek işte yalnızca Claude Code ve Anthropic API çalışır, diğerlerinin ajan döngüsü Faz 6'dadır. Kendine özgü API'ler OpenAI biçimine çeviren bir ara sunucuyla (ör. LiteLLM) bağlanır.

### Faz 3: Orkestrasyon
Ekip önerisi, görev bölme, zamanlayıcı, inceleme, dal birleştirme, çakışma çözümü, yeniden başlatma sonrası devam.
**Kabul:** Bir istek en az iki departman ve üç uzmanla tamamlanır, paralel görevler doğru birleşir, bilinçli oluşturulan çakışma çözülür.

**Faz 3 notları**

- Tek ajanlı iş ile ekip işi aynı motorda yürür (`engine/agent-run-service.ts`). Sıradaki adım her zaman veritabanındaki görev durumlarından türetilir (`#tick`), bu yüzden duraklatma ve yeniden başlatma için ayrı bir akış yoktur.
- Karar şemaları `engine/decisions.ts` içindedir. 5.5'teki `technicalDecisions`, `summary` alanında metin olarak yazılır. Netleştirme sorusunu yalnızca orkestratör sorar, yönetici varsayım yapıp belirtir.
- Bir yöneticinin ekibinden birden çok uzman gerekiyorsa iş yöneticiye verilir, tek uzman yetiyorsa doğrudan uzmana. Bunu motor denetler.
- Plan onayı beklerken yazılan mesaj planı değiştirir, son onay beklerken yazılan mesaj aynı işte yeni bir plan başlatır.
- Ekip önerisi plan kartında metin olarak görünür: yeni ajanlar, onaylanınca Claude Code bağlantısıyla ekibe eklenir. 4.3'teki yarı saydam şema ön izlemesi ve "otomatik kur" seçeneği Faz 5'e kaldı.
- Bir ajan aynı anda tek oturum açar. İnceleme ve birleştirme ayrı, kısa oturumlardır ve görevin oturumunu sürdürmez: Claude oturumları çalışma klasörüne bağlıdır.
- Uzman teslimlerini üstü inceler. Yöneticinin birleştirdiği bütün ayrıca incelenmez, bu Faz 4'ün işidir.
- Çakışmayı yönetici çözer. Orkestratörün altında çakışırsa teslim eden ajan çözer, çünkü orkestratör kod yazmaz. Motor, çakışma işareti kalmadığını denetler. Departman testlerinin yeniden çalışması Faz 4'tedir.
- Görev başarısız olunca iş duraklar ve nedeni gösterilir. Yöneticinin "daha güçlü model kullan" veya "böl" kararları, 10 dakika sessizlik uyarısı ve proje hazırlık komutu Faz 7'ye kaldı.
- Eşzamanlılık sınırları (4 oturum, sağlayıcı başına 3) sabittir, ayar ekranı Faz 7'dedir.
- Kabul (28 Aralık 2026): sahte ajanla iki departman ve üç uzman, gerçek git çakışması, yeniden başlatma ve iptal testlidir. Haiku ile küçük bir gerçek iş de tamamlandı, aynı satırdaki çakışmayı ajan çözdü.

### Faz 4: Kalite
Kesin kontroller, inceleyici ajanlar, düzeltme döngüsü, son rapor.
**Kabul:** Bilerek eklenen hata yakalanır, doğru departmana döner, düzeltilir. Döngü sınırı çalışır.

**Faz 4 notları**

- Adımlar `runs.quality` içinde durur: `checks → triage → review → final`. Bu yüzden duraklatma ve yeniden başlatma kalite sırasında da aynı yerden sürer. Tek ajanlı iş de kaliteden geçer.
- Komutlar bir kez onaylanır ve projeye kaydedilir (`projects.checks`). İşten önce sohbetin altındaki "Kontroller" düğmesinden de ayarlanır. Reddedilirse yalnızca o iş kontrolsüz sürer ve rapor bunu yazar.
- Kontroller `<isId>-kalite` kopyasında çalışır, ürettikleri dosyalar işin dalına girmez. Hazırlık komutu (ör. `npm ci`) ilk seferde ve bağımlılık dosyaları değişince çalışır. Komut başına sınır 10 dakikadır.
- Kontrol komutu kullanıcının yazdığı bir satırdır, bu yüzden bölüm 15'teki kuraldan farklı olarak kabukla çalışır. Ajanın ürettiği metin bu satıra girmez. Yine de komut, ajanın yazdığı kodu kullanıcının yetkisiyle çalıştırır.
- Başlangıçta da başarısız olan kontrol işi durdurmaz ama sonuç "geçti" değil "eksik" olur. Komut başlangıçta projede yoksa başarısızlık yeni sayılır. Çıkış kodu bu durumda yeni hatayı eskisinden ayıramaz, bu yüzden inceleyicilere iki çıktı da verilir ve yeni hatayı bulgu olarak yazarlar.
- Kontrol başarısızsa inceleyici çalışmaz, önce düzeltme yapılır. Sorumluyu, birden çok aday varsa Kalite Yöneticisi belirler.
- Ekip işinde Kod İnceleyici ve Test Mühendisi, varsa Güvenlik İnceleyicisi birlikte bakar. Tek ajanlı işte yalnızca Kod İnceleyici bakar. Sonraki turda yalnızca bulgu yazanlar ve yalnızca yeni değişikliğe bakar.
- Düzeltme görevi, ilk görevi alan ajana yöneticisinin üzerinden döner. Yönetici ayrıca incelemez, çünkü kalite yeniden denetler. Düşük önemli bulgular düzeltme başlatmaz, raporda not olur.
- Çakışma çözümünden sonra departman testleri ayrıca çalışmaz, bütünün kontrolü bunu kapsar.
- Ajanlara `role_id` eklendi (Faz 5'e hazırlık).

### Faz 5: Organizasyon düzenleme
Departman, rol ve yönetici ekleme, sürükleme, model değiştirme, alan kilitleri, şablonlar.
**Kabul:** Kullanıcının eklediği rol sonraki işte kullanılır. Kilitli model orkestratörce değiştirilemez.

**Faz 5 notları**

- Kullanıcının rolleri bütün projelerde ortaktır. Ajan eklenirken rolün talimatı ve yetkisi ajana kopyalanır, rolü sonradan değiştirmek var olan ajanları etkilemez.
- Orkestratör yalnızca uzman rolü önerir, yönetici katmanını kullanıcı ekler. Öneri, plan kartında ve şemada yarı saydam görünür. "Gereken ajanları sormadan ekle" açıksa ajanlar planlama sırasında eklenir, iş planı yine sorulur.
- 7.4'teki seviye kuralını motor uygular. En çok bir seviye oynatılır ve gerekçe istenir, riskli görev en az `strong` olur. Kural yalnızca uzmanın görev oturumları içindir: yöneticiler ve incelemeler kendi modeliyle çalışır. `expert`, plan kartında kullanıcının seçimiyle kullanılır.
- Seviye eşlemesi Claude bağlantılarında hazır gelir, diğerlerinde kullanıcı girer (Faz 6). Eşlemesi olmayan seviyede ajanın kendi modeli kullanılır.
- Kullanıcı modeli değiştirince model kilitlenir ve ajanın sonraki oturumunda geçerli olur. Geçişte, modeli varsayılandan farklı olan ajanlar kilitli sayıldı.
- Yetki uzmanlar içindir: dosya yazar, yalnızca okur ya da okur ve kayıtlı kontrol komutlarını çalıştırır. Yazamayan ajana düzeltme görevi gitmez.
- Açık iş varken ajan çıkarılamaz ve şablon uygulanamaz. Çıkarılan yöneticinin ekibi bir üst yöneticiye bağlanır. Açık ekip işi varken özel rol silinemez.
- Taşınan ajan, departmanı kilitli değilse yeni yöneticisinin departmanına geçer.
- İç içe yöneticilerde uzmanın teslimini en yakın yöneticisi inceler. Birleşen bütünü yine kalite adımı denetler.
- Şablon bağlam ayarlarını taşımaz. Şablondaki bağlantı yoksa ajan Claude Code ile ve kilitsiz kurulur. Örnek projeye şablon uygulanamaz ve hazır ajanları çıkarılamaz.
- Daraltılan departmanlar tarayıcıda saklanır. Üyeleri departmanın başındaki ajanın altında gizlenir.
- Kabul (28 Aralık 2026): özel rolün önerilip kullanılması, kilit ve seviye önceliği sahte ajanla, birim ve tarayıcı testlerinde doğrulandı. Gerçek modelle denenmedi.

### Faz 6: Diğer sağlayıcılar
Codex (oturum + API), Gemini (API), OpenAI uyumlu uç noktalar, model eşleme, bütçe.
**Kabul:** Tek işte iki farklı sağlayıcının ajanı birlikte çalışır. Kota dolması düzgün yönetilir. Abonelik bağlantısı API anahtarı kullanmaz.

**Faz 6 notları**

- Codex oturumu ve OpenAI API, Codex CLI'nin `app-server` protokolüyle çalışır. Gemini API ve uyumlu servisler Orca'nın kendi ajan döngüsünü kullanır (`providers/api/`): OpenAI, Anthropic ve Gemini biçimleri, altı araç, aynı izin denetimi.
- Codex'te her komut ve dosya değişikliği Orca'nın onayından geçer. Eklenti, kanca, tarayıcı, MCP ve TTY kapalıdır. `thread/start` her zaman `read-only` açılır, yazma izni turda verilir. Aksi halde Codex, klasörü kullanıcının `config.toml` dosyasına güvenilir diye yazar.
- Codex oturumu yalnızca ChatGPT hesabıyla kabul edilir, ortamdaki API anahtarları alt sürece geçmez. OpenAI anahtarı Codex'e ortam değişkeniyle verilir, çalıştırdığı komutlardan gizlenir.
- API modelleri konuşmayı saklamadığı için konuşma `sohbetler\` altında durur ve 30 gün sonra, sunucu açıldıktan sonraki ilk API oturumunda silinir.
- Kota veya bakiye dolunca ajanlar hazır başka bir bağlantıya geçer (7.4). Geçilemezse veya bütçe dolduysa yalnızca o bağlantı durur, diğer ajanlar sürer. İlerleyecek iş kalmayınca iş duraklar. Kullanıcı ajana başka model seçip veya bekleyip sürdürür. Kısa hız sınırlarında döngü en çok 60 saniye kendisi bekler.
- Oturum sağlayıcılar arasında taşınmaz. Yarım görevde bağlantı değişirse yeni ajan görevin tamamını ve dosyaların son durumunu görür.
- Bütçe iş başınadır ve tahminidir. Anahtarı olan bağlantılar sayılır, abonelikler ve anahtarsız yerel modeller sayılmaz. Anthropic dışındaki ücretli modelde bütçe için kullanıcının fiyat girmesi gerekir. Paralel oturumlar sınırı bir model çağrısı kadar aşabilir.
- Kabul (28 Aralık 2026): Codex oturumu (gpt-5.6-luna) ile Claude Haiku aynı ekip işinde çalıştı ve sonuç aktarıldı. Kota, bütçe ve API döngüsü sahte sunucularla doğrulandı. Gemini, OpenAI ve uyumlu servisler gerçek anahtarla denenmedi.

### Faz 6b: Keşif, kıdem ve boş başlangıç
Yeni proje yalnızca orkestratörle açılır. Keşif rolleri ve aşaması, kıdem piramidi, "Orca" adı.
**Kabul:** Boş ekipli projede tek cümlelik istek önce araştırma ve mimariyi, onaydan sonra yapım planını doğurur. Ajanlar onaylandıkça belirir. Senior işi böler, junior'lar yapar.

**Faz 6b notları**

- Var olan projelerin ekibi değişmez, yalnızca yeni açılanlar orkestratörle başlar. Örnek proje simülasyon olduğu için hazır ekibini korur.
- Kod yazılacak planda ekipte inceleyici yoksa plan geri çevrilir ve inceleyici eklenmesi istenir.
- Kıdemli ajan görevi bölmeye ilk başlayışta karar verir ve karar saklanır. Kendine ayırdığı parçayı kendisi incelemez, bütünü kalite adımı denetler.
- Eski `%LOCALAPPDATA%\Orke` klasörü ilk açılışta `Orca` olarak taşınır. Taşınamazsa eski yerinde kullanılır. Anahtarlar ilk okunuşta, tarayıcı tercihleri sayfa açılınca taşınır.

### Faz 7: Olgunlaştırma
Geçmiş, tekrar oynatma, performans, erişilebilirlik, hata durumları, kullanım kılavuzu.
**Kabul:** 50 ajanlı şema akıcıdır, klavyeyle kullanılabilir, uçtan uca testler geçer.

**Faz 7 notları**

- Tekrar oynatma ayrı bir mağazadır, kayıtlı olayları canlı görünümün indirgeyicisinden (`applyEvent`) geçirir. Bu yüzden süren işi etkilemez. Bekleme süreleri en çok 1,5 saniyeye kısaltılır.
- Genişliği 1500 pikseli aşan ekipte alt ekipler sütunlu dikey listelere dizilir. Birkaç düzen hesaplanır, ekrana sığınca en büyük görüneni seçilir.
- Sağ panel ayrı çizim katmanındadır (`will-change-transform`). Kaldırılırsa her hüzme karesinde panel de boyanır ve kare hızı 45'e düşer.
- Windows'ta birleştirme sırasında git'in HEAD kaydı bir an okunamayabilir, `gitState` "commit yok" demeden önce yeniden bakar.
- Hazırlık komutu görev kopyalarında yalnızca kullanıcı açarsa çalışır, büyük projede her görevi yavaşlatır.
- Zincirlenmiş salt okunur komutlar (`cd … && pwd`) hâlâ izin ister.
- Kabul (28 Aralık 2026): 50 ajan ve 20 eşzamanlı hüzmeyle canlı görünüm, yakın plan sürükleme ve tekrar oynatma saniyede 59–60 karedir (`npm run e2e:olcek`, görünmez Edge). İş klavyeyle başlatılıp aktarıldı, WCAG 2.1 AA otomatik taraması (axe) iki temada temizdir. Bütün uçtan uca testler geçer. Haiku ekibinde ilk uzman görevi bilerek düşürüldü, yöneticisi yeniden denetti ve iş aktarıldı. Daha güçlü model ve bölme kararları yalnızca sahte ajanla denendi.

### Faz 7b: Çalışma biçimi, iş akışı ve kimlik
Kanban ve Scrum, genişletilmiş roller, iş akışı ekranı, tahmini takvim, logo.
**Kabul:** Kanban sınırı aşılmaz, Scrum'da sprint bitmeden sonraki başlamaz. Her görevin ajanı, rolü ve planlanan zamanı tek ekranda görünür.

**Faz 7b notları**

- Takvim tahmindir, motor görevleri saate göre değil bağımlılık ve kapasiteye göre başlatır. Elle tarih verilemez.
- Sprintler arasında kullanıcı onayı beklenmez.
- Kanban ve Scrum yalnızca sahte ajanla denendi.

### Faz 8: İsteğe bağlı
Masaüstü paketi, Docker izolasyonu, proje MCP sunucuları, GitHub PR oluşturma.

**İlk kullanılabilir sürüm Faz 0–4'tür.** Bu noktada ekip Claude ile otomatik kurulur ve çalışır. Elle organizasyon düzenleme Faz 5'te, OpenAI ve Gemini desteği Faz 6'da gelir.

---

## 17. Test stratejisi

| Tür | Kapsam |
|---|---|
| Birim | Durum geçişleri, bağımlılık döngüsü, model önceliği, izin kuralları |
| Sözleşme | Kaydedilmiş gerçek CLI çıktılarıyla her adaptör |
| Entegrasyon | Geçici git depolarında worktree, birleştirme, çakışma, kurtarma |
| Uçtan uca | Sahte sağlayıcı ve Playwright |
| Gerçek model | Elle başlatılan küçük test seti, otomatik testlerde çalışmaz |

---

## 18. Riskler

| Risk | Önlem |
|---|---|
| Sağlayıcı oturum koşulları değişir | Adaptör izolasyonu, API anahtarı alternatifi |
| CLI çıktı biçimi değişir | Desteklenen sürüm kaydı, sözleşme testleri, bilinmeyen olayı yok sayma |
| Çok ajan, tek ajandan kötü sonuç verir | Ekibi işe göre küçültme, net görev paketi, Faz 3 sonunda tek ajanla karşılaştırma |
| Yüksek token kullanımı | Seviye sistemi, bütçe, görev sınırı, bağlam yönetimi (14.1) |
| Birleştirme çakışmaları | Dosya kapsamı, bağımlılık sırası, yönetici çözümü |
| Ajan zararlı komut çalıştırır | İzin profilleri, sandbox, kesin ret listesi |

---

## 19. Varsayımlar ve açık kararlar

Aksi söylenmedikçe soldaki varsayımla ilerlenir.

| Varsayım | Ne zaman kesinleşmeli? |
|---|---|
| Orca yalnızca senin bilgisayarında, kişisel kullanım için | Faz 0 öncesi |
| Tarayıcıda çalışan yerel uygulama, masaüstü paketi sonra | Faz 0 öncesi |
| İlk gerçek sağlayıcı Claude | Faz 2 öncesi |
| Plan ve son aktarım varsayılan olarak onay ister | Faz 2 öncesi |
| Aynı projede aynı anda tek iş çalışır | Faz 3 öncesi |
| Uygulama adı "Orca" (kesinleşti) | Faz 7 öncesi |

---

## 20. Geliştirme kuralları

1. Fazlar sırayla yapılır, her fazın sonunda kabul ölçütleri çalıştırılarak gösterilir.
2. Mimariden sapma gerekiyorsa önce bu belge güncellenir.
3. SDK ve CLI ayrıntıları faz başında güncel resmî belgelerden doğrulanır.
4. Motor, sağlayıcıya özgü kod içermez.
5. Yeni bir davranış önce sahte sağlayıcıyla, sonra gerçek modelle denenir.
