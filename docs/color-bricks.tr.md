# Renkli Tuğlalar: karo ve sprite çipinde bir tuğla kırma oyunu

[English](color-bricks.md)

Renkli Tuğlalar, RV32I Oyun Konsolu için renkli bir tuğla kırma oyunudur. Resimleri, konsolun genişleme yoluna bağlı
yerleşik karo ve sprite grafik işlemcisi üretir. CPU hiçbir zaman piksel çizmez. Renkleri, karo resimlerini, harita
girdilerini ve sprite konumlarını yazar; 256 x 240 resmi çip bunlardan kendisi oluşturur.

Konsolda basit bir **Tuğlalar (C++)** örneği de vardır (**Araçlar > C / C++ programı… > Örnekler > Tuğlalar
(C++)**). Orada konsolun kendi 32 x 32 ekranının her pikselini CPU çizer ve top her seferinde o ekranın bir pikseli
kadar zıplar. Renkli Tuğlalar aynı oyunun resmi çipin oluşturduğu sürümüdür: CPU karede yalnız birkaç kelime
yazarken top ve raket saniyede yaklaşık 31 karede akıcı hareket eder.

* Hazır devre: **Hazır Devreler > İşlemci > Renkli Tuğlalar (RV32I + Karo ve Sprite)**. ROM oyunu zaten taşır, hazır
  devre açılır açılmaz oynanır.
* Örnek: **Araçlar > C / C++ programı… > Örnekler > Renkli Tuğlalar**. Oyunu okumak ya da değiştirmek için aç, sonra
  **Derle ve yükle**'ye bas.

## Oynamak

| Düğme | |
| --- | --- |
| A ya da UP | başlatır, topu atar; GAME OVER'dan sonra yeniden oynatır |
| LEFT / RIGHT | raketi oynatır |
| B | duraklatır, yeniden basınca devam eder |

Joystick de çalışır: yarıdan fazla itildiğinde ok düğmeleri sayılır.

* Topu raketle oyunda tut; bir sonraki seviyeye geçmek için bütün tuğlaları kır.
* Kırmızı, turuncu, yeşil ya da mavi tuğla tek vuruşta kırılır (1 puan). Pembe tuğla iki vuruş ister: ilki onu mor ve
  çatlak yapar, ikincisi kırar (3 puan). Altın tuğla bir zafer ezgisi çalar (5 puan).
* Topun rakete değdiği yer yönünü belirler: orta onu dik yukarı, uçlar yanlara gönderir.
* 2. seviyeden itibaren ikinci sıra da serttir ve altın tuğlalar daha aşağıdadır. Her seviyede top biraz hızlanır.
* Topu kaçırmak, sağ üstteki üç candan birine mal olur. HIGH, RESET'e kadar en iyi skoru tutar.

## Devre

Hazır devre **Renkli Bloklar** ile aynı devredir ([color-blocks.tr.md](color-blocks.tr.md), "Devre"): karo ve
sprite çipi genişleme yolunun 2. yuvasında olan RV32I Oyun Konsolu; saat kendi **4,2 kHz** hızında, çipin taraması
"saatte 4 satır". Yalnız ROM'daki program farklıdır. Bir oyun karesi 135 çevrimdir, yani 4,2 kHz saniyede yaklaşık 31
kare verir; çip her 66 çevrimde yeni bir resim gösterir, oyunun karelerinden daha sık.

Program çipin görüntü belleğine (paletler, sprite'lar, karo haritası, karo resimleri) iki yazmaç üzerinden ulaşır.
**VADDR** görüntü belleğinde bir adres tutar. **VDATA**'ya yapılan her yazma oraya bir kelime yazar ve VADDR'yi 1
ilerletir; CTRL'de INC32 açıksa 32 ilerletir. Yazmaçların tamamı
[tile-sprite-registers.md](tile-sprite-registers.md) belgesindedir (İngilizce).

## Adım adım program

Aşağıdaki her adım, örneğin `main.c` dosyasının bir bölümüdür; dosyadaki sırayla.

### 1. Renkler ve karo resimleri

| Palet | İçindekiler |
| --- | --- |
| 0 | ekran: 0. renk (arka plan) koyu mavidir; sonra panelin siyahı, beyaz, duvarın çelik rengi, arka planın noktaları |
| 1 | tuğlalar: hepsinin ortak koyu çizgisi, sonra yedi türün her biri için iki renk |
| 2 | paneldeki canlar: topun beyazı ve grileri |
| 3 | başlıklar için sarı |
| 4 | sprite'lar: topun beyazı ve grileri, raketin üç turkuazı ve iki kırmızısı |

Her paletin 0. rengi saydamdır; 0. paletin 0. rengi arka plandır.

Bir tuğla 16 x 8 pikseldir, yan yana iki karo: yüzü, üst ve sol boyunca açık bir kenar, alt ve sağ boyunca koyu
çizgi, köşede küçük bir parlaklık. Yedi türün hepsi aynı resmi farklı renklerle kullanır; çatlak tuğlada çizgi
renginde bir çatlak vardır. Raket 32 x 8 pikseldir, dört sprite için dört karo; top, bir 8 x 8 sprite'ın köşesindeki
6 x 6 pikseldir. `main.c` her resmi karo kelimeleri olarak tutar; resim, üstündeki bir açıklamada piksel başına bir
onaltılık haneyle çizilidir. `setup_chip` her birini tek bir `ts_write` ile kopyalar.

Yazı tipi 5 x 7 pikseldir, satır başına bir bayt. `setup_chip` her satırı çipin 4 bitlik piksellerine açar (harf 2.
renkte, koyu 1. rengin üstünde) ve her karakteri ASCII kodunun karosuna koyar: `'A'` 65. karodur.

### 2. Ekran

0-1. satırlar panel (SCORE, HIGH ve canlar), 2. satır üst duvar, 0. ve 31. sütunlar yan duvarlardır. Alan 3.
satırdan aşağı 1-30. sütunlardır; top ekranın altında kaybolur. Tuğlalar 5. harita satırından başlayan 5 sırada,
yan yana 15 tanedir. `clear_field` alanı tur başına 8 yazmalık açılmış bir döngüyle arka plan karosuyla doldurur,
sonra yan duvarları INC32 açıkken yazar; her yazma bir satır aşağı.

### 3. RAM'deki duvar

`wall[5][16]` her tuğlanın türünü tutar: yok, kırmızı, turuncu, yeşil, mavi, sert, çatlak, altın. Satırları 16
uzunluğundadır, böylece (satır, sütun) tuğlası bir kaydırmayla bulunur. `build_level` onu bir seviye için doldurur,
çizer ve ayakta kalan tuğlaları sayar. Bir tuğlanın türü aynı zamanda karosudur: k türünün karoları `128 + 2 (k - 1)`
ve ondan sonrakidir; böylece `draw_brick` iki harita girdisi yazar, giden bir tuğla için de iki arka plan karosu.

### 4. Top 1/16 piksellerle hareket eder

Topun konumu `bx, by` ve hızı `vx, vy` 1/16 piksel cinsindendir. Sprite `bx >> 4, by >> 4` konumunu gösterir; böylece
top her yöne her hızda gidebilir ve karede 2,5 piksellik bir hız onu sırayla 2 ve 3 piksel ilerletir.

`ball_step` topu önce X boyunca ilerletir ve ön kenarının ortasındaki piksele bakar: duvarı geçtiyse ya da bir
tuğlanın üstündeyse hareket geri alınır ve `vx` döner. Sonra aynısı Y boyunca, üst duvar, tuğlalar ve raketle. Her
seferinde tek eksene bakmak, topun hangi yöne döneceğini hiç geometri olmadan söyler.

`hit_brick` bir pikseli kaydırmalarla tuğlaya çevirir: satır `(y >> 3) - 5`, sütun `(x - 8) >> 4`. Sert tuğla çatlar;
diğerleri gider, puanını verir ve sesini çalar.

### 5. Raket

Raket yan yana 1-4. sprite'lardır. LEFT ya da RIGHT basılı tutulurken karede 4 piksel ilerler; onu hareket ettiren
bir kare yalnız dört X kelimesini yazar (Y, karolar ve ATTR raket ortaya çıktığında yazıldı).

Top raketten, değdiği parçaya göre seker: 4 piksellik 8 parça. `at >> 2`, `BOUNCE` tablosundan bir yön seçer;
ortada dik, uçlarda yatık. `BOUNCE` yönleri 16'lık bir hızla tutar; bir seviyenin başında `scale_bounce` onu
seviyenin hızıyla kaydırma ve toplamayla çarpar (`times`), böylece bir kare hiç çarpma yapmaz.

### 6. Bir kare

`next_frame` karenin zamanını çevrim sayacında bekler (135 çevrim), düğmeleri okur (`keys` basılı tutulanlar,
`pressed` bu karede yeni basılanlar) ve sesi bir nota ilerletir. Ardından oyun döngüsü raketi ve topu hareket
ettirir. Bir tuğla kırılıp skor yazıldığı için geç biten bir kare takvimi korur: sonraki kareler açığı kapatır.

### 7. Bölmesiz sayılar

SCORE ve HIGH, BCD olarak tutulur, 4 bitte bir ondalık hane. Toplama `bcd_add`'dir, bölmesiz birkaç komut; bir
haneyi çizmek `'0' + hane`dir. Skor konsolun onaltılık hanelerinde (OUT) de görünür; BCD orada ondalık görünür.
Seviye de LEVEL yazısı için BCD tutulur.

### 8. Ses

Bir ses, karede bir notalık bir nota listesidir (`0x10 | nota`, TONE yazmacının aldığı biçimde), 0 ile biter.
`play()` yalnız listeyi seçer; `next_frame` bir sonraki notayı çalar, böylece bir ses oyunu hiç bekletmez. Raket,
tuğla, çatlama, altın tuğla, başlangıç, kaçan top, yeni seviye, duraklatma ve oyun sonu için sesler vardır.

### 9. Başlık, canlar ve oyun sonu

Başlık adı, 1. seviyenin duvarını ve yardımı çizer ve A'yı bekler. Kaçan bir top bir cana mal olur: raket yanıp
söner ve üstünde yeni bir top bekler. Duvar temizlenince sonraki seviye çizilir, LEVEL bir saniye görünür ve top
atılmayı bekler. GAME OVER'da sprite'lar kaybolur, skor daha iyiyse HIGH onu alır ve A yeni bir oyun başlatır.

## Testler

`npm run test:rv32i-games` oyunu derlenmiş çekirdekte oynar (`colorBricks` işi). Başlığı, yeni bir oyunu, raketin
temposunu (her 135 çevrimde 4 piksel), topu atmayı, duraklatmayı ve raketi topun altında tutarak 20 puana ulaşan bir
sürücüyü denetler: duvardaki her değişiklik bir tuğlanın kırılması ya da sert bir tuğlanın çatlaması olmalı, skor da
giden tuğlaları izlemelidir. Ardından üç topu kaçırıp GAME OVER ve HIGH'a varır ve yeni bir oyun başlatır.
`FEW_BRICKS` ile yapılan bir derleme (seviye başına 3 tuğla, yalnız testler için) 2. seviyeye kadar oynanır; orada
top daha hızlı olmalıdır. İş resmi ve motorun çekirdeğin çip durumunu koruduğunu da denetler. `colorBricksImage` işi,
hazır devrenin ROM'unun örneğin şu anki derlenmiş hali olduğunu (`COLOR_BRICKS_IMAGE_UPDATE=1`,
`src/presets/rv32i/colorBricksImage.ts` dosyasını yeniden yazar) ve çarpma ya da bölme çağırmadığını denetler, sonra
hazır devreyi kendi ROM'undan oynatır. `npm run test:gui-perf colorBricks` oyunu masaüstü uygulamasında ölçer.
