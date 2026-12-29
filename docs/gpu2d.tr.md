# Kapılardan 2B GPU

[English](gpu2d.md)

**Kapı Düzeyinde RV32I Oyun Konsolu + 2B GPU (v5 önizleme)** örnek devresi (Dosya > Örnekler, kapı düzeyi
kategorisi), genişleme yolunun 1. yuvasında küçük bir grafik yongası taşır ([expansion-bus.tr.md](expansion-bus.tr.md)).
Yonga, konsolun 32 x 32 ekranında kendi başına dikdörtgen doldurur ve çizgi çizer. Her saat çevriminde bir piksel
üretir, CPU da bu sırada çalışmayı sürdürür. Ekranı silmek CPU'ya 1.024 yerine tek bir yazmaya mal olur. `GPU2D`
yongası yalnız kapı kitaplığının parçalarıyla kurulmuştur: 1 bitlik kapılar, D flip-flop'lar, ayırıcılar ve bunlardan
yapılmış IC'ler (776 kapı, 125 flip-flop). Çift tıklayarak her bloğu kapılarına kadar açabilirsin.

## 1. Programlamak

`gpu2d.h`'yi ekle. C / C++ program penceresindeki "2B GPU" örneği de bunu kullanır:

```c
#include "lds.h"
#include "gpu2d.h"

int main(void) {
  gpu_fill(LDS_NAVY);                  /* tüm ekran: 1.024 piksel, tek yazma */
  gpu_rect(4, 4, 11, 9, LDS_RED);      /* dolu dikdörtgen, iki köşe de dahil */
  gpu_line(0, 31, 31, 0, LDS_YELLOW);  /* çizgi, iki uç da dahil */
  gpu_wait();                          /* hepsi ekrana çıkana kadar bekle */
  draw_pixel(16, 16, LDS_WHITE);       /* CPU da çizebilir */
  return 0;
}
```

| İşlev | Ne yapar |
| --- | --- |
| `gpu_rect(x0, y0, x1, y1, renk)` | Köşeleri (x0, y0) ve (x1, y1) olan dikdörtgeni doldurur. Köşelerin sırası önemsizdir. |
| `gpu_line(x0, y0, x1, y1, renk)` | Çizgi çizer. Bresenham kullanır: her sütun ya da satırda bir piksel, 3B yonganın kenarları çizdiği gibi. |
| `gpu_fill(renk)` | Ekranı doldurur. |
| `gpu_wait()` | Kuyruktaki tüm komutlar çizilene kadar bekler. |
| `gpu_status()` | Durum kelimesi: `GPU2D_BUSY` (bit 0), `GPU2D_FULL` (bit 1). |

CPU'nun `0xF000_1200` adresinde (1. yuva) gördükleri:

- **Yazma** kuyruğa bir komut kelimesi ekler:

  | Bitler | 4:0 | 9:5 | 14:10 | 19:15 | 23:20 | 24 |
  | --- | --- | --- | --- | --- | --- | --- |
  | Alan | X0 | Y0 | X1 | Y1 | renk | LINE (0: dikdörtgen, 1: çizgi) |

- **Okuma** durumu verir: bit 0 BUSY (bir komut çiziliyor ya da bekliyor), bit 1 FULL.

Kuyruk dört komut tutar. Kuyruk FULL iken yapılan yazma kaybolur. Bu yüzden `gpu_rect` ve `gpu_line` önce yer
açılmasını bekler. Her komut önce bir kurulum çevrimi alır, ardından her çevrimde bir piksel çizer.

**Ekranı paylaşmak:** CPU'nun piksel yazması (`draw_pixel`, `clear_screen`) kendi çevriminde ekranı alır. O çevrimde
yonganın STALL girişi 1 olur ve GPU bir çevrim bekler. Hiçbir piksel kaybolmaz. GPU komutlarını sırayla ama kendi
hızında çizer. Onun resminin üstüne `draw_pixel` ile çizmek istiyorsan önce `gpu_wait()` çağır.

## 2. Nasıl bağlı

Üst sayfada, genişleme bağlacının sağında:

- `EXP_CLK`, `EXP_RST`, `EXP_CS1`, `EXP_WR` ve `EXP_WD` tünelleri yonganın CLK, RST, CS, WR ve WD girişlerine gider.
- Q çıkışı yuvanın okuma verisi olan `EXP_Q1`'i sürer. Boş bir yuvanın sabit 0'ı burada yoktur.
- Ekranın yazma girişleri ikili çoklayıcılardan gelir. CPU'nun VIDEO (ya da CLEAR) yazması CPU'nun X, Y ve rengini
  seçer, yoksa GPU'nun PX, PY ve PC çıkışları seçilir. Yazma izni, CPU yazması VEYA GPU'nun PWE çıkışıdır. CPU'nun bu
  seçme sinyali aynı zamanda GPU'nun STALL girişidir.

## 3. Yonganın içi, blok blok

Aşağıdan yukarıya kur. Her blok, giriş ve çıkışları port olan ayrı bir IC'dir. Birleşimsel bloklar sabit içermez:
1 ve 0 değerlerini üst sayfa ONE ve ZERO portlarıyla aşağı geçirir.

1. **PTR3, 3 bitlik işaretçi.** Üç D flip-flop'tan oluşur. EN, CLK ve CLR doğrudan portlardan gelir. D0 = Q0 değil,
   D1 = Q1 XOR Q0, D2 = Q2 XOR (Q1 VE Q0). Böylece 0'dan 7'ye sayar ve başa döner.
2. **GPU-QUEUE, komut kuyruğu.** Dört 25 bitlik yazmaç (0-3 numaralı kayıtlar), bir yazma ve bir okuma işaretçisi
   (PTR3) içerir. İki işaretçiyi bit bit XOR'la:
   - EMPTY = üç sonucun NOR'u (işaretçiler eşit);
   - FULL = bit 2 farklı, bit 1 ve 0 aynı (aralarında dört kelime var).

   WRITE = PUSH VE FULL değil. Bu sinyal yazma işaretçisini ilerletir ve işaretçinin 1:0 bitlerinin gösterdiği kaydı
   etkinleştirir (VE kapılarıyla 2'den 4'e kod çözme). POP okuma işaretçisini ilerletir. HEAD, okuma işaretçisinin
   1:0 bitleriyle seçilen 4:1 bir çoklayıcıdır. Dört kayıt için 3 bitlik işaretçi, doluyu boştan ayırmak içindir.
3. **GPU-AXIS, bir eksen.** İki 5 bitlik çıkarıcı P1 - P0 ve P0 - P1'i verir (A + B değil + 1). Birincinin elde
   çıkışı P1 >= P0 iken 1'dir, NEG bunun tersidir. NEG ile seçilen çoklayıcılar D = |P1 - P0|, MIN ve MAX'ı verir.
4. **GPU-STEP, sonraki koordinat.** Beş tam toplayıcı A'ya 00001 (yukarı adım) ya da 11111 (yani -1, NEG = 1 iken
   aşağı adım) ekler. B, bit 0'da ONE, bit 1-4'te NEG'dir.
5. **EQ5:** Her bit için bir XOR, sonra beşinin NOR'u. İki 5 bitlik değer eşitken 1 verir.
6. **GPU-ERR, çizginin hatası (Bresenham).** ERR 8 bitlik işaretli bir sayıdır. e2 = 2 ERR bir kaydırmadır: bit i'yi
   bit i + 1'e bağla. dx = |X1 - X0| ve dy = |Y1 - Y0| ile:
   - e2 >= -dy iken X ilerler: e2 + dy'nin işaret biti 0'dır (C1);
   - e2 <= dx iken Y ilerler: dx - e2'nin işaret biti 0'dır (C2);
   - sonraki hata ERR - dy (C1 iken) + dx (C2 iken) olur. Bunu iki 8 bitlik toplayıcı daha hesaplar.

   LOAD = 1 olan kurulum çevriminde ERR 0 alınır, C1 ve C2 de 1'e zorlanır. Sonuç ilk hata olan dx - dy'dir. 32 x 32
   ekranda sekiz bit yeter: hata [-45, 45], toplamlar [-59, 91] aralığında kalır.
7. **GPU-DRAW, sonraki piksel.** Baş kelimeden ve o anki X, Y, ERR değerlerinden hesaplar. İçinde iki GPU-AXIS, bir
   GPU-ERR, iki EQ5 (X ve Y sonlarında mı) ve iki GPU-STEP vardır.
   - Çizgi, C1 iken X'i X1'e doğru, C2 iken Y'yi Y1'e doğru ilerletir. Uçları X1 ve Y1'dir.
   - Dikdörtgen, X = MAX olana kadar X'i artırır, sonra X'i MIN'e geri koyup Y'yi ilerletir. Uçları MAX
     değerleridir.
   - DONE = X sonunda VE Y sonunda. LOAD bunun yerine ilk pikseli seçer: çizgide (X0, Y0), dikdörtgende (MIN X,
     MIN Y).
8. **GPU2D, en üst.** Kuyruk, bir ACTIVE flip-flop'u, 5 bitlik X ve Y yazmaçları ve 8 bitlik ERR yazmacından oluşur.
   Hepsi aynı CLK ve RST'yi kullanır. ADV = STALL değil olmak üzere:
   - PUSH = CS VE WR (WD'nin 24:0 bitleri kuyruğa girer);
   - LOAD = ACTIVE değil VE EMPTY değil (kurulum çevrimi: X, Y ve ERR ilk pikseli ve ilk hatayı alır);
   - yazmaçların EN'i = ADV VE (LOAD VEYA ACTIVE). ADV iken ACTIVE, LOAD VEYA (ACTIVE VE DONE değil) değerini alır;
   - PWE = ACTIVE VE ADV; PX ve PY = X ve Y; PC = baş komutun rengi;
   - POP = ADV VE ACTIVE VE DONE (son piksel komutu bırakır);
   - BUSY = ACTIVE VEYA EMPTY değil. Q'nun bit 0'ı BUSY, bit 1'i FULL'dur.

## 4. Denetimler

- `npm run test:v5-gpu2d` yongayı, onun çevrim çevrim modeliyle karşılaştırır. Rastgele komutlar, bekletmeler ve
  sıfırlamalarla 60.000 çevrim çalışır. Ayrıca ekrandaki her çizgiyi (1.048.576 tane) 3B yonganın Bresenham'ıyla
  ve 3.000 dikdörtgeni denetler.
- `npm run test:rv32i-games`, örneği ve GPU komutlarıyla CPU piksellerini karıştıran bir programı tüm konsolda
  çalıştırır.

Tasarım notları: [design/v5-gpu-2d.tr.md](design/v5-gpu-2d.tr.md).
