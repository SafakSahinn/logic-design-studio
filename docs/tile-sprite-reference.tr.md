# Standart parçalardan karo ve hareketli nesne görüntü çipi kurmak

Yerleşik **Karo ve Hareketli Nesne Grafik İşlemcisi** oyunlar için hazır bir parçadır. Bu rehber aynı fikrin
küçültülmüş bir sürümünü yalnızca araç kutusundaki standart parçalarla (sayaçlar, ROM'lar, ayırıcılar, bir bit seçici,
çıkarıcılar, kapılar, çoklayıcılar ve bir RGB video) kurar; böylece böyle bir çipin içinin nasıl çalıştığını
görebilirsiniz. Adımları iki örnek devre izler:

* **Standart Parçalardan Karo ve Nesne Görüntüsü, Adım 1** (`tilesprite_ref_step1`): ışın ve karo arka planı.
* **Standart Parçalardan Karo ve Nesne Görüntüsü, Adım 2** (`tilesprite_ref_step2`): artı öncelikli iki hareketli nesne.

Küçültülmüş tasarım, aynı karolar, harita, palet ve nesne konumları için yerleşik çipin çizdiğinin tıpatıp aynısını
çizer (`npm run test:tilesprite` bunu piksel piksel denetler).

| | Başvuru tasarımı | Yerleşik çip |
| --- | --- | --- |
| Ekran | 64 x 64 | 256 x 240 ya da 256 x 192 |
| Karo haritası | 8 x 8 karo, kaydırma yok | 32 x 32 karo, kenarlardan dolanan X / Y kaydırma |
| Karolar | 16 karo, piksel başına 2 bit | 256 karo, piksel başına 4 bit |
| Palet | 4 arka plan + 4 nesne rengi | 8 palet x 16 renk |
| Hareketli nesneler | 2 tane, 8 x 8, sabit öncelik | 64 tane, 8 x 8 ya da 8 x 16, çevirme, BEHIND, satır sınırı |
| Resim | RGB videoya piksel piksel boyanır (yırtılabilir) | dikey boşlukta kilitlenir |

## Adım 1: ışın ve arka plan

1. **Piksel saati.** Bir *Saat* koyun. Her saat kenarı bir piksel çizer.
2. **Işın.** İki 6 bitlik *Sayaç*: X (sütun) her saatte sayar; Y (satır) aynı saati alır, sayma izni (CT) X'in elde
   çıkışına bağlıdır, yani satırda bir kez sayar. Bir kare 64 x 64 = 4096 saattir.
3. **Işını bölün.** X'e bir *Ayırıcı* X[2:0] (karo içindeki piksel) ve X[5:3] (karo sütunu) verir; Y'ye bir diğeri
   Y[2:0] (karo içindeki satır) ve Y[5:3] (karo satırı) verir.
4. **Karo haritası.** X[5:3] ile Y[5:3]'ü ters çevrilmiş (180° döndürülmüş) bir ayırıcıyla 6 bitlik bir adreste
   birleştirin: bit 2:0 = sütun, 5:3 = satır. 6 adres bitli, 4 veri bitli bir *ROM* her harita hücresinin karo
   numarasını tutar.
5. **Desen ROM'u.** Y[2:0]'ı (bit 2:0) ve karo numarasını (bit 6:3) 7 bitlik bir adreste birleştirin. 16 veri bitli bir
   *ROM*'un her sözcüğü bir karonun bir satırıdır: 2 bitlik 8 piksel, i. piksel 2i+1:2i bitlerinde.
6. **Pikseli seçin.** Seçme girişinde X[2:0] olan bir *Bit Seçici* (veri 16 bit, 2 bitlik gruplar) o anki pikselin
   2 bitlik rengini verir.
7. **Palet.** Rengi (bit 1:0) ve sabit bir 0'ı (bit 2) 12 bitlik sözcükler tutan bir *ROM*'un 3 bitlik adresinde
   birleştirin: 12 bit RGB, `0x0RGB`. Renk 0 gökyüzüdür (zemin rengi).
8. **Ekran.** 64 x 64 (Özel) ve 12 bit RGB renk modeline ayarlı bir *RGB Video*: X ve Y sayaçlardan, DATA palet
   ROM'undan, WE sabit 1, CLK saatten. Her kenarda ışının üstünde olduğu pikseli boyar.

Devre çalışırken harita ya da desen ROM'unda bir sözcüğü değiştirin (Hex Bellek ya da çift tıklama): resim,
ışının bir sonraki geçişinde değişir.

## Adım 2: öncelikli iki hareketli nesne

Her nesne için (numara n, konum SX, SY):

1. **Işın nesnenin neresinde?** İki 6 bitlik *Çıkarıcı*: dx = X - SX ve dy = Y - SY.
2. **Kutunun içinde mi?** Çıkarma borç vermediyse (X >= SX) ve fark 8'den küçükse (bit 5, 4 ve 3 sıfır) ışın
   içeridedir. dx'i dx[2:0], dx[3], dx[4], dx[5] olarak ayırın; borç çıkışı, dx[3], dx[4], dx[5] üzerinde 4 girişli bir
   *NOR* tam içerideyken 1 olur. Aynısı dy için.
3. **Nesnenin pikseli.** 8 sözcüklük, 16 bitlik bir *ROM* nesnenin resmini tutar, satır dy[2:0]; dx[2:0] ile bir
   *Bit Seçici* 2 bitlik rengini verir.
4. **Görünür mü?** Renk 0 saydamdır: iki renk bitinin *OR*'u "saydam değil" der; içeride-X, içeride-Y ve saydam-değil
   üzerinde 3 girişli bir *AND* nesnenin burada göründüğünü söyler.

Sonra öncelik, çipin yaptığı gibi (nesne 0, nesne 1'in önünde, ikisi de arka planın önünde):

5. 2 girişli bir *Çoklayıcı* (2 bit genişlik) nesne 1 görünürken arka plan rengi yerine nesne 1'in rengini seçer;
   ikincisi nesne 0 görünürken onun yerine nesne 0'ın rengini seçer.
6. İki görünür sinyalinin *OR*'u palet adresinin 2. bitidir: palet sözcükleri 4-7 nesne renkleridir.

Örnek, nesne 0'ı piksel saatiyle çalışan, sayma izni X ve Y elde çıkışlarının AND'i olan 6 bitlik bir **kare sayacıyla** oynatır; sayaç yalnızca karenin son pikselinde bir adım atar (tek saat kullanın: Y elde çıkışı gibi mantıktan üretilen bir saat, gerçek saatteki parçalarla yarışır). Nesne 1'i iki
6 bitlik **anahtarla** oynatır.

## Deneyebilecekleriniz

* Kaydırma ekleyin: X ile harita / desen okuması arasına bir toplayıcı (X + SCROLL_X), Y için de aynısı.
* Bir nesneyi çevirin: FLIP_H biti 1 iken dx[2:0]'ı 111 ile XOR'layın.
* Üçüncü bir nesne ekleyin: bir nesne bloğu daha ve öncelik zincirine bir çoklayıcı daha.
* Yırtılmayı durdurun: nesne konumlarını yalnızca ışın son satırdayken yüklenen yazmaçlara alın.
* Kendi bloğunuzu yapın: nesne bloğunun parçalarını seçip bir IC olarak paketleyin (IC Paketle), sonra iki kez kullanın.

## Hız

Küçültülmüş tasarım piksel başına bir saat ister: karede 4096 saat. Masaüstü uygulamada Hızlı zamanlama kipinde (örnek devreler
yüklenince bu kipe geçer) adım 1 yaklaşık 74 kHz, adım 2 yaklaşık 40 kHz çalıştı (saniyede yaklaşık 18 ve 10 kare); Parça
gecikmeleri kipinde çok daha yavaştır. Yerleşik çip ise her dikey boşlukta bütün bir kareyi oluşturur ve yolunun
hızında çalışır.
