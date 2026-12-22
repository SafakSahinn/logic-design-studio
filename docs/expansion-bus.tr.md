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

Hazır örnek devreleri aç (İşlemci kategorisi) ve **RV32I Genişleme Yolu Örneği**'ni yükle. 0. yuvada yalnız standart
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
