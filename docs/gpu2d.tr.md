# Kapılardan 2B GPU

[English](gpu2d.md)

**Kapı Düzeyinde RV32I Oyun Konsolu + 2B GPU (v5 önizleme)** örnek devresi (Dosya > Örnekler, kapı düzeyi
kategorisi), genişleme yolunun 1. yuvasında küçük bir grafik yongası taşır ([expansion-bus.tr.md](expansion-bus.tr.md)).
Yonga, konsolun 32 x 32 ekranında kendi başına dikdörtgen doldurur, çizgi çizer, 8 x 8 sprite çizer ve üçgen doldurur. Her saat
çevriminde bir piksel üretir, CPU da bu sırada çalışmayı sürdürür. Ekranı silmek CPU'ya 1.024 yerine tek bir yazmaya
mal olur. `GPU2D` yongası yalnız kapı kitaplığının parçalarıyla kurulmuştur: 1 bitlik kapılar, D flip-flop'lar,
ayırıcılar ve bunlardan yapılmış IC'ler (2.627 kapı, 489 flip-flop; bunların 256'sı sprite belleği). Çift tıklayarak
her bloğu kapılarına kadar açabilirsin.

## 1. Programlamak

`gpu2d.h`'yi ekle. C / C++ program penceresindeki "2B GPU" örneği de bunu kullanır:

```c
#include "lds.h"
#include "gpu2d.h"

/* bir top, önce üst satır: bit 7 en soldaki pikseldir, 1 olan bit çizilir */
static const unsigned char BALL[8] = {0x3C, 0x7E, 0xFF, 0xFF, 0xFF, 0xFF, 0x7E, 0x3C};

int main(void) {
  gpu_sprite_load(0, BALL);            /* 0 numaralı sprite top olur (satır başına bir, sekiz yazma) */
  gpu_fill(LDS_NAVY);                  /* tüm ekran: 1.024 piksel, tek yazma */
  gpu_rect(4, 4, 11, 9, LDS_RED);      /* dolu dikdörtgen, iki köşe de dahil */
  gpu_line(0, 31, 31, 0, LDS_YELLOW);  /* çizgi, iki uç da dahil */
  gpu_sprite(0, 20, 20, LDS_LIME);     /* sol üst köşesi (20, 20)'de top */
  gpu_triangle(2, 30, 14, 18, 26, 30, LDS_GREEN); /* dolu bir üçgen (iki yazma) */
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
| `gpu_sprite_row(n, satir, bitler)` | `n` sprite'ının (0-3) `satir` satırını (0-7) yazar. `bitler`'in 7. biti en soldaki pikseldir. |
| `gpu_sprite_load(n, satirlar)` | `n` sprite'ının sekiz satırını bir diziden yazar, önce üst satır. |
| `gpu_sprite(n, x, y, renk)` | Sol üst köşesi (x, y)'de olan `n` sprite'ını çizer: 1 bitleri `renk` ile çizilir, 0 bitlerinin altı olduğu gibi kalır. |
| `gpu_triangle(x0, y0, x1, y1, x2, y2, renk)` | Köşeleri (x0, y0), (x1, y1), (x2, y2) olan üçgeni doldurur. Köşelerin dönüş yönü önemsizdir (iki yazma). |
| `gpu_wait()` | Kuyruktaki tüm komutlar çizilene kadar bekler. |
| `gpu_status()` | Durum kelimesi: `GPU2D_BUSY` (bit 0), `GPU2D_FULL` (bit 1). |

CPU'nun `0xF000_1200` adresinde (1. yuva) gördükleri:

- **Yazma** kuyruğa bir komut kelimesi ekler. Komutun ne olduğunu 27., 26. ve 25. bitler söyler:

  | Bitler | 4:0 | 9:5 | 14:10 | 19:15 | 23:20 | 24 | 25 | 26 | 27 |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | Dikdörtgen, çizgi | X0 | Y0 | X1 | Y1 | renk | LINE (0: dikdörtgen, 1: çizgi) | 0 | 0 | 0 |
  | Sprite | X | Y | 11:10 bitlerinde sprite N | - | renk | - | 1 | 0 | 0 |
  | Sprite satırı | 7:0'da satır bitleri, 10:8'de satır R, 12:11'de sprite N | | | | | | - | 1 | 0 |
  | Üçgen, ilk kelime | X0 | Y0 | X1 | Y1 | - | 0 | - | - | 1 |
  | Üçgen, ikinci kelime | X2 | Y2 | - | - | renk | 1 | - | - | 1 |

  TRI, ROW'dan; ROW, SPRITE'tan; SPRITE de LINE'dan önce gelir. "-" ile gösterilen bit okunmaz.
- **Okuma** durumu verir: bit 0 BUSY (bir komut çiziliyor ya da bekliyor), bit 1 FULL.

Kuyruk dört komut tutar. Kuyruk FULL iken yapılan yazma kaybolur. Bu yüzden her işlev önce yer açılmasını bekler.
Her komut önce bir kurulum çevrimi alır, ardından her çevrimde bir piksel çizer. Bir sprite 64 piksel çevrimi sürer
(kesildiğinde daha az). 0 bitleri için de çevrim harcanır ama yalnız 1 bitleri yazılır. Bir satır yazması yalnız
kurulum çevrimini alır. Üçgenin ilk kelimesi bir, ikincisi beş kurulum çevrimi alır. Ardından üçgenin sınır kutusundaki
her piksel için bir çevrim harcanır, ama yalnız içerideki pikseller yazılır.

**Sprite'lar:** Yonga, piksel başına bir bitlik dört adet 8 x 8 sprite'ı kendi flip-flop'larında tutar. Sıfırlamadan
sonra hepsi 0'dır. Renk her `gpu_sprite` çağrısıyla gelir, böylece bir sprite birçok renkte çizilebilir. Aynı sprite'ı
arka plan rengiyle yeniden çizmek yalnız onun piksellerini siler. Örnek, istilacısını böyle hareket ettirir. Sağ ya da
alt kenarı aşan sprite orada kesilir. X ve Y 0 ... 31 aralığında olduğundan sprite ekranın solunda ya da üstünde
başlayamaz. Satır yazması da bir çizim gibi kuyruktan geçer: kuyrukta bekleyen bir sprite hâlâ eski satırıyla çizilir.
Bu yüzden program sprite'ı istediği an değiştirebilir (iki sprite, iki resim: bir canlandırma).

**Üçgenler:** Köşeler piksel merkezleridir. Merkezi üçgenin içinde kalan piksel çizilir. Merkezi tam bir kenarın
üstüne düşen piksel, yalnız o kenar bir üst ya da sol kenarsa üçgene aittir (3B yonganın tarayıcısındaki sol üst
kuralı). Bu yüzden ortak bir kenarı paylaşan iki üçgen o kenarın bir pikselini asla ikisi birden çizmez ve aralarında
boşluk da kalmaz: iki üçgenden bir kare her pikselini bir kez alır. İki dönüş yönü de (saat yönü ya da tersi) aynı
pikselleri çizer. Alanı sıfır olan bir üçgen (köşeleri bir doğru üstünde) hiçbir şey çizmez, ama üç köşesi aynı nokta
olan üçgen o pikseli çizer. İlk kelime 0. ve 1. köşeleri yongada bırakır, ikincisi onlarla çizer. Bu yüzden iki kelime
art arda gelmelidir. Aralarına başka komutlar girebilir (her kelime kuyruktaki yerini korur). Köşeleri yalnız başka
bir üçgenin ilk kelimesi değiştirir. `gpu_triangle` ikisini birden gönderir.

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
2. **GPU-QUEUE, komut kuyruğu.** Dört 28 bitlik yazmaç (0-3 numaralı kayıtlar), bir yazma ve bir okuma işaretçisi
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
8. **GPU-END, sprite'ın son sütunu ya da satırı.** Beş tam toplayıcı 00111 ekler (bit 0-2'de ONE, bit 3-4'te ZERO).
   Bit 4'ten çıkan elde toplamın 31'i aştığını söyler. Bu elde her toplam bitine OR'lanınca sonuç min(P + 7, 31) olur.
9. **GPU-SPRCMD, dikdörtgen olarak sprite.** Çizici zaten dikdörtgen yürüttüğünden sprite ona kapladığı dikdörtgen
   olarak verilir. SPRITE = 1 iken X1 ve Y1 yerine X0 ve Y0'ın GPU-END'i konur (iki 5 bitlik 2:1 çoklayıcı), LINE de
   0 olur (LINE VE SPRITE değil). 25 bit GPU-DRAW'a gider.
10. **SUB3:** Üç bitte A - B (üç tersleyici, üç tam toplayıcı, elde girişi ONE). Pikselin sprite içindeki sütunu
    X - X0, satırı Y - Y0'dır. Yürüyüş bunları 0-7 aralığında tuttuğundan alt üç bit yeter.
11. **GPU-SPR8, bir sprite.** Sekiz REG8 (satırlar) içerir. WE VE WROW'un kod çözümü (satır başına, bazı girişleri
    ters çevrilmiş 4 girişli bir VE) yazılacak satırı etkinleştirir. İki 8 bitlik 4:1 çoklayıcı ve bir 8 bitlik 2:1
    çoklayıcı RROW satırını okur.
12. **GPU-SPRITES, sprite belleği.** Dört GPU-SPR8 içerir. Yazma: baş kelimenin 7:0 bitleri veridir, 10:8 bitleri
    WROW'dur, WE VE 12:11 bitlerinin kod çözümü sprite'ı seçer. Okuma: iki SUB3 sütunu ve satırı verir, her sprite o
    satırı okur, 8 bitlik bir 4:1 çoklayıcı 11:10 bitlerindeki sprite'ı seçer, bir VE-VEYA da sütunun bitini seçer:
    k = 0 ... 7 için 7 - k bitinin "sütun = k" ile VE'si, MASK'ta VEYA'lanır.
13. **GE5:** Beş bitte A >= B: A + B değil + 1 toplamının yalnız elde zinciri. Bit 0, A0 VEYA B0 değil iken elde
    verir. Sonraki her bit (A VE B değil) VEYA (gelen elde VE (A VEYA B değil)) iken elde verir.
14. **GPU-MINMAX3, üçün en küçüğü ve en büyüğü.** Bir GE5, A ile B'yi karşılaştırır. İki 5 bitlik çoklayıcı
    ikisinin küçüğü m'yi ve büyüğü M'yi verir. İki GE5 daha m ve M'yi C ile karşılaştırır. m >= C iken MIN = C,
    değilse m. M >= C iken MAX = M, değilse C.
15. **GPU-PHASE, üçgenin beş kurulum çevrimi.** Art arda dört D flip-flop, P1 ... P4. FIRST = dördünün NOR'u (0.
    evre). EN = 1 iken P1 FIRST'ü, P2 P1'i alır ve böyle sürer. P4'ten (LAST) sonra hepsi yine 0 olur. PH = FIRST,
    P1 ... P4: evrenin tek-sıcak hâli.
16. **GPU-BSEL, bu evrenin biti.** X0, X1, X2, XMIN, Y0, Y1, Y2, YMIN'in her biri için beşlik bir VE-VEYA hücresi,
    k. evrede 4 - k bitini seçer (önce en yüksek bit).
17. **GPU-EVEC, bir kenarın vektörü.** P köşesinden Q köşesine giden kenar için iki SUB5, QX - PX ve QY - PY'yi
    verir. Elde çıkışının tersi işarettir, böylece DX ve DY 6 bitlik işaretli sayılardır. OWNS (kenar üstündeki
    piksel merkezleri onundur) = DY < 0 (yukarı gider) VEYA (DY = 0 VE DX > 0: yatay, sağa gider). DY = 0 bitlerinin
    NOR'udur, DX > 0 işaret yok VE bitlerinin VEYA'sıdır.
18. **GPU-TERM, C çarpı D.** C = 1, -1 ya da 0 için (M = C 0 değil, N = C = -1): altı bitin her birinde
    Y = (D XOR N) VE M, işaret biti 12 bite kadar kopyalanır, CI = M VE N. CI toplayıcının elde girişi olunca
    -D = D değil + 1 olur.
19. **ADD12:** On iki tam toplayıcı.
20. **GPU-ESEL, ilk toplanan.** Her bit için üçlük bir VE-VEYA hücresi: SE iken E, SR iken EROW, S2 iken bir bit
    yukarı kaydırılmış EROW (2 EROW, 0. bite ZERO girer).
21. **GPU-EDGE, bir kenar.** Çizilen pikseldeki kenar fonksiyonu E = DX (y - PY) - DY (x - PX), 12 bit, işaretli, iki
    yazmaçta (REG12): E ve EROW (satırın ilk pikselindeki E). İki ADD12, GPU-ESEL'in toplananına DY'nin bir
    GPU-TERM'ini (C1) ve DX'in bir GPU-TERM'ini (C2) ekler. İki yazmaç da toplamı alır.
    - X adımı (SE): C1 = -1, yani E - DY. Satır adımı (SR): ikisine de EROW + DX.
    - k. evredeki bir kurulum çevrimi (H), bit j = 4 - k ile: E <- 2 EROW + (PX_j - XMIN_j) DY + (YMIN_j - PY_j) DX.
      İki bitin her farkı -1, 0 ya da 1'dir (M1 = H VE (PX_j XOR XMIN_j), N1 = XMIN_j; M2 = H VE (YMIN_j XOR PY_j),
      N2 = PY_j). 0. evrede S2 = 0'dır (E, 0 alınır). Beş evreden sonra E = DY (PX - XMIN) + DX (YMIN - PY) olur: kutunun
      köşesi (XMIN, YMIN)'deki kenar fonksiyonu. İki çarpım çarpıcı olmadan, kaydırıp toplayarak bulunur.
    - T = (E >= 0) VE (OWNS VEYA E 0 değil): E > 0, ya da E = 0 ve kenar pikselin sahibi. İşaret E'nin 11. bitidir,
      "0 değil" on iki bitinin VEYA'sıdır.

    32 x 32 ekranda on iki bit yeter: |DX|, |DY| <= 31 ve yürüyüşün eriştiği her nokta her eksende P'ye en çok 31
    uzaklıktadır, bu yüzden |E| <= 31 x 31 + 31 x 31 = 1.922 < 2.048. Kurulumun ara toplamları koordinatların yüksek
    bitlerinin kenar fonksiyonudur (her fark yine 0 ... 31), daha büyük olmaz.
22. **GPU-TRI, üçgen birimi.** VERT (20 bitlik bir yazmaç), sınır kutusu (iki GPU-MINMAX3), GPU-PHASE, GPU-BSEL, üç
    GPU-EDGE (0 -> 1, 1 -> 2, 2 -> 0 köşeleri) ve X = XMAX (satır adımı) için bir EQ5. TRI ve SECOND baş kelimenin 27.
    ve 24. bitleri olmak üzere:
    - ADV VE LOAD VE TRI VE SECOND değil iken (ilk kelimenin kurulumu) VERT baş kelimenin 19:0 bitlerini alır;
    - H = ADV VE LOAD VE TRI VE SECOND, GPU-PHASE'i ve kenarların kurulumunu ilerletir. HOLD = TRI VE SECOND VE LAST
      değil, ilk dört evrede çizicinin başlamasını engeller;
    - çizerken (WALK = ADV VE ACTIVE VE TRI VE SECOND): SE = H değil VE satır adımı değil, SR = H değil VE satır
      adımı, E'nin EN'i = H VEYA WALK, EROW'un EN'i = H VEYA (WALK VE satır adımı);
    - CMD = çizicinin komutu: CMDIN (GPU-SPRCMD'den), TRI iken de dikdörtgen olarak sınır kutusu (XMIN, YMIN, XMAX,
      YMAX) (20 bitlik bir 2:1 çoklayıcı, LINE VE TRI değil);
    - INSIDE = (T0 VE T1 VE T2) VEYA NOR(T0, T1, T2): piksel her kenarın tarafında ya da hiçbirinin tarafında değil
      (öbür dönüş yönü). Alanı sıfır olmayan üçgende bu tam olarak "sol üst kuralıyla içeride"dir. Bir doğru üstünde
      bunu yalnız üç eşit köşe verir (tek pikselini çizer).
23. **GPU2D, en üst.** Kuyruk, bir ACTIVE flip-flop'u, 5 bitlik X ve Y yazmaçları, 8 bitlik ERR yazmacı, sprite
    belleği ve üçgen biriminden oluşur. Hepsi aynı CLK ve RST'yi kullanır. ADV = STALL değil; ROW, SPRITE, TRI ve SECOND
    da baş kelimenin 26., 25., 27. ve 24. bitleri olmak üzere:
    - PUSH = CS VE WR (WD'nin 27:0 bitleri kuyruğa girer);
    - LOAD = ACTIVE değil VE EMPTY değil (kurulum çevrimi). Satırın kurulumu LOAD VE ROW VE TRI değil, üçgenin ilk
      kelimesinin kurulumu LOAD VE TRI VE SECOND değil, çizimin kurulumu LOAD VE bu ikisi değil VE HOLD değil'dir;
    - satırın kurulumu satırı yazar (sprite belleğinin WE'si = ADV VE satır kurulumu) ve komutu bırakır. İlk kelimenin
      kurulumu da öyle yapar (VERT köşelerini alır);
    - çizimin kurulumu X, Y ve ERR'ye ilk pikseli ve ilk hatayı yükler. Yazmaçların EN'i = ADV VE (çizim kurulumu VEYA
      ACTIVE). ADV iken ACTIVE, (çizim kurulumu) VEYA (ACTIVE VE DONE değil) değerini alır;
    - PWE = ACTIVE VE ADV VE (TRI ? INSIDE : (SPRITE değil VEYA MASK)); PX ve PY = X ve Y; PC = baş komutun rengi;
    - POP = ADV VE ((ACTIVE VE DONE) VEYA satır kurulumu VEYA ilk kelime kurulumu);
    - BUSY = ACTIVE VEYA EMPTY değil. Q'nun bit 0'ı BUSY, bit 1'i FULL'dur.

## 4. Denetimler

- `npm run test:v5-gpu2d` yongayı, onun çevrim çevrim modeliyle karşılaştırır. Rastgele komutlar, bekletmeler ve
  sıfırlamalarla (aralarında sprite satırları, sprite'lar ve üçgen kelimeleri) 60.000 çevrim çalışır. Ayrıca ekrandaki
  her çizgiyi (1.048.576 tane) 3B yonganın Bresenham'ıyla, 3.000 dikdörtgeni, 1.024 konumun her birinde bir sprite'ı,
  12.000 üçgeni (ince, bozuk, köşeleri ekran kenarında, iki dönüş yönü) sade bir kenar fonksiyonu dolgusuyla ve ortak
  kenarlı 4.000 üçgen çiftini (hiçbir piksel iki kez yok, ortak kenarın her pikseli bir kez) denetler.
- `npm run test:rv32i-games`, örneği ve şekilleri, sprite'ları, sprite satırlarını, üçgenleri ve CPU piksellerini
  karıştıran bir programı tüm konsolda çalıştırır.

Tasarım notları: [design/v5-gpu-2d.tr.md](design/v5-gpu-2d.tr.md).
