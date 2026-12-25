# Sıfırdan el tipi tuğla oyunu kurmak

[English](brick-game.md)

Bu kılavuz, klasik tek renkli el tipi tuğla oyununu RV32I işlemcinin çevresine kurar. Bu tür cihazlarda sabit
10 x 20 noktalı bir ekran ve segmentli haneler bulunur. Her parça araç kutusundan yerleştirilebilir: işlemci IC'si,
ROM, RAM, ayırıcılar, kod çözücüler, kapılar, çoklayıcılar, yazmaçlar, bir sayaç, nokta matrisler, onaltılık haneler,
butonlar ve buzzer. Grafik yongası yoktur. Noktaları ve haneleri bellek eşlemeli G/Ç üzerinden işlemcinin kendisi
yazar. Buna rağmen oyun saniyede 30 kare çalışır.

Yapım altı adımdan oluşur. Her adımın hazır bir devresi (**Hazır Devreler > İşlemci > Tuğla Oyunu N/6**) ve onun
üzerinde çalışan bir C örneği (**Araçlar > C / C++ programı… > Örnekler > Tuğla N**) vardır. Her adım bir öncekine
parça ekler ve tek başına çalışır. Bir adımı kendiniz kurmak için önceki adımı açın ve bu adımda sayılanları ekleyin.
Çalışmanızı karşılaştırmak için adımın hazır devresini açın.

Bir programı yüklemek için adımın örneğini program penceresinde açın, **Derle ve yükle**'ye basın, sonra saati
çalıştırın.

## Cihaz

| Parça | Nedir | Adres |
| --- | --- | --- |
| FIELD | nokta matris, 10 sütun x 20 satır, "satır" giriş kipi, LCD panel | 0-19. yuvalar |
| NEXT | nokta matris, 4 x 4, satır girişi | 20-23. yuvalar |
| SCORE, HISCORE | her biri 6 onaltılık hane, 24 bitlik bir yazmaçla sürülür | 24, 25. yuvalar |
| LEVEL | 2 hane (8 bitlik yazmaç) | 26. yuva |
| LINES | 4 hane (16 bitlik yazmaç) | 27. yuva |
| SOUND | buzzer'ı süren 5 bitlik yazmaç: bit 4 = açık, bit 3:0 = nota | 28. yuva |
| KEYS | 6 buton: LEFT RIGHT ROTATE DOWN DROP START (bit 0-5) | 30. yuva (okunur) |
| TIMER | saat çevrimlerini sayan 32 bitlik sayaç | 31. yuva (okunur) |

### Bellek haritası

| Adres | Ne |
| --- | --- |
| `0x0000_0000` | ROM, 64 KB: program (IMEM) |
| `0x1000_0000` | RAM, 64 KB: değişkenler ve yığın (DMEM) |
| `0xF000_0000 + 4 n` | G/Ç yuvası `n`, `n` = 0..31 |

Devre yalnız gereken adres bitlerini çözer:

* **Bölge**: adres bitleri 31:28, 4'ten 16'ya bir **kod çözücüye** girer. Çıkış 1 "RAM", çıkış 15 "G/Ç" demektir.
* **Yuva**: adres bitleri 6:2, 5'ten 32'ye bir **kod çözücüye** girer. Etkinleştirme girişi *yazma VE G/Ç*
  sinyalidir. Her çıkış bir G/Ç yazmacının yazma izni olur.
* **Okuma**: yalnız KEYS ve TIMER okunabilir. Aralarında 2 girişli bir çoklayıcıda adres biti 2 seçer: çift yuva
  KEYS'i, tek yuva TIMER'ı verir. "G/Ç" bölge sinyaliyle sürülen ikinci bir çoklayıcı, işlemciye ya RAM'in sözcüğünü
  ya da bu G/Ç sözcüğünü verir. Bu kısmi kod çözmedir: diğer yuvalar da KEYS ya da TIMER olarak okunur. Program
  onları hiç okumadığı için bir şey bozulmaz.

### İşlemci IC'si

İşlemci IC'si tek çevrimli bir RV32I işlemcidir; "Kendi İşlemcini Kur" hazır devresindekiyle aynıdır. Pinleri:

* giriş: `clk`, `rst`, `iData` (`iAddr`'deki komut), `dRead` (`dAddr`'deki sözcük)
* çıkış: `iAddr` (PC), `dAddr`, `dWrite` (yazılacak veri), `we` (yazma sırasında 1), `byteMask`, `halt`

Veri yolunu görmek için IC'yi açın. "Kendi İşlemcini Kur" devresinde kurduğunuz bir işlemciyle de değiştirebilirsiniz.

### Her şey için tek saat

Saat parçasının kendi hızı **5 kHz**'dir; araç çubuğundaki saate uymaz. İşlemci, RAM, G/Ç yazmaçları ve TIMER hep
**işlemci saatini** alır: saat VE DEĞİL HALTED. HALTED, işlemcinin `halt` pininin (ECALL / EBREAK) kurduğu, RESET'in
sildiği 1 bitlik bir yazmaçtır. Bir komut bir saat çevrimi sürer, bu yüzden programlar zamanı çevrimle ölçer:
5000 çevrim bir saniyedir.

## 1. adım: işlemci ve bellek

Şu parçaları yerleştirin:

1. Bir **saat** (özniteliklerinden kendi hızını 5 kHz yapın) ve `RESET` etiketli bir **buton**.
2. `HALTED` etiketli 1 bitlik bir **yazmaç**. D'yi sabit 1'e, EN'i işlemcinin `halt` pinine, CLR'yi RESET'e bağlayın.
   Q'sunun DEĞİL'ini alın ve saatle bu DEĞİL'i VE kapısına verin: bu VE kapısı işlemci saatidir.
3. **İşlemci IC'si**. `clk`'yi işlemci saatine, `rst`'yi RESET'e bağlayın.
4. `IMEM` etiketli bir **ROM** (14 adres biti, 32 veri biti). Adresi `iAddr`'in 15:2 bitleridir: bu bitleri alan bir
   ayırıcı kullanın. Verisini `iData`'ya bağlayın.
5. `DMEM` etiketli bir **RAM** (14 adres biti, 32 veri biti, bayt izinleri, eşzamansız okuma). Adresi `dAddr`'in
   15:2 bitleri, veri girişi `dWrite`, bayt izinleri `byteMask`'ın dört biti, saati işlemci saatidir; OE 1'dir.
6. **Bölge kod çözücüsü**: bir ayırıcı `dAddr`'in 31:28 bitlerini 4'ten 16'ya bir kod çözücüye verir. Sonra
   `RAM yazma = we VE çıkış1` kapısını RAM'in WE'sine bağlayın ve `G/Ç yazma = we VE çıkış15` kapısını ekleyin.
7. LED satırı için 10 bitlik bir **yazmaç**. D'si `dWrite`'ın 9:0 bitleri, EN'i `G/Ç yazma`, saati işlemci saati,
   CLR'si RESET'tir. Q'sunu 10 sütun, 1 satır ve satır girişli bir **nokta matrise** bağlayın.
8. Bu adımda işlemci yalnız RAM'den okur, bu yüzden RAM'in veri çıkışını doğrudan `dRead`'e bağlayın.

Program (*Tuğla 1: LED Satırı* örneği) tek noktası yanan bir sözcük yazar, sayarak bekler, noktayı kaydırır ve
yeniden yazar:

```c
IO(0) = DOT(x);   /* 0xF000_0000'a yazma: G/Ç yazma sinyali yazmacı doldurur */
```

IMEM, DMEM, RESET, HALTED ve CPU etiketleri sayesinde program penceresi yükleyeceği belleği bulur, hata ayıklayıcı
da işlemciyi okur.

## 2. adım: oyun alanı

1. **Yuva kod çözücüsü**: bir ayırıcı `dAddr`'in 6:2 bitlerini, etkinleştirme girişi olan 5'ten 32'ye bir kod
   çözücüye verir. Etkinleştirme `G/Ç yazma`'dır. LED satırını ve onun yazmacını kaldırın.
2. 10 bitlik **20 yazmaç** ekleyin: `ROW 0` ... `ROW 19`. y. yazmaç `dWrite`'ın 9:0 bitlerini alır, EN'i kod
   çözücünün y. çıkışıdır, işlemci saatini ve RESET'i kullanır.
3. **FIELD**'ı ekleyin: 10 sütun, 20 satır ve satır girişli bir nokta matris. `r y` girişi y. yazmacın Q'sunu alır.
   Bir satır sözcüğünde bit 9 en soldaki noktadır.

Her satırın kendi yazmacı olduğu için **tek bir yazma 10 noktalık bütün bir satırı günceller**. Oyunu hızlı yapan
budur. Hareket eden bir parça en çok 5 satırı değiştirir, yani en çok 5 yazma yapılır. Program her satırın bir
kopyasını RAM'de tutar (`shown[]`) ve yalnız değişen satırları yazar. *Tuğla 2: Düşen Parça* örneği üst üste yığılan
T parçaları düşürür.

## 3. adım: butonlar ve zaman

1. Altı **buton** ekleyin: LEFT, RIGHT, ROTATE, DOWN, DROP ve START. Bunları bir ayırıcıyla 6 bitlik bir yolda
   birleştirin; LEFT bit 0 olsun. Bir **bit genişletici** (sıfırla) yolu 32 bite çıkarır: bu KEYS sözcüğüdür.
2. `TIMER` etiketli 32 bitlik bir **sayaç** ekleyin. Saati işlemci saati, CLR'si RESET'tir; sayma 1, yukarı 1,
   yükleme 0'dır.
3. **Okuma yolunu** ekleyin. Seçicisi `dAddr` biti 2 olan bir çoklayıcı KEYS (0) ya da TIMER (1) seçer. Seçicisi
   "G/Ç" bölge çıkışı olan ikinci bir çoklayıcı RAM'in verisini (0) ya da ilk çoklayıcıyı (1) seçer ve `dRead`'i
   besler.

Artık program gerçek zamanı bekleyebilir. `brick.h`'deki `wait_frame`, TIMER sıradaki karenin başlangıcına ulaşana
kadar bekler, sonra bu başlangıcı bir kare ileri alır:

```c
static inline void wait_frame(unsigned int *next, unsigned int period) {
  unsigned int now = TIMER;
  if ((int)(now - *next) > 0) *next = now; /* gecikti: şimdiden başla, açığı kapatma */
  while ((int)(TIMER - *next) < 0) { }
  *next += period;
}
```

*Tuğla 3: Parçayı Oynat* örneği: her kare KEYS'i bir kez okur, bloğu oynatır ve değişen satırları yeniden çizer.

## 4. adım: skor haneleri

Yuva kod çözücüsüne dört yazmaç ekleyin: SCORE (24. yuva, 24 bit), HISCORE (25, 24 bit), LEVEL (26, 8 bit) ve LINES
(27, 16 bit). Her yazmacın D'si `dWrite`'ın alt bitlerini alır. Bir ayırıcı Q'yu 4 bitlik gruplara böler ve her grup
bir **onaltılık haneyi** sürer.

Program sayıları **BCD** olarak tutar: her 4 bitte bir ondalık hane, yani `0x1234` ekranda 1234 görünür. İşlemcinin
bölme komutu yoktur. İkili bir sayıyı ondalığa çevirmek yavaş bir yazılım bölmesi gerektirir, bu yüzden program
doğrudan BCD olarak toplar. `brick.h`'deki `bcd_add` her haneye 6 ekler, toplar, sonra elde taşımayan hanelerden
6'yı geri alır. Bu birkaç komut sürer. *Tuğla 4: BCD Sayaçlar* örneği.

## 5. adım: ses

5 bitlik bir SOUND yazmacı (28. yuva) ekleyin. Q'sunu ayırın: bit 0-3 **buzzer**'ın N0-N3 nota girişlerine, bit 4
etkinleştirme girişine gider. Notalar 0 (C4) ile 14 (C6) arasındadır. *Tuğla 5: Düğme Notaları* örneği. Oyun her
karede bir nota çalar, böylece bir ses oyunu hiç bekletmez.

## 6. adım: tam oyun

**NEXT** matrisini ekleyin: 4 x 4 satır girişli bir matris ve 20-23. yuvalarda 4 bitlik dört yazmaç.
*Tuğla 6: Tuğla Oyunu* örneğini yükleyin.

### Kontroller

* **START**: oyunu başlatır. Başlık ekranında önce LEFT ve RIGHT ile başlangıç seviyesi (1-10) seçilir. Oyun
  sırasında START oyunu duraklatır ve NEXT "P" gösterir; devam etmek için yeniden START'a basın.
* **LEFT / RIGHT**: parçayı kaydırır. Buton basılı tutulursa hareket 8 kare sonra tekrarlar, sonra her 3 karede bir.
* **ROTATE**: parçayı saat yönünde döndürür.
* **DOWN**: parçayı bir satır indirir. Basılı tutulursa 6 kare sonra her karede bir satır düşer (saniyede 30 satır).
* **DROP**: parçayı hemen bırakır.

### Kurallar

* 7 parça vardır ve rastgele gelir. Sıradaki parça NEXT'te görünür.
* Duvar itmesi yoktur: sığmayan bir dönüş yapılmaz, eski el cihazlarındaki gibi.
* Dolan satırlar 3 kez yanıp söner ve silinir. Bir seferde silinen satırların puanı 1 satır için 40, 2 için 100,
  3 için 300, 4 için 1200'dür; bu puan seviyeyle çarpılır.
* Silinen her 10 satırda seviye bir artar, en çok 15'e kadar. İki düşüş arasındaki kare sayısı:

  | Seviye | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | satır başına kare | 27 | 24 | 21 | 18 | 15 | 12 | 10 | 8 | 6 | 5 | 4 | 4 | 3 | 3 | 2 |
  | satır başına saniye | 0,90 | 0,80 | 0,70 | 0,60 | 0,50 | 0,40 | 0,33 | 0,27 | 0,20 | 0,17 | 0,13 | 0,13 | 0,10 | 0,10 | 0,07 |

* Yeni gelen parça sığmazsa oyun biter. Alan önce aşağıdan yukarı dolar, sonra yukarıdan aşağı boşalır. HISCORE en
  iyi skoru RESET'e kadar tutar.
* Sesler: kaydırmada bir tık, dönüşte daha ince bir tık, parça yerleşince pes bir bip, satır silinince yükselen bir
  dizi (4 satırda daha uzun), yeni seviyede bir fanfar, başlangıçta bir ezgi ve GAME OVER'da inen bir ezgi.

### Oyun döngüsü ve zamanlama

Bir kare **166 çevrimdir**: 5000 Hz / 30 = saniyede 30 kare. Program her karede şunları yapar:

1. TIMER üzerinden karenin başlangıcını bekler (`wait_frame`);
2. KEYS'i bir kez okur ve hangi butonlara yeni basıldığını bulur;
3. çalan sesin sıradaki notasını çalar;
4. bir buton istiyorsa ve parça oraya sığıyorsa parçayı kaydırır ya da döndürür;
5. sıradaki düşüşe kalan kareyi sayar (`FALL_FRAMES[level]`; DOWN'a basınca hemen bir satır, basılı tutulursa `DOWN_DELAY` sonra her kare);
6. **yalnız değişen satırları** yazar: bir satırın istenen sözcüğü yerleşmiş noktalar VEYA parçanın o satırdaki
   noktalarıdır, ve program onu yalnız `shown[y]`'den farklıysa yazar.

Alan RAM'de satır başına bir sözcük olarak tutulur, tıpkı 20 satır yazmacı gibi. Bu sayede çarpışma testi
(`field[y] & piece_row`) ve çizim ucuz kalır: hareketli bir kare 166 komutun epey altında kalır. Testler bunu
doğrular: 5 kHz'de 1. seviyede butonlara basılırken bile tam 27 x 166 = 4482 çevrimde bir satır düşer.

Oyunun hızı uygulamanın ne kadar hızlı çalıştığından değil, TIMER'dan gelir. Uygulama 5 kHz saate ulaşınca oyun
saniyede 30 kare çalışır. Ulaşamazsa her kare yine çalışır ve oyun yalnızca yavaşlar; hiçbir şey atlanmaz. Geç biten
bir kare, açığı kapatmaya çalışmadan sıradakini hemen başlatır.

Satır silmek ve bütün alanı yeniden çizmek bir kareden uzun sürer, ama bu yanıp sönme sırasında olduğu için fark
edilmez.

## Kendi programınız

* `brick.h`'yi ve bulunduğunuz adımın örneğini kopyalayın. `FIELD_ROW(y)`'ye, `SCORE`'a ve diğer yazmaçlara yazın;
  `KEYS` ve `TIMER`'ı okuyun.
* `main` hiç dönmemelidir: dönerse çıkış kodu `0xF000_0010`'a yazılır, o da alanın 4. satırıdır.
* Ekranda görünenin bir kopyasını tutun ve yalnız değişiklikleri yazın. Değişen satır başına tek yazma, bir oyunu
  5 kHz'de akıcı tutar.
