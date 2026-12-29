# Orca

[English](README.en.md)

Çok ajanlı proje orkestrasyon aracı. Nasıl kullanılacağı: [KILAVUZ.md](KILAVUZ.md). Mimari ve yapım planı: [MIMARI.md](MIMARI.md).

Yeni proje yalnızca orkestratörle açılır. İsteğini kısaca yazarsın, orkestratör gereken ekibi ve planı önerir. Yeni bir ürün istiyorsan önce Araştırmacı ve Sistem Mimarı çalışır, bulguları ve kararları `docs/` klasörüne yazar, yapım planı buna göre ayrıca onayına gelir. Onaylayınca uzmanlar projenin ayrı git kopyalarında paralel çalışır, yöneticiler teslimleri inceleyip birleştirir. Birleşen iş projenin kendi test, lint ve derleme komutlarından ve kalite ekibinin incelemesinden geçer, sorun çıkarsa en çok üç tur düzeltilir. Sonuç, kalite raporuyla birlikte sen onaylayınca projeye aktarılır. Küçük işleri tek bir ajana da verebilirsin. Her ajana ayrı bir sağlayıcı ve model seçebilirsin. Ekip işi, tek ajana göre belirgin biçimde daha çok token harcar. Örnek proje ekip akışını model kullanmadan simüle eder.

Arayüz Türkçe ve İngilizcedir, dil Ayarlar'dan değişir.

Uzmanlara kıdem verebilirsin: senior güçlü, mid dengeli, junior hızlı modelle çalışır. Senior ve mid, altındaki ekibe iş böler. Büyük piramit daha çok token harcar.

Ekibi şemadan düzenlersin: ajan, yönetici, departman ve kendi rolünü ekle, ajanı sürükleyip başka yöneticiye bağla, ekibi şablon olarak kaydedip başka projede kullan. Değiştirdiğin alan kilitlenir, orkestratör onu değiştiremez. Orkestratör, görevlerin modelini zorluğuna göre seçer. Seçimini plan kartında görür ve değiştirebilirsin.

"Bağlantılar" ekranından Claude Code, Codex ve GitHub Copilot oturumunu, Anthropic, OpenAI ve Gemini API'lerini, OpenAI uyumlu servisleri ve yerel modelleri kullanırsın. Codex, GitHub Copilot ve OpenRouter'da Orca içinden oturum açılır. Codex ve OpenAI için Codex CLI kurulu olmalıdır. Aynı ekrandaki "Seviyeler", zorluk seviyelerine model ve modellere fiyat verir. İş başına bütçe, orkestratörün ayarlarındadır. Tahminidir ve yalnızca API anahtarıyla yapılan harcamayı sayar.

"İş akışı" ekranı her görevin ajanını, rolünü, durumunu ve planlanan zamanını pano, liste veya zaman çizelgesinde gösterir. Çalışma biçimini (serbest, Kanban, Scrum) oradan seçersin. "Geçmiş" ekranı eski işleri gösterir. Eski bir işi şemada yeniden oynatabilirsin. Başarısız olan görev için yöneticisi yeniden dener, daha güçlü model seçer veya görevi böler.

Kontrol komutları projeden bulunur ve ilk işte onayına sunulur. Sohbetin altındaki "Kontroller" düğmesinden değiştirebilirsin.

Onayladığın komut senin yetkinle çalışır, bu yüzden komutu okumadan onaylama. Kontrol komutları ajanların yazdığı kodu da çalıştırır.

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
