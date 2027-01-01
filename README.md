<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/orca-yatay-koyu.svg">
    <img src="docs/logo/orca-yatay.svg" alt="Orca" width="320">
  </picture>
</p>

<p align="center">
  Projende bir yapay zekâ ekibi çalıştırır. Sen onaylamadan projene hiçbir şey aktarılmaz.
</p>

<p align="center">
  <a href="#başlangıç">Başlangıç</a> ·
  <a href="KILAVUZ.md">Kılavuz</a> ·
  <a href="MIMARI.md">Mimari</a> ·
  <a href="README.en.md">English</a>
</p>

![Orca'da bir isteğin yazılması, planın onaylanması ve ajanların paralel çalışması](docs/gorsel/orca-tr.webp)

<p align="center"><sub>Örnek projenin kaydı. Örnek proje, ekip akışını model kullanmadan simüle eder.</sub></p>

Ne istediğini yazarsın, orkestratör ekibi ve planı önerir, uzmanlar paralel çalışır. Orca kendi bilgisayarında çalışır ve tarayıcıda açılır. Arayüz Türkçe ve İngilizcedir, dil sağ üstteki **TR** ve **EN** düğmeleriyle değişir.

## Nasıl çalışır

1. Yeni proje yalnızca orkestratörle açılır. İsteğini kısaca yazarsın, orkestratör gereken ekibi ve planı önerir.
2. Yeni bir ürün istiyorsan önce Araştırmacı ve Sistem Mimarı çalışır. Bulguları ve kararları `docs/` klasörüne yazar, yapım planı ayrıca onayına gelir.
3. Onaylayınca uzmanlar projenin ayrı git kopyalarında paralel çalışır, yöneticiler teslimleri inceleyip birleştirir.
4. Birleşen iş projenin kendi test, lint ve derleme komutlarından ve kalite ekibinin incelemesinden geçer. Sorun çıkarsa en çok üç tur düzeltilir.
5. Sonucu kalite raporuyla görürsün. Onaylayınca projene aktarılır.

![Orkestratörün önerdiği ekip ve onay bekleyen plan](docs/gorsel/plan-tr.png)

Küçük işleri tek bir ajana da verebilirsin. Ekip işi, tek ajana göre belirgin biçimde daha çok token harcar.

## Özellikler

- **Kendi ekibin.** Şemadan ajan, yönetici, departman ve rol ekle, ajanı sürükleyip başka yöneticiye bağla, ekibi şablon olarak kaydedip başka projede kullan. Değiştirdiğin alan kilitlenir, orkestratör onu değiştiremez.
- **Kıdem.** Senior güçlü, mid dengeli, junior hızlı modelle çalışır. Senior ve mid, altındaki ekibe iş böler. Büyük piramit daha çok token harcar.
- **İstediğin model.** Claude Code, Codex ve GitHub Copilot oturumunu, Anthropic, OpenAI ve Gemini API'lerini, OpenAI uyumlu servisleri ve yerel modelleri kullan. Her ajana ayrı sağlayıcı ve model seçebilirsin. Codex, GitHub Copilot ve OpenRouter'da Orca içinden oturum açılır. Codex ve OpenAI için Codex CLI kurulu olmalıdır.
- **Otomatik geçiş.** Bir bağlantının kullanım sınırı dolunca ajanları başka modele geçebilir ve iş sürer. Orca bunu sana bildirir.
- **Göreve göre model.** Orkestratör, görevin modelini zorluğuna göre seçer. Seçimi plan kartında görür ve değiştirebilirsin.
- **Projeyi çalıştırma.** Sol alttaki **Çalıştır** düğmesi projeni başlatır ve açman için bağlantı verir.
- **Bütçe.** İş başına bütçe, orkestratörün ayarlarındadır. Tahminidir ve yalnızca API anahtarıyla yapılan harcamayı sayar.

### İş akışı ve geçmiş

Her görevi pano, liste veya zaman çizelgesinde izle. Serbest, Kanban veya Scrum çalışma biçimini seç. Eski işleri şemada yeniden oynatabilirsin. Bir görev başarısız olursa yöneticisi yeniden dener, daha güçlü model seçer veya görevi böler.

![Görevleri durumlarına göre gösteren iş akışı panosu](docs/gorsel/is-akisi-tr.png)

## Komut onaylamadan önce

Onayladığın komut senin yetkinle çalışır, bu yüzden okumadan onaylama. Kontrol komutları ajanların yazdığı kodu da çalıştırır. Bu komutlar projeden bulunur ve ilk işte onayına sunulur, sohbetin altındaki **Kontroller** düğmesinden değiştirebilirsin.

## Başlangıç

Bilgisayarında Node.js 24 ve Git kurulu olmalı. GitHub hesabı gerekmez, projenin git deposu olması da şart değil.

```powershell
npm install
npm run dev        # http://127.0.0.1:5173
```

| Komut | İşlev |
|---|---|
| `npm test` | Birim ve entegrasyon testleri |
| `npm run e2e` | Tarayıcı testleri (Edge) |
| `npm run e2e:olcek` | 50 ajanlı şemanın kare hızı ölçümü |
| `npm run typecheck`, `npm run lint` | Statik denetim |
| `npm run build`, `npm start` | Tek sunucuyla çalıştırma, http://127.0.0.1:4317 |

Ortam değişkenleri: `ORCA_FAKE_SPEED` (simülasyon hızı, varsayılan 1), `ORCA_PORT`, `ORCA_WEB_PORT`, `ORCA_DATA_DIR` (varsayılan `%LOCALAPPDATA%\Orca`).
