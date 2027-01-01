# Kendi çevre birimini kur ve RV32I işlemciye bağla

[English](expansion-bus.md)

RV32I işlemci şablonunda, RV32I Oyun Konsolu'nda ve RV32I Genişleme Yolu Örneği'nde bir **genişleme yolu** var. MMIO
adres alanının bir bölümü bir konnektöre çıkarılmıştır. Böylece kendi tasarladığın bir yonga (kapılardan, standart
parçalardan, özel entegrelerinden biri olarak ya da HDL ile) bir C programı tarafından okunup yazılabilir. Hazır
yongalar (ekran, 3D GPU, terminal) birer örnektir. Kendi yongalarını bu yolla eklersin.

## 1. Adres haritası

| Adres | Ne |
| --- | --- |
| `0xF000_0000` - `0xF000_0FFF` | Hazır MMIO yazmaçları (OUT, TTY, SWITCHES, CYCLES, EXIT ve oyun konsolunun VIDEO, INPUT / TONE, CLEAR, G3D yazmaçları). Adres bit 12 = 0. |
| `0xF000_1000` - `0xF000_1FFF` | Genişleme penceresi. Adres bit 12 = 1. |

Pencere, her biri bir yonga seçimine (chip select) karşılık gelen sekiz **yuvaya** bölünmüştür:

| Yuva | Yonga seçimi | Taban adres | Yazmaçlar |
| --- | --- | --- | --- |
| 0 | `EXP_CS0` | `0xF000_1000` | 128 kelime: `+0x000` - `+0x1FC` |
| 1 | `EXP_CS1` | `0xF000_1200` | 128 kelime |
| n | `EXP_CSn` | `0xF000_1000 + 0x200 * n` | 128 kelime |
| 7 | `EXP_CS7` | `0xF000_1E00` | 128 kelime |

Adres bit 27:13 çözülmez, bu yüzden pencere orada tekrarlanır. Yukarıdaki adresleri kullan.

Hazır yazmaçlar 32 kelimedir: n = 0 - 31 için `0xF000_0000` + 4 n (`+0x00` - `+0x7C`). BUS'ın `MMIOREG` çıkışı adres
bit 6:2'dir. 5'ten 32'ye bir kod çözücü (`MMIO write`) her yazmaca yazma darbesini, 32 girişli bir çoklayıcı
(`MMIO read`) da yüklemesini verir. Şablon 0 - 4 numaralı yazmaçları, oyun konsolu 5 - 7'yi kullanır. 8 - 31 boştur:
üst sayfaya kendi yazmacını koyup `MMIO write`'ın n numaralı çıkışına ve `MMIO read`'in n numaralı girişine
bağlayabilirsin. `MMIO read`'in başka hiçbir şeyin sürmediği her girişi tek bir sabit 0'a (`free: 0`) bağlıdır, yani
boş bir yazmaçtan yükleme 0 okur: yazmacını n numaralı girişe bağlamadan önce o girişteki bu teli sil. Hazır yazmaçlar
`0xF000_0FFF`'e kadar her 128 baytta bir tekrarlanır.

## 2. Devredeki adres çözücü

Hepsi üst sayfada, MMIO yazmaçlarının sağında açıkça görünür:

1. Bir ayırıcı (splitter) veri adresinden üç alan alır: bit 8:2 (yuva içindeki yazmaç), bit 11:9 (yuva) ve bit 12
   (pencere).
2. `expansion window` = BUS'ın `MMIOSEL` çıkışı VE bit 12. `MMIOSEL`, adres bit 31:28 `F` olduğunda 1'dir.
3. `EXP write` = pencere VE `MEMW` (komut çözücünün saklama sinyali) VE `RUN`. `EXP read` = pencere VE `MEMR`
   VE `RUN`.
4. Bir 3'ten 8'e kod çözücü yuva numarasını `EXP_CS0` - `EXP_CS7` sinyallerine çevirir. Yetki girişi `EXP write`
   VEYA `EXP read` olduğu için bir yonga seçimi yalnız gerçek bir yükleme ya da saklama sırasında 1 olur. Pencere
   adresine benzeyen bir ALU sonucu hiçbir yuvayı seçmez.
5. Hazır yazmaçların yazma darbesi `MMIOWE` VE bit 12'nin DEĞİLİ'dir (girişi ters çevrilmiş kapı,
   `MMIO write, not EXP`). Bu yüzden pencereye yapılan bir saklama OUT, TTY ya da EXIT'e hiç ulaşmaz.
6. Bir yüklemede `expansion read` çoklayıcısı `EXP_Q<yuva>` sinyalini seçer. `MMIO / EXP` çoklayıcısı da bit 12'ye
   göre bununla hazır yazmaçlar arasında seçim yapar.

## 3. Konnektör

Konnektör, devrenin sağ kenarındaki bir tünel sütunudur. Bir tünel, aynı adı taşıyan bütün tünellerle birleşir. Bu
yüzden sayfanın bir ucundan öbür ucuna tel çekmen gerekmez. Çevre biriminin yanına bir tünel koy, ona konnektör adını
ver ve bağla.

| Tünel | Genişlik | Yön | Anlamı |
| --- | --- | --- | --- |
| `EXP_CLK` | 1 | çevre birimine | İşlemci saati. Yazmaçlarını bunun yükselen kenarında yaz. |
| `EXP_RST` | 1 | çevre birimine | RESET düğmesi. |
| `EXP_A` | 7 | çevre birimine | Yuva içindeki kelime yazmacı (adres bit 8:2). |
| `EXP_WD` | 32 | çevre birimine | Saklama verisi, adresin bayt şeridine kaydırılmış hâlde (RAM'e gittiği gibi). |
| `EXP_BE` | 4 | çevre birimine | Saklamanın bayt yetkileri: SW için `1111`, SH için `0011` / `1100`, SB için tek bit. |
| `EXP_WR` | 1 | çevre birimine | Bu çevrimde pencereye bir saklama yapılıyor. |
| `EXP_RD` | 1 | çevre birimine | Bu çevrimde pencereden bir yükleme yapılıyor. |
| `EXP_CS0` - `EXP_CS7` | birer bit | çevre birimine | Erişilen yuva. Yalnız o yuvaya bir yükleme ya da saklama sırasında 1'dir. |
| `EXP_Q0` - `EXP_Q7` | 32'şer bit | çevre biriminden | n. yuvanın bir yüklemeye verdiği kelime. |

**Boş yuvalar 0 okur.** Konnektördeki her `EXP_Qn` tüneline bir `0` sabiti bağlıdır. Çevre birimin `EXP_Qn`'yi
sürdüğünde **o sabiti sil**. Silmezsen ağda iki sürücü çakışır ve yükleme bir hata değeri okur.

### Zamanlama kuralları

- **Yazma eşzamanlıdır.** Bir yazmacı `EXP_CSn` VE `EXP_WR` 1 iken `EXP_CLK`'nin yükselen kenarında yaz: bu VE'yi
  yazmacın yetki girişine, `EXP_CLK`'yi saat girişine bağla. Çözücü çevrim içinde yerine oturur ve oturana kadar
  sıçrama (glitch) yapabilir. Bu yüzden yonga seçimini saat ya da eşzamansız kurma / sıfırlama girişi olarak kullanma.
- **Okuma kombinezonseldir.** Bir yükleme `EXP_Qn`'yi aynı çevrimde okur. Çevre birimi `EXP_Qn`'yi her zaman
  sürebilir (örneğin `EXP_A` ile seçilen bir çoklayıcıyla), çünkü işlemci ona yalnız n. yuvadan yükleme yaparken
  bakar.
- **Yan etkili okumalar** (bir FIFO'dan çekme, bir bayrağı temizleme), `EXP_CSn` VE `EXP_RD` 1 iken saat kenarında
  yapılır. Böylece işlemci eski değeri almış olur.
- Bir yükleme ya da saklama bir saat çevrimi sürer. Bekleme durumu yoktur.

## 4. C tarafı

`lds.h` genişleme yolu yardımcılarını içerir:

```c
#define EXP_BASE 0xF0001000u
#define EXP_SLOTS 8
#define EXP_SLOT_SIZE 0x200u
#define EXP_CS(n)     /* n. yuvanın taban adresi */
#define EXP_REG(n, r) /* n. yuvanın r. kelime yazmacı, bir değişken gibi */
void expansion_write(unsigned int slot, unsigned int reg, unsigned int value);
unsigned int expansion_read(unsigned int slot, unsigned int reg);
```

Yazmaçlarına ad ver:

```c
#include "lds.h"
#define MY_LEDS  EXP_REG(0, 0)
#define MY_TIMER EXP_REG(0, 1)

MY_LEDS = 0x0F;               /* bir SW: EXP_CS0 = EXP_WR = 1, EXP_A = 0, EXP_WD = 0x0F */
unsigned int t = MY_TIMER;    /* bir LW: EXP_CS0 = EXP_RD = 1, EXP_A = 1, EXP_Q0 okunur */
```

32 bitlik erişimler kullan. `EXP_BE`, bir çevre biriminin SB / SH desteklemesine izin verir, ama bir yükleme
`EXP_Qn`'den her zaman bütün kelimeyi okur. Baytı ya da yarım kelimeyi işlemcinin yükleme birimi seçer.

## 5. Örnek: LED + Sayaç

Hazır örnek devreleri aç (İşlemciler kategorisi) ve **RV32I Genişleme Yolu Örneği**'ni yükle. 0. yuvada yalnız standart
parçalardan yapılmış **EXP DEMO** IC'si (*Genişleme Örneği: LED + Sayaç*) bulunur:

| Yazmaç | Adres | Yazma | Okuma |
| --- | --- | --- | --- |
| LEDS | `0xF000_1000` | bit 7:0 8 bitlik bir yazmaca girer, `EXP LEDS` LED çubuğunda görünür | yazmaç |
| TIMER | `0xF000_1004` | 8 bitlik sayacı bit 7:0 ile yükler | her saat çevriminde bir artan sayaç |

İçinde (açmak için IC'ye çift tıkla):

- bir ayırıcı `A[0]`'ı (yazmaç numarası) ve `WD[7:0]`'ı alır
- `write` = `CS` VE `WR`; `LEDS write` = write VE `A[0]`'ın DEĞİLİ; `TIMER write` = write VE `A[0]`
- `LEDS` yazmacı (8 bit, yetki = LEDS write) ve `TIMER` sayacı (8 bit, yükle = TIMER write, say = 1)
- `A[0]` ile seçilen 2'den 1'e bir çoklayıcı yüklemenin ne okuyacağını seçer, bir bit genişletici onu 32 bitlik
  `Q`'ya genişletir

`EXP_A`'nın diğer bitleri çözülmez, bu yüzden iki yazmaç yuva boyunca tekrarlanır. Gerçek bir tasarım onları ya çözer
ya da bunu belgeler.

**C / C++ programı** penceresini aç, **Genişleme Yolu** örneğini seç, derle ve yükle. Örnek, LED'lerde iki kez kayan
ışık yakar (her değer çevre biriminden geri okunup OUT'ta gösterilir), sayaçla 100 çevrimi ölçer, boş 1. yuvanın 0
okuduğunu gösterir ve LED'lerde `A5` bırakır.

## 6. Kendininkini adım adım kur

Bu bölüm aynı LED + Sayaç çevre birimini sıfırdan kurar. Sonra onu neye ihtiyacın varsa ona dönüştür.

### Adım 1: kendi tuvalinde tasarla

Yeni bir sayfa (ya da boş bir devre) aç. Paketleyici **giriş parçalarını** (anahtar, saat, düğme) IC'nin giriş
bacaklarına, **çıkış parçalarını** (LED, prob) çıkış bacaklarına çevirir. Her bacağın adı parçanın **etiketidir**.
Şunları yerleştir:

| Parça | Etiket | Genişlik |
| --- | --- | --- |
| Anahtar | `CLK` | 1 |
| Anahtar | `RST` | 1 |
| Anahtar | `CS` | 1 |
| Anahtar | `WR` | 1 |
| Anahtar | `A` | 7 |
| Anahtar | `WD` | 32 |
| LED | `Q` | 32 |
| LED | `LEDS` | 8 |

`CLK` için Saat parçası değil anahtar kullan. Böylece IC'yi dışarıdan işlemcinin saati sürer. Bacaklar parçaların
tuvaldeki sırasıyla çıkar (yukarıdan aşağı, sonra soldan sağa).

### Adım 2: mantık

1. `A` üzerinde bir ayırıcı: bit 0'ı `reg` olarak al. `WD` üzerinde bir ayırıcı: bit 7:0'ı `data` olarak al.
2. VE kapısı: `CS`, `WR` -> `write`.
3. İkinci girişi ters çevrilmiş VE kapısı: `write`, `reg` -> `LEDS write`. Düz bir VE kapısı: `write`, `reg` ->
   `TIMER write`.
4. 8 bitlik yazmaç: D = `data`, saat = `CLK`, temizle = `RST`, yetki = `LEDS write`. Q'su `LEDS` çıkışına gider.
5. 8 bitlik sayaç: D = `data`, saat = `CLK`, temizle = `RST`, yükle = `TIMER write`, say = sabit 1,
   yukarı/aşağı = sabit 1.
6. 1 seçme bitli, 8 bit genişliğinde çoklayıcı: seçme = `reg`, giriş 0 = yazmacın Q'su, giriş 1 = sayacın Q'su.
7. 8'den 32 bite sıfırla genişleten bit genişletici: çoklayıcıdan `Q` çıkışına.

Önce tek başına dene: anahtarları değiştir, `CLK`'ye darbe ver ve `Q`'yu izle.

### Adım 3: IC olarak paketle

Araç çubuğunda **IC Paketle**'ye tıkla. Önizlemede `CLK, RST, CS, WR, A, WD` girişleri ile `Q, LEDS` çıkışlarının
olduğunu kontrol et. Bir ad ver (örneğin `MY_PERIPHERAL`) ve **Kütüphaneye Kaydet**'i seç. Artık sol paneldeki
**Özel Entegrelerim** altında görünür. Tasarımı kendi sayfasına koyup o sayfayı bir IC olarak da yerleştirebilirsin.

### Adım 4: işlemciye bağla

1. RV32I şablonunu (ya da oyun konsolunu) aç ve IC'ni **Özel Entegrelerim**'den konnektörün sağına yerleştir.
2. Yanına tüneller koy ve onları `EXP_CLK`, `EXP_RST`, `EXP_CS0`, `EXP_WR`, `EXP_A`, `EXP_WD` diye adlandır. Bunları
   `CLK`, `RST`, `CS`, `WR`, `A`, `WD` bacaklarına bağla. Başka bir yuva için `EXP_CS3` ile `EXP_Q3` gibi adlar kullan.
3. Bir `EXP_Q0` tüneli koy ve IC'nin `Q` çıkışını ona bağla.
4. Konnektörde **`EXP_Q0` üzerindeki `0` sabitini sil**.
5. `LEDS`'i bir LED çubuğuna bağla (8 bölüm, tek geniş giriş).

### Adım 5: C'den sür

4. bölümdeki programı kullan ya da **Genişleme Yolu** örneğini yükle. Çevre birimi `n`. yuvadaysa
`EXP_REG(0, ...)` yerine `EXP_REG(n, ...)` yaz.

## 7. Çalışmazsa kontrol listesi

- **Yükleme tanımsız ya da hatalı bitler okuyor:** o `EXP_Qn` üzerindeki `0` sabiti hâlâ duruyor, ya da sabit
  silinmiş ama `EXP_Qn`'yi hiçbir şey sürmüyor, ya da `Q` yanlış genişlikte (32 bit olmalı).
- **Yazmalar bir şey yapmıyor:** tünel adlarını kontrol et (`EXP_CS0`, `EXP CS0` değil). Yazmacın yetki girişi
  yalnız `CS` değil, `CS VE WR` olmalı.
- **Bir yazma iki kez ya da rastgele oluyor:** bir yonga seçimi saat olarak kullanılıyor. Saat olarak `EXP_CLK`'yi
  kullan, yonga seçimini yalnız yetki girişinde kullan.
- **Yanlış yazmaç:** `EXP_A` *kelime* numarasıdır. `+4` bayt kayması `EXP_A = 1` demektir.

`tests/rv32i-games` içindeki testler (`expansion` işi) bu örneği üç biçimde çalıştırır: çevre birimi hazır devrenin
IC'sinde, üst sayfada düz parçalar olarak ve **IC Paketle** düğmesinin kullandığı aynı fonksiyonla paketlenmiş bir IC
olarak. Üçü de derlenmiş çekirdekte aynı sonucu verir, motor da hazır devre için çekirdeğin sonucunu verir.

## 8. Yerleşik çipleri bağlamak

Yerleşik UART, VGA metin denetleyicisi ve karo ve sprite grafik işlemcisi de kendi çevre birimin gibi bağlanır:
konnektörün adlarını taşıyan tüneller, üst sayfada birkaç kapı, ayırıcı ve genişletici; gizli hiçbir şey yok. Her
birinin, C örneği ROM'da derlenmiş olarak açılan bir hazır devresi (İşlemciler kategorisi) ve `toolchain/rv32i` içinde bir
başlık dosyası var. Üçü farklı yuvaları kullanır; hepsi aynı işlemciyi paylaşabilir: **RV32I Konsol + Tüm Çipler**
hazır devresinde üçü birden oyun konsolundadır, her biri kendi hazır devresindeki gibi bağlanmıştır.

| Hazır devre | Taban | Yuvalar | Başlık | Örnek |
| --- | --- | --- | --- | --- |
| **RV32I + UART Terminal** (şablon) | `0xF000_1000` | 0 | `uart.h` | Seri Terminal |
| **RV32I + Karo ve Sprite** (oyun konsolu) | `0xF000_1400` | 2 | `tilesprite.h` | Karo ve Sprite |
| **RV32I + VGA Metin** (oyun konsolu) | `0xF000_1800` | 4-7 | `vga_text.h` | VGA Metin |
| **RV32I Konsol + Tüm Çipler** (oyun konsolu) | üçü de | 0, 2, 4-7 | üçü de | Tüm Çipler |

### UART + Terminal (yuva 0)

| Yazmaç | Adres | Yazma | Okuma |
| --- | --- | --- | --- |
| DATA | `0xF000_1000` | bit 7:0 TX FIFO'ya girer | alınan en eski bayt; okuma onu RX FIFO'dan da çıkarır |
| STATUS | `0xF000_1004` | bir şey yapmaz | bit 0 RXAV, bit 1 TXRDY, bit 2 TXBUSY, bit 3 OVR, bit 4 FERR |

Yapıştırıcı mantık:

- bir ayırıcı `EXP_A[0]`'ı (yazmaç: 0 DATA, 1 STATUS) ve `EXP_WD[7:0]`'ı (gönderilecek bayt) alır
- `UART WR` = `EXP_CS0` VE `EXP_WR` VE DEĞİL `A[0]`: DATA'ya yazma, baytı saat kenarında TX FIFO'ya koyar
- `UART RD` = `EXP_CS0` VE `EXP_RD` VE DEĞİL `A[0]`: DATA okuması, okumayı bitiren saat kenarında RX FIFO'dan bir
  bayt çeker. İşlemci `DOUT`'u aynı çevrimde, kenardan önce alır; yani çekilen baytı okur (3. bölümdeki yan etkili
  okuma kuralı)
- durum bitleri bir bayta birleştirilir (`RXAV, TXRDY, TXBUSY, OVR, FERR, 0, 0, 0`, en düşük bit önce), `A[0]`'daki
  bir çoğullayıcı `DOUT`'u ya da bu baytı seçer, bir bit genişletici onu 32 bite genişletip `EXP_Q0`'a verir (oradaki
  sabit 0 kaldırıldı)
- UART'ın `CLK` ve `RST` girişleri `EXP_CLK` ve `EXP_RST`; `TX` / `RX` hatlarında seri kipte bir Terminal parçası
  var, ikisi de bit başına 4 saat çevrimi

Yalnız `A[0]` çözülür; iki yazmaç yuva boyunca tekrar eder.

`uart.h` (`lds.h`'den önce ya da tek başına ekle):

```c
void uart_putc(int c);          /* TX FIFO doluysa bekler */
int  uart_getc(void);           /* bir bayt gelene kadar bekler */
int  uart_poll(void);           /* bir bayt, yoksa hemen -1 */
void uart_flush(void);          /* son bit çıkana kadar bekler */
void uart_puts(const char *s);
int  uart_gets(char *buf, int size); /* yankılı, Backspace'li bir satır; Enter bitirir */
int  getchar(void);             /* UART; CR '\n' olarak döner */
```

`uart.h` önce eklendiğinde `putchar` ve onun üzerine kurulu her şey (`puts`, `print`, `print_int`, `print_hex` ve
`printf`) TTY yerine UART'a gider. `printf` her program için `lds.h`'de (aksi halde TTY'ye yazar): `%d %i %u %x %X %c
%s %p %%`, alan genişliği ve `-` / `0` bayrakları; kayan nokta yok. Biçimleyicisi `lds-rt.c` içindeki `lds_vprintf`'tir
ve yalnız bir program onu kullanırsa bağlanır (yaklaşık 2 KB kod).

**Seri Terminal** örneği bir selam yazar ve küçük bir komut satırı çalıştırır (`help`, `echo`, `add`, `hex`, `out`,
`sw`, `cycles`, `quit`). Terminal'in ekranına tıklayıp yaz ya da penceresi için çift tıkla.

### VGA metin denetleyicisi (yuva 4-7)

Çipin bir yuvadan fazla yere ihtiyacı var: 20 x 15 ekranda 300 hücre, bir yuvada 128 kelime yazmacı var. 4, 5 ve 6
numaralı yuvalar adres haritasında yan yanadır; `i` hücresi `0xF000_1800 + 4 * i` adresindedir, 7. yuvada yazmaçlar
durur:

| Adres | Ne |
| --- | --- |
| `0xF000_1800` + 4 * i | i hücresi (satır * 20 + sütun): bit 7:0 karakter, 11:8 ön plan, 15:12 arka plan rengi |
| `0xF000_1E00` | CURSOR: imlecin durduğu hücre |
| `0xF000_1E04` | STYLE: bit 0 görünür, bit 1 yanıp söner, bit 2 blok |
| `0xF000_1E08` | START: sol üstteki hücre (donanım kaydırması) |
| `0xF000_1E0C` | FILL: kelimeyi bir anda bütün hücrelere yazar |

Yapıştırıcı mantık:

- hücre numarası adres bitleri 10:2'dir: `EXP_A` (bit 8:2) ve yuvanın düşük iki biti. 4, 5 ve 6 numaralı yuvalar için
  bu iki bit `EXP_CS5` ve `EXP_CS6`'dır (00, 01, 10); bir ayırıcı `ADDR` = `CS6 CS5 EXP_A` (9 bit) birleştirir
- `RS` (çipin yazmaç seçimi) = `EXP_CS7`; 7. yuvada `ADDR` = `EXP_A` yazmacı seçer
- `WE` = (`CS4` VEYA `CS5` VEYA `CS6` VEYA `CS7`) VE `EXP_WR`; `DATA` = `EXP_WD[15:0]`
- çip okunamaz; `EXP_Q4` - `EXP_Q7` sabit 0'larını korur

**Saat.** Bir VGA görüntüsü piksel başına bir saat ister. İşlemci, VGA zamanlama üreteci, metin denetleyicisinin
piksel hattı ve VGA monitör hepsi `EXP_CLK` ile çalışır: işlemci saati piksel saatidir. 20 x 15 düzeni en küçük metin
ekranıdır; 160 x 120 öğretim kipini doldurur, kare başına 200 x 132 = 26.400 saat. Monitör saniyede saat hızı / 26.400
kare gösterir: devre 1 MHz'e ulaşsaydı yaklaşık 38. Tuvalde saniyede birkaç bin saat çevrimine ulaşır (aşağıdaki hız
notuna bak); bu yüzden monitör bir kareyi yaklaşık on saniyede çizer ve taramanın görüntüyü boyadığını izlersin; ilk
karelerden sonra kilitlenir. Metin denetleyicisinin kendi ekranı hücreleri olduğu gibi gösterir, programın yazdığı
metin orada hemen görünür. Örnekteki sayaç da bu yüzden her 2.000 çevrimde bir ilerler. Gerçek bir monitör bu kipe kilitlenmez (satır hızı VGA'nın 31,5 kHz'inin çok altındadır); VGA monitör
parçası kilitlenir.

`vga_text.h`:

```c
void vga_put(unsigned x, unsigned y, int ch, unsigned fg, unsigned bg);
unsigned vga_print(unsigned x, unsigned y, const char *s, unsigned fg, unsigned bg);
unsigned vga_print_uint(unsigned x, unsigned y, unsigned value, unsigned width, unsigned fg, unsigned bg);
void vga_clear(unsigned fg, unsigned bg);         /* FILL: tek yazma */
void vga_clear_row(unsigned y, unsigned fg, unsigned bg);
void vga_scroll(unsigned fg, unsigned bg);        /* START bir satır ilerler, yeni alt satır temizlenir */
void vga_cursor(unsigned x, unsigned y);
void vga_cursor_style(unsigned style);            /* VGA_CURSOR_SHOWN | VGA_CURSOR_BLINK | VGA_CURSOR_BLOCK */
/* VGA_CELL(i), VGA_CURSOR, VGA_STYLE, VGA_START, VGA_FILL, VGA_CELL_WORD(ch, fg, bg), VGA_BLACK ... VGA_WHITE */
```

`x` ve `y`, kaydırma ne olursa olsun ekran konumlarıdır. **VGA Metin** örneği bir başlık, bir sayaç, anahtarları ikili
olarak ve bir menü gösterir (UP / DOWN seçer, A seçimi çalıştırır).

### Karo ve sprite grafik işlemcisi (yuva 2)

Çipin 13 bitlik bir kelime adresi var; bir yuva 7 bit verir. Yapıştırıcı `EXP_A`'yı sıfırlarla genişletir; 2. yuva
çipin `0x00` - `0x7F` kelimelerine ulaşır, bunlar yazmaçlarını tutar (`0x00` - `0x0F`: CTRL, STATUS, SCROLL_X,
SCROLL_Y, VADDR, VDATA, LINE, FRAME, ID; gerisi 0 okunur). Görüntü belleğine (paletler, sprite'lar, karo haritası,
desenler) VADDR / VDATA üzerinden ulaşılır: VADDR'a bir adres yaz, sonra VDATA'ya her yazma oraya bir kelime yazar ve
VADDR'ı ilerletir. Konsol işlemcileri görüntü çipleriyle böyle konuşur: büyük bir pencere yerine birkaç kapı.

| Yazmaç | Adres |
| --- | --- |
| CTRL, STATUS, SCROLL_X, SCROLL_Y | `0xF000_1400`, `+4`, `+8`, `+C` |
| VADDR, VDATA, LINE, FRAME | `+10`, `+14`, `+18`, `+1C` |
| ID | `+3C` |

Yapıştırıcı mantık:

- bir bit genişletici: `ADDR` = sıfırlarla 13 bite genişletilmiş `EXP_A`
- `WE` = `EXP_CS2` VE `EXP_WR`; `DIN` = `EXP_WD[15:0]`
- `RE` = sabit 1: bu çipte okumaların yan etkisi yok; `DOUT` yolu her zaman sürebilir
- bir bit genişletici `DOUT`'u 32 bite genişletip `EXP_Q2`'ye verir
- `CLK` ve `RST` = `EXP_CLK` ve `EXP_RST`; `VBLANK` bağlı değil (işlemcide kesme yok: FRAME'i yoklar)

**Saat.** Çipin taraması işlemci saatiyle ilerler. Zamanlama özelliği saat başına bir satıra ayarlı, kare başına 264
satır: kare başına 264 saat. Konsol tuvalde saniyede birkaç bin saat çevrimi çalışır (aşağıdaki hız notuna bak); bu
da hareket eden bir görüntü verir, örneğin bir karedeki işi (yaklaşık 100 çevrim) de buna sığar. Çip her dikey
boşlukta görüntüyü mandallar; program istediği an yazabilir. Simülatör hızlanınca özelliği satır başına daha çok
saate (2 ile 64 arası) ayarla: FRAME'i bekleyen bir program onunla birlikte yavaşlar.

`tilesprite.h`:

```c
void ts_poke(unsigned addr, unsigned value);       unsigned ts_peek(unsigned addr);
void ts_write(unsigned addr, const unsigned short *words, unsigned n);
void ts_fill(unsigned addr, unsigned value, unsigned n);
void ts_color(unsigned p, unsigned c, unsigned rgb);  void ts_palette(unsigned p, const unsigned short rgb[16]);
void ts_tile(unsigned t, const unsigned short rows[16]);
void ts_map(unsigned col, unsigned row, unsigned entry);   /* TS_ENTRY(karo, palet) | TS_MAP_FLIP_H ... */
void ts_sprite(unsigned n, int x, int y, unsigned tile, unsigned attr);  void ts_sprite_move(unsigned n, int x, int y);
void ts_scroll(unsigned x, unsigned y);
unsigned ts_frame(void);  unsigned ts_wait_frame(void);  void ts_wait_vblank(void);
/* TS_REG(a), TS_CTRL ... TS_ID, TS_*_ADDR(...), TS_RGB(r, g, b), TS_ATTR_*, TS_CTRL_*, TS_STATUS_* */
```

**Karo ve Sprite** örneği iki palet, beş karo, tepeler ve bulutlar kurar (`TS_CTRL_INC32` ile haritayı sütun sütun),
sonra araziyi her karede bir piksel kaydırır ve bir uçak sprite'ını joystick ya da ok düğmeleriyle uçurur (A: daha
hızlı).

### Hız

Üç konsol da hızlı kipte, saat 1 MHz'e ayarlı açılır; ama devrenin tamamı (işlemci, yapıştırıcı mantık ve çip) kapı
düzeyinde parça parça benzetildiği için gerçek hız araç çubuğundaki *gerçek* notunda yazandır. Geliştirme
bilgisayarında, masaüstü üretim derlemesinde ölçülen: UART yaklaşık 2-7 kHz, VGA metin yaklaşık 2-3 kHz, karo ve
sprite yaklaşık 1,5-1,8 kHz. Bu, Terminal'de yazmak (bir komut bir iki saniyede yanıt verir), metin ekranı ve küçük bir
karo sahnesi (kare başına 264 saatle saniyede yaklaşık 6 kare) için yeterlidir; VGA monitörün yavaş olmasının nedeni de
budur. `tests/rv32i-games` içindeki testler aynı devreleri saat saat sürer.

### Testler

`tests/rv32i-games` içindeki `periphUart`, `periphVga`, `periphTiles` ve `periphImages` işleri her örneği kendi hazır
devresinde çalıştırır: yazılan bir oturum için Terminal'in gösterdiği metin, düğmeler ve anahtarlar kullanılırken VGA
hücreleri ve monitörün görüntüsü, joystick ile karo çipinin yazmaçları, görüntü belleği ve görüntüsü, her başlık
yardımcısı, motorun derlenmiş çekirdeğin durumunu tutması ve hazır devrelerin ROM görüntülerinin şimdi derlenen
örnekler olması.
