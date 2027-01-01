# Orca kullanım kılavuzu

## Başlangıç

1. Proje klasöründe `npm install`, sonra `npm run dev` çalıştır ve http://127.0.0.1:5173 adresini aç.
2. Sağ üstteki **Bağlantılar**'dan bir model kaynağı bağla. ChatGPT hesabın varsa Codex satırındaki **Oturum aç** yeterli: giriş sayfası tarayıcıda açılır, bitince Orca kendiliğinden bağlanır (Codex kurulu olmalı). GitHub Copilot aboneliğin varsa GitHub Copilot satırındaki **Oturum aç** ile GitHub hesabını kullanırsın, ek kurulum gerekmez. Bilgisayarda zaten bir GitHub girişi (`gh`) varsa Copilot onu kendiliğinden bulur. OpenRouter için "Yeni bağlantı"da OpenRouter'ı seçip **Oturum aç** de, anahtar kendiliğinden eklenir ve kullanım OpenRouter bakiyenden düşer. Claude Code, kendi uygulamasında açtığın oturumu kullanır. API anahtarı gereken servisleri "Yeni bağlantı" ile eklersin. Anahtar Windows Kimlik Bilgisi Yöneticisi'nde saklanır.
3. **+** ile projenin klasörünü aç. Klasör kopyalanmaz, olduğu yerde açılır.
4. Projede git yoksa sohbetin altından seç: **Git'siz devam et** projene hiçbir şey eklemez, Orca değişiklikleri kendi veri klasöründe takip eder. **Git'i hazırla ve ilk commit'i at** projende depo kurar. Sonradan **Git'e geç** ile depo kurabilirsin. GitHub hesabı ikisinde de gerekmez.

Önce denemek istersen örnek projeyi aç. Orada her şey simülasyondur, model çalışmaz ve token harcanmaz.

## Bir işi yürütmek

1. Ne istediğini alttaki sohbete yaz. Kısa bir cümle yeter, eksik kalan önemli bir şey varsa orkestratör sorar.
2. Orkestratör ekibi ve planı önerir. Plan kartında görevleri, ajanları ve modelleri görürsün. Önceki işlerin varsa yaklaşık token aralığı da yazar. Modeli karttan değiştirebilir, planda değişiklik istiyorsan sohbete yazabilirsin.
3. **Planı onayla** deyince ajanlar çalışmaya başlar. Yeni bir ürün istediysen önce araştırma ve mimari yapılır, yapım planı ayrıca onayına gelir.
4. Bir ajan izin gerektiren bir komut çalıştırmak isterse sana sorar. Komutu okumadan izin verme, senin yetkinle çalışır.
5. İş bitince kalite denetimi yapılır. **Değişiklikler** ekranında sonucu incele. Beğenmediğin yeri sohbete yazarsan ekip düzeltir.
6. **Aktar** deyince değişiklikler projene birleşir. Bu ana kadar dosyaların değişmez. Orca hiçbir şeyi uzak depoya göndermez.

Küçük işlerde sohbetin altındaki "İşi yapacak" listesinden tek bir ajan seç. Ekip işine göre çok daha az token harcar.

## Ekranlar

| Ekran | Ne gösterir |
|---|---|
| Ekip | Ajanların şeması, kimin çalıştığı ve aralarındaki aktarımlar |
| İş akışı | Hangi ajanın hangi rolde neyi yaptığı, görevlerin durumu ve planlanan zamanı |
| Kod | Seçtiğin dosyanın içeriği ve yapısı |
| Değişiklikler | Aktarılmayı bekleyen değişiklikler ve kalite raporu |
| Geçmiş | Projedeki bütün işler. **Oynat** ile bir işi baştan izlersin |

Şemadaki mavi hüzme görev verildiğini, yeşil teslim edildiğini, turuncu düzeltme istendiğini gösterir. Dosya ağacında camgöbeği şu an çalışılan, turuncu yapay zekânın değiştirdiği, yeşil bu oturumda değişen dosyadır.

Bir işi yeniden oynatmak model çalıştırmaz ve süren işi etkilemez. Uzun beklemeler kısaltılır.

## Projeyi çalıştırmak

Sol alt köşedeki **Çalıştır** düğmesine bas. Orca projeyi nasıl başlatacağını biliyorsa düğme mavidir, bilmiyorsa koyudur ve komutu senden ister. Orca başlatma komutunu kendisi bulur ve ilk seferde sana gösterir, onaylarsan sonraki açılışlar tek tıkla olur. Gerekli paketler kurulu değilse önce onları kurar.

Proje hazır olunca **Siteyi aç** düğmesi çıkar. **Durdur** projeyi kapatır, Orca kapanınca da kapanır. Yanındaki simge komutu ve projenin yazdığı çıktıyı gösterir.

Çalışan, proje klasöründeki sürümdür. Ekibin yaptığı değişiklikleri görmek için önce işi **Aktar**.

## İş akışını izlemek

**İş akışı** ekranının üç görünümü vardır: **Pano** görevleri durumuna göre sütunlara dizer, **Liste** hepsini ajanı, rolü, planlanan zamanı ve süresiyle sıralar, **Zaman çizelgesi** planı çerçeve, gerçekleşeni dolu çubuk olarak gösterir. Bir göreve tıklayınca sağda ayrıntısı, beklediği ve onu bekleyen görevler açılır. Süre yalnızca çalışılan zamandır, iş duraklatılınca ve ajan beklerken durur.

Planlanan zaman tahmindir. Başta kaba bir varsayıma, birkaç görev bittikten sonra senin projelerindeki hıza dayanır. Plandan sapan görevde ne kadar geciktiği yazar. Kartlar sürüklenmez, durumlar ajanlar çalıştıkça değişir.

Aynı ekranın sağ üstünden çalışma biçimini seçersin:

| Biçim | Nasıl çalışır |
|---|---|
| Serbest | Hazır olan görev hemen başlar |
| Kanban | Aynı anda yapılan görev sayısını sen sınırlarsın. Sınırı iş sürerken de değiştirebilirsin |
| Scrum | Orkestratör işi sprintlere böler, bir sprint bitmeden sonraki başlamaz. Planı onaylamadan önce seçilmelidir |

## Ekibi düzenlemek

- Bir ajana tıklayınca sağda modeli, ayarları, görevi, etkinliği ve bağlamı açılır.
- Ajanı başka bir yöneticiye bağlamak için kartını yöneticinin üstüne sürükle veya ajanın **Ayarlar** sekmesinden yöneticisini seç.
- Bağlantı çizgisindeki **+** araya yönetici ekler. Kartın altındaki ok ekibi daraltır.
- Uzmanlara kıdem verebilirsin. Senior güçlü, mid dengeli, junior hızlı modelle çalışır.
- Elle değiştirdiğin alan kilitlenir, orkestratör onu değiştiremez.
- Kurduğun ekibi **Şablonlar**'dan kaydedip başka projede kullanabilirsin.

## Bir şey ters giderse

| Durum | Ne olur, ne yapabilirsin |
|---|---|
| Görev başarısız oldu | Yöneticisi yeniden dener, daha güçlü modele verir veya görevi böler. İki deneme de yetmezse iş duraklar. Ajana başka model seçip **Sürdür** de |
| Ajan 10 dakikadır ses vermiyor | Üstte uyarı çıkar, ajan beklemeye devam eder. İstersen **Duraklat**, sonra **Sürdür** |
| Kota doldu | Ajan, bağlı olduğun başka bir araca kendiliğinden geçer ve sohbette haber verilir. Uygun araç yoksa veya modeli sen seçtiysen o ajan bekler: başka model seç veya bekleyip sürdür |
| Bütçe doldu | O bağlantı durur, diğer ajanlar sürer. Bütçeyi artır veya ajana başka model seç |
| Kontrol komutu başarısız oldu | İş en çok üç tur düzeltilir, sonra karar sana gelir |
| Aktarırken çakışma çıktı | Projede bu arada commit atmışsın demektir. Sohbetten ekibe düzeltmesini söyle |
| Proje çalışmadı | **Çalışmadı, nedenini gör** yazısına bas. Çıktıyı sohbete yapıştırıp ekipten düzeltmesini isteyebilirsin |
| Sunucu kapandı veya bilgisayar yeniden başladı | İş duraklatılmış açılır, **Sürdür** kaldığı yerden devam ettirir |

## Token ve hız

- **Token** sekmesi her ajanın bağlamını gösterir. Kullanılmayan araçları kapatmak ve biten ajanların konuşmasını temizlemek harcamayı azaltır.
- Bütçeyi orkestratörün ayarlarından koyarsın. Tahminidir ve yalnızca API anahtarıyla yapılan harcamayı sayar.
- Orca'yı İngilizce kullanmak için sağ üstteki **EN** düğmesine bas, Türkçeye **TR** ile dönersin. Hazır rol ve ajan adları da çevrilir, ajanlar sana İngilizce yazar. Senin verdiğin adlar ve eski işlerin kayıtları olduğu gibi kalır.
- Sağ üstteki **Ayarlar**'dan aynı anda çalışan ajan sayısını değiştirirsin. Yüksek sınır işi hızlandırır ama abonelik kotasını daha çabuk doldurur. Kota dolunca başka modele geçmeyi de buradan kapatırsın.
- Orkestratör yeni ajanları bağlı olduğun araçlara dağıtır. Hangi modelin seçildiğini planı onaylamadan görürsün.
- Ajanın **Görev** sekmesinin altında **Ajan dosyası** vardır: birimi, görev tanımı, yapacağı ve yaptığı iş. Rolü başka bir model devralınca işi buradan öğrenir.
- **Kontroller**'deki "Bu komutu her görevin kopyasında da çalıştır" seçeneği, ajanların kendi kopyalarında test çalıştırabilmesini sağlar. Büyük projede her görevi yavaşlatır.

## Klavye

| Tuş | Yer | İşlev |
|---|---|---|
| Tab | Her yer | Sonraki alana geçer. Şema tek durak sayılır |
| Ok tuşları | Şema | Yöneticiye, ekibe veya yandaki ajana geçer |
| Enter | Şema | Ajanın ayrıntılarını açar |
| Home | Şema | Orkestratöre döner |
| Sol ve sağ ok, Home, End | Sekmeler | Sekme değiştirir |
| Ok tuşları, Home, End | Zaman çizgisi | Oynatmada ileri veya geri gider |
| Esc | Pencereler | Pencereyi kapatır |

Ajanı başka yöneticiye bağlamak için sürüklemek gerekmez, ajanın **Ayarlar** sekmesindeki yönetici listesi aynı işi yapar. Windows'ta animasyonları kapattıysan hüzme yerine bağlantı çizgisi kısa süre parlar.

## Veriler nerede

Orca'nın veritabanı ve ajanların çalışma kopyaları `%LOCALAPPDATA%\Orca` klasöründedir. Yedek almak için sunucuyu kapatıp bu klasörü kopyala. API anahtarları bu klasörde değildir, yeni bilgisayarda yeniden girilir.
