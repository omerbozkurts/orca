# Orca logosu

Yuvarlatılmış bir gövdenin içinde, boşlukta bir kod ayracı `{` belirir. Soldaki gövde orkestratördür. Sağdaki üç parça ona oturan ajanlardır, camgöbeği olan o an yapılan iştir.

## Hangi dosya nerede

| Dosya | Kullanım |
|---|---|
| `orca-yatay` | İlk tercih: belge başlığı, sunum, site |
| `orca-dikey` | Kare ya da ortalanmış alan |
| `orca-simge` | Yazısız kullanım, 40 piksel ve üstü |
| `orca-simge-kucuk` | 40 pikselin altı; boşlukları daha geniştir |
| `orca-uygulama-simgesi`, `orca-favicon` | Uygulama simgesi ve tarayıcı sekmesi |
| `orca-yazi` | Yalnız yazı |

Eksiz dosya açık zemin içindir. `-koyu` koyu zeminde, `-siyah` ve `-beyaz` tek renkli baskıda kullanılır. Hazır PNG'ler `png/` klasöründedir.

## Renkler

| Renk | HEX | RGB |
|---|---|---|
| Lacivert | `#0B1228` | 11, 18, 40 |
| Camgöbeği | `#00C8F5` | 0, 200, 245 |
| Beyaz | `#FFFFFF` | 255, 255, 255 |

Camgöbeği yalnız ortadaki parçada durur. Beyaz zeminde metin rengi olarak kullanma, okunmaz.

## Yazı

ORCA yazısı Montserrat Bold ile kuruldu, harfler çizime çevrildi; logoyu kullanmak için fontu yüklemek gerekmez. Sunum ve site başlıklarında Montserrat kullanılır. Font SIL Open Font License 1.1 ile dağıtılır, ticari kullanımı serbesttir.

## Kurallar

- Çevresinde en az ortadaki parçanın yüksekliği kadar boşluk bırak.
- En küçük boy: simge 16 piksel, yatay logo 20 piksel yükseklik.
- Döndürme, esnetme, gölge ya da renk geçişi ekleme, parçaların yerini değiştirme.
- Fotoğraf ya da karışık zemin üstünde uygulama simgesini kullan.

Uygulamadaki çizim `apps/web/src/Logo.tsx` dosyasındadır; buradaki SVG değişirse o da güncellenir. Elenen konseptler `alternatifler/` klasöründedir. Marka taraması yapılmadı, ticari kullanımdan önce yaptırılmalı.
