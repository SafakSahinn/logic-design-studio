# Standart parçalardan VGA görüntüsü

Logic Design Studio'da hazır VGA parçaları var (**VGA zamanlama üreteci**, **VGA metin denetleyicisi** ve **VGA
monitör**). Bunlar kullanılmak için var. Bu rehber, içlerinde sihirli bir şey olmadığını gösteriyor: zamanlama
üreteci de bir metin modu da sayaçlardan, karşılaştırıcılardan, kapılardan ve belleklerden kurulabilir ve sonuç
saat saat aynı sinyaldir. Bitmiş iki devre örneklerde (Müzik ve grafik) duruyor:

- **Sayaç ve karşılaştırıcılarla VGA zamanlaması** (`vga_timing_gates`)
- **Sayaç, ROM ve bit seçiciyle VGA metni** (`vga_text_gates`)

`npm run test:vga` ikisini de hazır parçaların yanında çalıştırır ve HS, VS, DE, X, Y ile her pikselin her saatte
aynı olduğunu denetler.

## 1. VGA sinyali nedir

Bir VGA monitörü beş tel alır: HS (yatay eşzamanlama), VS (dikey eşzamanlama) ve üç renk R, G, B. Kaynak resmi her
saatte bir piksel olarak, satır satır, soldan sağa, yukarıdan aşağıya gönderir. Koordinat göndermez; satırın ve
karenin başını monitör eşzamanlama darbelerinden bulur.

Bir satır, görünen piksellerinden uzundur. Örneklerdeki küçük 80x60 modunda:

| Satırın bölümü | Piksel | X |
| --- | --- | --- |
| görünen | 80 | 0 .. 79 |
| ön boşluk (front porch) | 2 | 80 .. 81 |
| eşzamanlama darbesi (HS etkin) | 12 | 82 .. 93 |
| arka boşluk (back porch) | 6 | 94 .. 99 |
| **toplam** | **100** | |

Kare de satır cinsinden aynı biçimdedir: 60 görünen, 1 ön boşluk, 1 darbe (VS etkin), 4 arka boşluk: 66 satır.
Boşluklarda ve darbelerde (*karartma* süresinde) renk siyah olmalıdır. Gerçek 640x480 modu da aynıdır, yalnız sayılar
büyüktür (satır başına 800 saat, 525 satır, 25,175 MHz piksel saati); VGA zamanlama üretecinin mod listesinde
hepsi var.

640x480'in darbeleri *negatiftir*: HS hep 1'dir, darbe sırasında 0 olur. Monitör kutupluluğu kendisi bulur (darbe,
kısa kalan seviyedir).

## 2. Zamanlama üreteci

Boş bir sayfada kurun:

1. **Saat.** Bir saat koyun. Her yükselen kenar bir pikseldir.
2. **X sayacı.** 7 bit genişliğinde bir sayaç koyun (100 için 7 bit gerekir). Üst sınır (hex) değerini 63 yapın,
   yani 99: sayaç 99'dan 0'a döner. Saati bağlayın. X, pikselin satırdaki yeridir.
3. **Y sayacı.** İkinci bir sayaç koyun, 7 bit, üst sınır (hex) 41 (65). Aynı saati bağlayın ve X'in elde (carry)
   çıkışını Y'nin sayma izni girişine bağlayın: Y yalnız X'in döndüğü saatte, yani satırda bir kez sayar.
4. **Çözücüler.** Her sinyal X ya da Y hakkında bir sorudur: "X 82'den küçük mü?". Bunu bir sabitle karşılaştırılan
   bir karşılaştırıcı cevaplar. Bir sabit (7 bit, 82) ve bir karşılaştırıcı koyun (7 bit, **işaretsiz**:
   karşılaştırıcı varsayılan olarak işaretlidir ve işaretli 7 bitlik 99 negatiftir). X'i A'ya, sabiti B'ye bağlayın;
   `<` çıkışı "X < 82" olur. Altı tane yapın: X < 82, X < 94, X < 80, Y < 61, Y < 62, Y < 60.
5. **HS.** Darbe 82 <= X < 94 aralığıdır. HS negatif olduğundan darbenin içinde 0 olmalıdır:
   HS = (X < 82) VEYA DEĞİL (X < 94). İkinci girişi tersli 2 girişli bir VEYA kapısı kullanın.
6. **VS.** Aynısı Y ile: VS = (Y < 61) VEYA DEĞİL (Y < 62).
7. **DE (görüntü izni).** DE = (X < 80) VE (Y < 60). Görünen piksellerde 1'dir.
8. **Renk.** DE 0 iken siyah olduğu sürece her şey olur. Örnek R = X'in 6..3 bitleri, G = Y'nin 5..2 bitleri
   (ayırıcılarla), B = sabit 8 alır ve her birini DE ile VE'ler (bir bit genişletici DE'yi 4 bite çoğaltır).
9. **Monitör.** Renk başına 4 bitlik bir VGA monitör koyun. Saati CLK'ye, sonra HS, VS, R, G, B'yi bağlayın.
10. **Çalıştırın.** Benzetimi hızlı moda (derlenmiş çekirdek) alın ve saati en yüksek hızında başlatın. İki kare
    sonra monitör "80x60" yazar ve resmi gösterir. Ondan önce aradığını söyler: önce bir satırı ve bir kareyi
    ölçmesi gerekir.

Monitörün yanlış bir sinyale ne yaptığını denemeye değer: çalışırken bir sabiti değiştirin (örneğin 94'ü 95). Satır
yine 100 saattir ama darbe uzar; monitör yeniden kilitlenir. X'in üst sınırını 62 hex (98) yapın: satır uzunluğu
hiçbir moda uymaz; monitör önce kayar, sonra "aralık dışı" der ve sinyal görünümünü gösterir.

## 3. Kendi başına bir parça yapmak

X sayacından üç kapıya kadar her şeyi seçin ve bir alt devre yapın (CLK girişi; HS, VS, DE, X, Y çıkışları). Metin
örneği tam olarak bu tümdevreyi (`VGA timing 160x120`) 160x120 modu için kurulmuş olarak kullanır: satır başına 200
saat (160 + 4 + 24 + 12) ve 132 satır (120 + 3 + 1 + 8).

## 4. Bir metin modu

Metin modunda bellekte piksel değil karakter durur. 160x120 ekran 8 piksellik 20 sütun ve 8 satırlık 15 satırdır.

1. **Koordinatları bölün.** Ayırıcılarla: X'in 2..0 bitleri karakterin içindeki piksel (`px`), 7..3 bitleri sütun;
   Y'nin 2..0 bitleri karakterin içindeki satır (`gy`), 6..3 bitleri metin satırı.
2. **Karakter belleği.** Satır ve sütunu bir adreste birleştirin: `satır * 32 + sütun` (satır 8..5 bitlerinde, sütun
   4..0 bitlerinde; 20 yerine 32 almak çarpıcı gerektirmez, bedeli satır başına 12 kullanılmayan hücredir). 512 x 8
   bitlik bir ROM karakter kodlarını (ASCII) tutar. Devre metni yazacaksa ROM yerine RAM kullanın.
3. **Yazıtipi belleği.** Her karakter 8 piksellik 8 satırdır. Karakter kodunu ve `gy`'yi bir adreste birleştirin:
   `kod * 8 + gy` (kod 10..3 bitlerinde, gy 2..0 bitlerinde). 2048 x 8 bitlik bir ROM yazıtipini tutar; bir satırın 7.
   biti en soldaki pikseldir. Örnek, metin denetleyicisinin kendi yazıtipini kullanır.
4. **Pikseli seçin.** Bir bit seçici (8 veri biti, grup başına 1 bit) yazıtipi satırının `7 - px` bitini seçer; 3 bit
   için `7 - px` yalnızca DEĞİL px'tir.
5. **Karartın.** Pikseli DE ile VE'leyin ve her renk için 4 bite çoğaltın: siyah üstüne beyaz yazı.
6. **Monitör.** HS ve VS doğrudan zamanlama tümdevresinden gelir.

Bu yolun sayaçlardan sonraki her parçası birleşiktir (combinational), dolayısıyla piksel HS ve VS ile aynı saate aittir.
Hazır metin denetleyicisi de aynısını yapar; ikisinin saat saat aynı sinyali vermesinin nedeni budur.

### Kaydırmalı yazmaçlı sürüm

Gerçek metin donanımı yazıtipi satırını her karakterde bir kez bir kaydırmalı yazmaca yükler ve her saatte bir piksel
dışarı kaydırır, çünkü belleklerin her piksel için okunmaya vakti yoktur. Kaydırmalı yazmaçla yazıtipi satırı bir
karakter önceden getirilmeli, HS, VS ve DE de aynı sayıda saat geciktirilmelidir (birkaç D flip-flop); yoksa resim
sağa kayar. Bu sürüm iyi bir alıştırmadır; metin denetleyicisiyle saat saat aynı değildir, bu yüzden örnekler bit
seçici kullanır.

## 5. Hız

Benzetici bu devreleri hızlı modda derlenmiş çekirdeğinde çalıştırır. Test makinesinde hazır parçalarla saniyede
yaklaşık 115.000, standart parçalardan kurulan devrelerle yaklaşık 70.000 piksel işlenir. 80x60'lık bir kare 6.600
saattir (saniyede yaklaşık 17 ve 10 kare), 160x120'lik bir kare 26.400 saat (yaklaşık 4 ve 2,5). 640x480 (karede
420.000 saat) çalışır ama kare başına birkaç saniye sürer. Kurarken ve hata ayıklarken küçük modları kullanın;
zamanlama her modda aynıdır, yalnız sayılar değişir.
