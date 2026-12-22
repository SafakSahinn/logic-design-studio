# Standart parçalardan UART kurmak

UART parçası hazır bir bloktur. Bu rehber aynı işi araç kutusunun standart parçalarıyla kurar: sayaçlar, bir kaydırmalı
yazmaç, bir yazmaç, J-K ve D flip-flop'lar, VE / VEYA / DEĞİL kapıları ve ayırıcılar. Adımları üç örnek devre izler
(Dosya > Örnekler): **Kapılarla UART, Adım 1: Verici**, **Adım 2: Alıcı** ve **Adım 3: Yankı**. Sonuç bit başına 4
saat çevrimiyle 8N1 çalışır ve TX dalga biçimi UART parçasınınkiyle bit bit aynıdır (`npm run test:terminal` bunu
denetler).

## Hatta ne gider

Bir bayt, her biri N saat çevrimi (burada N = 4) tutulan 10 bitlik bir çerçeve olarak gider:

```
boşta 1 | başlangıç 0 | d0 d1 d2 d3 d4 d5 d6 d7 | dur 1 | boşta 1 ...
```

Hat 1'de bekler. Başlangıç bitinin 0'ı alıcıya bir bayt geldiğini söyler; dur biti 1 hattı bekleme düzeyine geri
getirir, böylece sonraki başlangıç biti yine bir 1 -> 0 kenarı olur.

## Adım 1: verici

1. **Baud vuruşu.** 2 bitlik bir sayaç koyun (baud sayacı). CT = 1 iken 0, 1, 2, 3 sayar; elde çıkışı C, 3'te iken
   1'dir. TICK = C VE BUSY her 4 çevrimden birinde 1 çevrim 1 olur: bir bit süresi.
2. **BUSY.** Bir J-K flip-flop: J = WR, K = DONE. Boştayken (Q = 0) WR onu kurar; meşgulken J bir şey değiştirmez
   (J = 1, K = 0 1'i korur), DONE onu sıfırlar.
3. **START.** START = WR VE (BUSY değil): flip-flop'un Q' çıkışını kullanın. START iki sayacı da 0 ile yükler (LD =
   START, D = sabit 0) ve çerçeveyi yükler.
4. **Çerçeve yazmacı.** 10 aşamalı, 1 bit genişliğinde, paralel yüklemesi açık bir kaydırmalı yazmaç. OUT son aşamadır
   (aşama 9); bu yüzden aşama 9'a başlangıç bitini (GND), aşama 8..1'e veri bitleri 0..7'yi (bir ayırıcı 8 bitlik
   DIN'i bitlerine açar) ve aşama 0'a dur bitini (VCC) yükleyin. IN = VCC, böylece çerçevenin arkasından birler
   gelir. SH = TICK.
5. **Bit sayacı.** CT = TICK olan 4 bitlik bir sayaç gönderilen bitleri sayar. 9'da (bit 3 ve bit 0'ın ikisi de 1;
   9'a kadar böyle tek değer bu: bir ayırıcı ve bir VE kapısı) hatta dur biti vardır; o anki TICK DONE olur.
6. **TX.** TX = OUT VEYA (BUSY değil). Boştayken hat, yazmacın sıfır tuttuğu açılışta bile 1'dir.
7. **Basış başına bir WR.** Bir basma düğmesi birçok saat çevrimi basılı kalır. Bir D flip-flop önceki çevrimin
   düzeyini tutar; WR = düğme VE (o flip-flop'un Q'su değil) her basışta tam bir çevrim 1 olur.

Zamanlama denetimi: WR kenarında yazmaç yüklenir ve OUT başlangıç bitini gösterir. Baud sayacı 0, 1, 2, 3 gider;
4. kenarda TICK bit 0'ı kaydırır. 10 kaydırmadan (40 çevrim) sonra DONE, dur bitinin bittiği kenarda BUSY'yi sıfırlar;
UART parçasının TXBUSY'sinin düştüğü kenarla aynı.

## Adım 2: alıcı

1. **Başlangıç algılama.** Bir DEĞİL kapısı RX'in tersini verir. Bir J-K flip-flop BUSY: J = RX değil, K = END.
   START = RX değil VE (BUSY değil): boştayken görülen ilk 0.
2. **Ortadan örnekle.** START 2 bitlik baud sayacını 2 ile yükler (sabit 2). İki kenar sonra 3'tedir: SAMPLE = C VE
   BUSY başlangıç bitinin ortasına, sonra her 4 çevrimde bir her bitin ortasına düşer.
3. **Bitleri içeri kaydır.** 9 aşamalı, 1 bit genişliğinde bir kaydırmalı yazmaç (paralel çıkışlar açık): IN = RX,
   SH = SAMPLE. Her örnek aşama 0'a girer ve eskileri ileri iter.
4. **Örnekleri say.** START'ın 0 ile yüklediği 4 bitlik bir sayaç, CT = SAMPLE: 0 başlangıç biti, 1-8 veri bitleri,
   9 dur biti. END = SAMPLE VE (sayı = 9).
5. **Baytı tut.** END kenarında dur biti henüz içeri kaymamıştır: aşama 0 d7'yi ... aşama 7 d0'ı tutar. Bir ayırıcı
   aşama 7..0'ı 8 bitlik bir veri yoluna birleştirir (bit i, aşama 7 - i'den) ve EN = END olan 8 bitlik bir yazmaca
   verir: DOUT.
6. **RXAV.** J = END, K = RD olan bir J-K flip-flop: bayt okunana dek açık.

Bu alıcı başlangıç bitini yalnız örnekleme anıyla denetler, dur bitine bakmaz; UART parçası ayrıca RX'teki bir
parazidi (başlangıç biti yok) ve çerçeve hatalarını (FERR) işaretler, baytları bir FIFO'da tutar.

## Adım 3: yankı

Alıcının DOUT'unu vericinin DIN'ine bağlayın ve bir VE kapısı ekleyin: ECHO = RXAV VE READY (READY = vericinin BUSY
değili). ECHO alıcının RD'sini ve vericinin WR'sini sürer; böylece alınan bayt okunduğu kenarda geri gönderilir. Bir
Terminal bağlayın (seri, bit başına 4 saat çevrimi, yerel yankı kapalı): TX'i alıcıya, vericinin TX'i onun RX'ine.
Ekranına tıklayın ve yazın.

## Başka hızlar

b bitlik bir baud sayacı N = 2^b'ye böler: b = 3 bit başına 8 çevrim verir. Alıcının baud sayacını 2 yerine
N - floor(N / 2) ile yükleyin; böylece eldesi başlangıç kenarından floor(N / 2) kenar sonra gelir (N = 4: 2; N = 8: 4).
Terminal'i de aynı N'e ayarlayın. 2'nin kuvveti olmayan bir N için elde yerine sayacı N - 1 ile karşılaştırın (bir
karşılaştırıcı ve bir sabit) ve her vuruşta geri yükleyin.
