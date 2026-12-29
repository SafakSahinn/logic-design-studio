# v5 GPU 3b. aşama: kapı düzeyinde bir 3B köşe noktası dönüşümü (özet)

Durum: **bitti** (2026-12-29). Ayrıntılar ve karar tablosu: [v5-gpu-xform.md](v5-gpu-xform.md). Programlama ve yapı:
[xform3d.tr.md](../xform3d.tr.md).

Yalnızca kapı kütüphanesinin parçalarından (1 bitlik kapılar, D flip-floplar, ayırıcılar ve kütüphane IC'leri) kurulmuş
bir çip: bir köşe noktasını konsolun 32 x 32 ekranında bir noktaya çevirir (eye = M v + T, ardından perspektif bölmesi).
Kapı düzeyindeki 2B GPU konsolunun genişleme yolunda yuva 2'dedir (`0xF000_1400`) ve yalnızca hesaplar: işlemci
noktaları okur ve 2B GPU'ya iletir.

- Çip `XFORM3D` (`src/presets/rv32i/gates/xform3d.ts`, `sub_rv32i_xform3d_gate_v1`): 17 kütüphane IC'sinde 717 kapı
  ve 240 D flip-flop; en büyük sayfa 55 parça.
- Kararlar: **sıralı çarpıcı** (kullanıcının seçimi): tek bir 24 bitlik toplayıcı, köşe bitleri üzerinde kaydır-topla
  (Horner, en anlamlı bit önce); perspektif bölmesi aynı toplayıcıda **onarmalı bölücü** ile, beş adımda. Matrisi
  işlemci gönderir (sinüs ROM'u yok: C'deki 65 öğelik bir tablodan `xform_rotate`). Matris işaretli 2.8, köşe noktası
  ve öteleme işaretli 4.6, her yazmaç üç 10 bitlik alan. Göz uzayı 2^-14 biriminde tam (|eye| < 2^20), yuvarlama yalnız
  bölmede: X = 16 + floor(32 x / z), Y = 15 - floor(32 y / z) (odak uzaklığı 32, Y yukarı). İşaretli bölme birler
  tümleyeniyle yapılır: N < 0 için floor(N / D) = ~floor(~N / D), yalnız XOR kapıları.
- Sonuç tek sözcük: 4:0. bitlerde X, 9:5'te Y (2B GPU'nun X0, Y0 alanları), 29:10'da z, 30. bit OFF (z < 0,25 ya da
  ekranın dışı), 31. bit BUSY. Okuma yolu yalnız flip-floplardan gelir: adrese bağlı bir çoklayıcı, işlemcinin
  adresinden yükleme verisine aynı vuruşta dönen bir yol olurdu.
- 103 vuruş bir köşe noktası: Z, Y, X satırları; her biri 30 çarpma ve 1 öteleme vuruşu; Y ve X'e beşer bölme vuruşu.
  Boşta hiçbir flip-flop değişmez (etkinleştirmeler START ya da BUSY).
- Yolda bulunan hız düzeltmesi: ilk çip çekirdekte iç içe (düzleştirilmeden) çalışıyordu, derlenmiş kapı adasının
  dışında kaldı ve GPU konsolu 15,9'dan 4,1 kHz'e düştü. Sebep `kernel/flatten.ts`'in iki kuralı: durumlu bir IC'nin
  bir giriş portu ya yalnız flip-flop uçlarına ya yalnız kapılara gitmeli; durumlu bir IC'nin içinde bir iç IC'nin iki
  portu aynı ağda olmamalı. XF-OUT'un etkinleştirmeleri artık kapılardan geliyor; test her flip-flopun düzleştiğini
  denetliyor. Sonra: 16,7 kHz, ada testi 0 fark, 0 askıya alma.
- Testler: `npm run test:v5-xform3d` (modele karşı tam aritmetik 201.681 dönüşüm; tezgâhta çip modele karşı her
  vuruşta 60.000 vuruş; sayfa kuralları; en ve tr sözlük girdileri; iki el mutasyonu yakalanıyor), `npm run
  test:rv32i-games` işi `xform3dPoints` (C'de 64 köşe noktasının her sonucu, ekrana çizilen noktalar ve 2B GPU'ya
  gönderilen bir küpün 12 kenarı referansın resmine eşit), ada testi `ISLAND_GPU2D=1`.
- Sıradaki (birleştirmede): iki çipi birlikte kullanan dönen küp örneği (2B GPU'nun dolu üçgenleri, işlemcinin ekran
  noktalarının dönüş yönünden arka yüz ayıklaması, z'ye göre sıralama).
