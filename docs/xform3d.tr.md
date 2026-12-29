# Kapılardan bir 3B köşe noktası dönüşümü

[English](xform3d.md)

**Kapı Düzeyinde RV32I Oyun Konsolu + 2B GPU (v5 önizleme)** örnek devresinin (Dosya > Örnekler, kapı düzeyi kategorisi)
genişleme yolunda ([expansion-bus.tr.md](expansion-bus.tr.md)) 2B GPU'nun ([gpu2d.tr.md](gpu2d.tr.md)) yanında, yuva
2'de ikinci bir çip vardır. `XFORM3D` bir 3B modelin köşe noktasını 32 x 32 ekranın bir noktasına çevirir: onu döndürür,
öteler ve derinliğine böler; 103 saat vuruşunda, yeniden yeniden kullanılan tek bir toplayıcıyla. Yalnızca hesaplar:
program noktayı okur ve çizer ya da bir çizginin ucu olarak 2B GPU'ya iletir. Çip yalnız kapı kütüphanesinin
parçalarından kurulmuştur (717 kapı ve 240 flip-flop); her bloğu kapılarına kadar açmak için üzerine çift tıklayın.

Program penceresindeki **Kapı Küpü** örneği iki yongayı birlikte kullanır: bir küp döndürür, köşelerini `XFORM3D`'den
geçirir, göze dönük olmayan yüzleri atlar, ötekileri 2B GPU'nun üçgenleriyle doldurur.

## 1. Programlama

`xform3d.h` dosyasını ekleyin:

```c
#include "xform3d.h"
#include "gpu2d.h"

int main(void) {
  unsigned int x0, y0, x1, y1;
  xform_rotate(20, 40, 0);                  /* önce X, sonra Y, sonra Z çevresinde döndür (tam tur 256) */
  xform_translate(0, 0, 4 * XFORM3D_UNIT);  /* model gözün 4,0 önünde */
  /* 1,5 boyunda bir küpün iki köşesi (64 = 1,0) */
  int a = xform_vertex(-48, -48, -48, &x0, &y0);
  int b = xform_vertex(48, -48, -48, &x1, &y1);
  if (a && b) gpu_line(x0, y0, x1, y1, LDS_WHITE);
  gpu_wait();
  return 0;
}
```

| İşlev | Ne yapar |
| --- | --- |
| `xform_rotate(ax, ay, az)` | X çevresinde `ax`, sonra Y çevresinde `ay`, sonra Z çevresinde `az` kadarlık (tam tur 256) bir döndürmenin matrisini gönderir; 3B çipin şekillerini döndürdüğü gibi. C'de 65 sinüslük bir tablodan yapılır; yaklaşık 14 çarpma. |
| `xform_matrix(m)` | Kendi matrisinizi gönderir: `m[3 r + c]` r. satır, c. sütun, işaretli 2.8 (`XFORM3D_ONE` = 256, 1,0'dır). |
| `xform_translate(x, y, z)` | Ötelemeyi gönderir, işaretli 4.6 (`XFORM3D_UNIT` = 64, 1,0'dır). |
| `xform_vertex(x, y, z, &sx, &sy)` | Bir köşe noktasını (işaretli 4.6) dönüştürür, bekler ve ekran noktasını verir; ekrandaysa 1. |
| `xform_start(x, y, z)` | Bir dönüşümü başlatır ve hemen döner (işlemci bu arada çalışabilir). |
| `xform_result()` | Dönüşüm bitene kadar bekler ve sonuç sözcüğünü verir. |
| `xform_depth(r)` | `r` sonuç sözcüğündeki göz z'si (16384 = 1,0): yüzleri uzaktan yakına onunla sıralayın. |
| `XFORM3D_XY(r)` | `r & 0x3FF`: 2B GPU'nun X0, Y0 alanları olarak X ve Y (X1, Y1 için 10 kaydırın). |

İşlemcinin `0xF000_1400`'te (yuva 2) gördüğü: beş yazmaç; her biri 9:0, 19:10 ve 29:20. bitlerde üç işaretli 10 bitlik
alan (`xform_pack`):

| Konum | Yazmaç | Alanlar |
| --- | --- | --- |
| +00 | ROW0 | M[0][0], M[0][1], M[0][2] (işaretli 2.8, -2,0 ... 1,996) |
| +04 | ROW1 | M[1][0], M[1][1], M[1][2] |
| +08 | ROW2 | M[2][0], M[2][1], M[2][2] |
| +0C | T | TX, TY, TZ (işaretli 4.6, -8,0 ... 7,98) |
| +10 | VERTEX | X, Y, Z (işaretli 4.6): bu yazma dönüşümü başlatır |

Yuvadan bir okuma sonuç sözcüğünü verir:

| Bitler | 4:0 | 9:5 | 29:10 | 30 | 31 |
| --- | --- | --- | --- | --- | --- |
| | X | Y | z (göz z'sinin 19:0. bitleri, 16384 = 1,0) | OFF | BUSY |

BUSY 1 iken diğer bitler 0 okunur, yani `r < 0` "henüz değil" demektir. Köşe noktası 0,25'ten yakınsa ya da noktası
ekranın dışındaysa OFF 1'dir.

**Aritmetik.** eye = M v + T, tam olarak (2^-14 birimi: 2.8 çarpı 4.6); göz başlangıç noktasında +Z yönüne bakar, X
sağa, Y yukarı. Sonra 32 piksellik odak uzaklığıyla:

- X = 16 + floor(32 eye.x / eye.z), Y = 15 - floor(32 eye.y / eye.z);
- 4,0 derinlikte 1,0 boyundaki bir model, 3B çipte olduğu gibi ekranın yarısını kaplar; Y = 15 - q noktayı içeren
  pikseldir (15. ve 16. satırlar y = 0'da buluşur).

Matrisi ve T'yi BUSY 0 iken yazın: çip onları dönüşüm sırasında okur. BUSY iken bir VERTEX yazması yeni köşe noktasıyla
yeniden başlatır.

## 2. Nasıl bağlı

Üst sayfada, 2B GPU'nun altında: `EXP_CLK`, `EXP_RST`, `EXP_CS2`, `EXP_WR`, `EXP_A` ve `EXP_WD` tünelleri çipin CLK,
RST, CS, WR, A ve WD girişlerine gider; Q çıkışı yuvanın okuma verisi `EXP_Q2`'yi sürer (boş bir yuvanın 0 sabiti
orada yoktur). A yuvanın sözcük yazmacıdır, adresin 8:2. bitleri; çip onun 2:0. bitlerini çözer.

## 3. Çipin içi, blok blok

Aşağıdan yukarı kurun. Her blok, giriş ve çıkışları port olan kendi IC'sidir. Birleşimsel bir blok sabit tutmaz: üst
düzey bir 0'ı ZERO portu olarak aşağı geçirir. Bir flip-flopun CLK ve CLR uçları doğrudan portlardan gelir.

1. **REG24.** EN'li 24 D flip-flop: toplayıcı yazmacı ACC ve bölen EZ. (Beş yazmacı kütüphanenin REG32'si tutar.)
2. **XF-RING, bit halkası.** Birini 1 tutan on flip-flop B9 ... B0. LOAD onu B9 yapar; STEP 1'i aşağı kaydırır, B0'dan
   yeniden B9'a (D9 = LOAD veya B0, Dk = B(k+1) ve LOAD değil). Bir çarpma adımının aldığı köşe bitini ve bölmenin
   adımını gösterir.
3. **XF-SEQ, sıralayıcı.** BUSY, MUL, T, DIV (evre), RX, RY, RZ (satır), C0, C1, C2 (sütun halkası) flip-flopları ve bit
   halkası. Her etkinleştirme START ya da BUSY'dir, böylece beklerken hiçbir şey kıpırdamaz. START (VERTEX yazması) MUL,
   RZ, C0, B9 ve BUSY'yi kurar. MUL'da sütun halkası her vuruşta, bit halkası C2 1 iken döner; B0 C2'den sonra bir vuruş
   T gelir; sonra Z satırı Y satırının MUL'una, Y ve X satırları beş vuruş DIV'e (B9'dan B5'e) geçer; X'in DIV'inin sonu
   BUSY'yi temizler.
4. **XF-VBIT.** Köşe noktasının X, Y, Z alanlarının her biri için k. bitin B_k ile VE'si, k boyunca VEYA'lanmış:
   halkanın gösterdiği, her sütunun biti (VB).
5. **XF-DEC, denetim.** Sıralayıcının durumundan: SELM (MUL, r satırı, c sütunu ve VB_c iken (r, c) matris öğesi), SELT
   (T vuruşunda T'nin r. alanı), CLR (bir satırın ilk vuruşu: ACC 0 alınır), DBL (bir çarpmanın 0. sütunu ve her bölme
   adımı: ACC ikiyle çarpılır), INV (çıkarma: köşe noktasının işaret bitinin ağırlığı -2^9'dur, bir de her bölme adımı),
   FIRST (bölmenin ilk adımı) ve EZW (Z satırının T vuruşu: EZ toplamı alır).
6. **XF-SEL3.** Bir sözcüğün üç 10 bitlik alanından biri, tek-sıcak seçicilerle (her bit ve seçici için bir VE, üçlü bir
   VEYA). Üçü her satırın öğesini, biri T'nin alanını seçer; en çok biri 0'dan farklıdır.
7. **XF-MIX8 ve XF-BOP, B işleneni.** 24 bite işaretiyle genişletilmiş M (üç satırın öğelerinin VEYA'sı), ya da 8 bit
   yukarı taşınmış (2^-14'e) ve işaretiyle genişletilmiş T, ya da DIV'de EZ; INV ile XOR'lanmış, giren elde de INV: bir
   çıkarma.
8. **XF-AOP8, A işleneni.** X = (ACC ve CLR değil) xor FLIP; Y = X, ya da DBL ile iki katı (her bit bir basamak yukarı,
   0. bit alttakini alır: alttaki baytın üst biti ya da bir bölme adımında işaret SIN).
9. **XF-ALU.** 24 bitlik toplayıcı (üç ADD8). ACC'nin sonraki değeri toplamdır; çıkarmanın tutmadığı bir bölme adımında
   (DIV ve CO değil) ise A: onarmalı bir bölücü. NEAR = toplam 4096'nın (0,25) altında.
10. **XF-OUT, sonuç.** RES (on flip-flop) her bölme adımında, en anlamlısı önce, bir bit içeri kaydırır. s bölünenin
    işareti (ilk adımda ACC'nin 23. biti, sonra S flip-flopu) ve k = s xor (satır Y) iken ilk adım k'nin tersini, diğerleri
    CO xor k'yi içeri kaydırır: bu, toplayıcı olmadan X = 16 + floor(32 x / z) ve Y = 15 - floor(32 y / z) verir. OFF'u
    START temizler; ilk adımın CO'su (16 ya da daha büyük bir bölüm: ekranın dışı) ya da EZ yazılırken NEAR kurar. DIV'de
    SIN = s, ilk adımda FLIP = s.
11. **XF-READ.** Bir okumanın aldığı sözcük: BUSY, bir de BUSY değil ile VE'lerden geçen OFF, z ve RES.
12. **XFORM3D, üst düzey.** Yazma çözücüsü (CS ve WR ve A[2:0]: beş VE kapısı), beş yazmaç ve yukarıdaki bloklar,
    portlarının söylediği gibi bağlı.

**Bir köşe noktası içinden nasıl geçer.** Önce Z satırı: i = 9'dan 0'a ve sırayla 0, 1, 2 sütunları için ACC = (0.
sütun ? 2 ACC : ACC) + v_c'nin i. biti çarpı M[2][c], işaret biti i = 9 çıkarılarak; sonra EZ'nin aldığı ACC + 256 TZ.
Sonra Y satırı aynı yolla, ardından beş bölme adımı: s, ACC = eye.y'nin işaretidir, e' = eye.y xor s (tüm bitler),
R = 2 e' + s; her adım R'yi EZ ile karşılaştırır, R >= EZ iken onu çıkarır ve cevabı RES'e kaydırır, sonra R = 2 R + s.
X satırı da aynı. Negatif bir bölünenin taban değeri birler tümleyeninden gelir: floor(N / D) = ~floor(~N / D).

## 4. Denetimler

`npm run test:v5-xform3d`, vuruş vuruş modeli 201.681 dönüşümde tam aritmetiğe karşı (aralarında ekranın kenarları, tam
piksel sınırları, 0,25'e yakın ve gözün arkasındaki derinlikler) ve çipi rastgele yazma, okuma ve sıfırlamalardan oluşan
60.000 vuruş boyunca her vuruşta modele karşı denetler. `npm run test:rv32i-games` (`xform3dPoints` işi) bütün konsolda
64 sonucu denetleyen ve 2B GPU ile bir küp çizen bir C programı çalıştırır. Tasarım notları:
[design/v5-gpu-xform.tr.md](design/v5-gpu-xform.tr.md).
