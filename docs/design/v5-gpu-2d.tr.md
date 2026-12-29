# v5 GPU aşama 1, 2 ve 3a: kapı düzeyinde 2B çizici (özet)

Durum: **aşama 1 bitti** (2026-12-29), **aşama 2 (sprite'lar) bitti** (2026-12-29), **aşama 3a (dolu üçgenler) bitti**
(2026-12-29). Ayrıntılar İngilizce belgede:
[v5-gpu-2d.md](v5-gpu-2d.md). Kullanım ve kurulum: [gpu2d.tr.md](../gpu2d.tr.md).

- **Ne:** Yalnız kapı kitaplığının parçalarıyla (1 bitlik kapılar, D flip-flop'lar, ayırıcılar, kitaplık IC'leri)
  kurulmuş bir 2B GPU. Kapı düzeyindeki RV32I oyun konsolunun genişleme yolunda 1. yuvada durur. 32 x 32 ekranda
  dikdörtgen doldurur, çizgi ve 8 x 8 sprite çizer, üçgen doldurur. Saat çevrimi başına bir piksel üretir, bu sırada CPU programına
  devam eder.
- **Yonga:** `GPU2D` (`src/presets/rv32i/gates/gpu2d.ts`, üçgen birimi `gates/gpu2dTri.ts`'de, IC kimliği
  `sub_rv32i_gpu2d_gate_v3`) 40 kitaplık IC'sinden oluşur, 2.627 kapı ve 489 D flip-flop içerir (aşama 1: 776 kapı, 125
  flip-flop; aşama 2: 1.444 kapı, 389 flip-flop). En büyük sayfasında 53 parça var.
- **Hazır devre:** `rv32i_gate_gpu2d`, "Kapı Düzeyinde RV32I Oyun Konsolu + 2B GPU (v5 önizleme)". ROM'unda "2B GPU"
  örneği yüklüdür. Aşama 2 örneğe iki resimli bir istilacı, aşama 3a iki üçgenden dönen bir kare ekledi.
- **Komut:** Tek bir 32 bitlik yazma. X0, Y0, X1, Y1 alanları 5'er bit, renk 4 bit, LINE 24. bittir. Komutlar dört
  kelimelik bir kuyrukta bekler. Her komut bir kurulum çevrimi alır, sonra her çevrimde bir piksel çizer. Çizgiler 3B
  yonganın Bresenham'ıyla adım adım aynıdır.
- **Sprite'lar (aşama 2):** Üç tasarım tartıldı: (A1) yongada bir bitlik sprite'lar, (A2) yongada 4 bitlik renkli
  sprite'lar, (B) RAM'den ekrana blok kopyalayan blitter. Kullanıcı **A1**'i seçti.
  - Bellek: 4 sprite x 8 satır x 8 bit = 256 D flip-flop (GPU-SPRITES, dört GPU-SPR8). Şablon değişmedi.
  - ROW komutu (26. bit): bir yazma bir satır. Çizimlerle aynı kuyruktan geçer, bu yüzden önceden kuyruğa girmiş bir
    sprite eski satırıyla çizilir. Adres biti gerekmez.
  - SPRITE komutu (25. bit): sol üst köşesi (X0, Y0), sprite N 11:10 bitlerinde. Kapladığı dikdörtgen olarak çiziciye
    verilir (GPU-SPRCMD). Değişen tek şey PWE'dir: `SPRITE değil VEYA MASK`. 0 bitleri dahil 64 çevrim sürer.
  - Renk çizim komutuyla gelir. Arka plan rengiyle yeniden çizmek yalnız sprite'ın piksellerini siler.
  - Sağ ve alt kenarda kesilir: X1, Y1 = min(X0 + 7, 31), min(Y0 + 7, 31) (GPU-END).
  - 7. bit en soldaki pikseldir. Öncelik sırası ROW, SPRITE, LINE.
  - Değişen IC'ler yeni kimlik aldı (yonga `..._v2`, kuyruk `gpu_queue27`). Böylece kitaplıkta aşama 1'in kopyası
    varsa üzerine yazılmaz.
  - Hız düşmedi: başsız ölçümde 18.8 kHz yerine 19.2 kHz (ölçüm gürültüsü içinde aynı).
- **Üçgenler (aşama 3a):** Kullanıcının kararı: aynı yonganın bir komutu, iki yazmayla (üç köşe 5 + 5 bit ve bir renk
  34 bit eder). İki kelime de aynı kuyruktan geçer, böylece üçgen diğer komutlarla sırasını korur.
  - Kelimeler: TRI = 27. bit, 24. bit (LINE'ın yeri) ikisini ayırır. İlk kelime (24. bit = 0) 0. ve 1. köşeleri
    19:0 bitlerinde getirir, bir çevrimlik kurulumda VERT'e (20 flip-flop) yazılır. İkinci kelime (24. bit = 1) 2.
    köşeyi 9:0'da, rengi 23:20'de getirir ve çizer. Kuyruk 28 bit oldu.
  - Öncelik: TRI, ROW, SPRITE, LINE. TRI kelimesi yalnız 27., 24. bitleri ve kendi alanlarını okur.
  - Dolgu kuralı: köşeler piksel merkezleridir. 0 -> 1, 1 -> 2, 2 -> 0 kenarlarının kenar fonksiyonları
    E_i = DX_i (y - py) - DY_i (x - px) için T_i = E_i > 0 ya da (E_i = 0 ve kenar sahibi: DY < 0, ya da DY = 0 ve
    DX > 0) üçünde de 1 ya da üçünde de 0 ise piksel içeridedir. Bu, köşeleri piksel merkezinde olan 3B yonganın
    tarayıcısıyla (render.ts) aynı sol üst kuralıdır: ortak kenarlı iki üçgen bir pikseli asla ikisi birden çizmez,
    boşluk da bırakmaz. "Üçü ya da hiçbiri" alanın işaretini bilmeden iki dönüş yönünü de kabul eder. Alanı sıfır olan
    üçgen hiçbir şey çizmez, yalnız üç eşit köşe kendi pikselini çizer (belgelendi). Sıfır alan algılayıcısı ya da
    alan çarpımı gerekmedi.
  - Yürüyüş: çizici sınır kutusunu dikdörtgen olarak yürür (GPU-MINMAX3), PWE yalnız INSIDE iken. GPU-DRAW değişmedi.
  - Kenar adımı: her kenarda iki 12 bitlik yazmaç, E ve EROW (satırın ilk pikselindeki E). X adımı -DY, satır adımı
    EROW + DX ekler. Kenar başına iki ADD12; çarpıcı yok.
  - Başlangıç değerleri: beş kurulum çevriminde kaydır ve topla (GPU-PHASE, GPU-BSEL). k. evrede, bit j = 4 - k ile
    E <- 2 E + (px_j - XMIN_j) DY + (YMIN_j - py_j) DX. Beşinden sonra E, (XMIN, YMIN)'deki kenar fonksiyonudur.
    Beşinci çevrim aynı zamanda çizimin kurulumudur.
  - Genişlikler: DX, DY 6 bit; E 12 bit, işaretli. |DX|, |DY| <= 31 ve yürüyüşün eriştiği her nokta her eksende p'ye
    en çok 31 uzakta olduğundan |E| <= 31 x 31 + 31 x 31 = 1.922 < 2.048. Kurulumun ara toplamları da bu sınırın
    içindedir.
  - Bedel: bir üçgen 1 + 5 kurulum çevrimi, sonra sınır kutusunun her pikseli için bir çevrim. CPU'ya bedeli boyutu ne
    olursa olsun iki yazmadır.
  - Kimlikler: yonga `sub_rv32i_gpu2d_gate_v3`, kuyruk `gpu_queue28`. GPU-SPRCMD, GPU-SPRITES ve GPU-DRAW değişmedi,
    kimliklerini korudular.
  - Üçgen birimi 1.183 kapı ve 100 flip-flop ekledi. Başsız hız aynı makinede, aynı gün: önce 15.9 kHz, sonra 15.8 kHz
    (gürültü içinde aynı; aşama 2'nin 19.2 kHz'i başka bir günün ölçümüydü).
- **Ekranı paylaşma:** CPU'nun piksel yazması önceliklidir. O çevrimde STALL sinyali GPU'yu bekletir.
- **Yol üstünde bulunan hız hatası:** Şablonun `MMIO read` çoklayıcısının boşta kalan girişleri z okuyordu. Saat
  kenarından sonra adres otururken bu z, CPU'nun yükleme yoluna ulaşıyordu. Derlenmiş kapı adası her seferinde askıya
  alınıp baştan kuruluyordu. `closeMmioRead` artık boş girişleri tek bir sabit 0'a bağlıyor.
  - GPU konsolu (ada, wasm): 0.1 kHz → 18.9 kHz
  - Kapı düzeyindeki Snake: 19.1 kHz → 26.8 kHz
  - Uygulamada (aşama 1, `npm run build` sonrası): 15.5 kHz. Düzeltmeden önce derlenmiş eski bir `dist/` 0.3 kHz
    veriyordu: ölçmeden önce yeniden derle.
- **Testler:**
  - `npm run test:v5-gpu2d`: 1.048.576 çizginin tamamı, 3.000 dikdörtgen ve 1.024 konumun her birinde bir sprite
    denetlenir. Yonga, 60.000 çevrim boyunca (sprite satırları ve sprite'lar dahil) her çevrimde modelle
    karşılaştırılır. Her IC'nin en ve tr sözlük girdileri de denetlenir. Aşama 3a: sade bir kenar fonksiyonu
    dolgusuna karşı 12.000 rastgele üçgen (ince, bozuk, köşeleri ekran kenarında, iki dönüş yönü), ortak kenarlı
    4.000 üçgen çifti, yonga koşusunda üçgen kelimeleri. Elle üç bozma denendi, üçü de yakalandı ve geri alındı.
  - rv32i-games: `gpu2dDraw` (şekiller, sprite'lar, üçgenler, aralarda değişen satırlar, CPU pikselleri),
    `gpu2dSample` (istilacı iki resminden biri olmalı, dönen karenin iki üçgeni modelinki gibi) ve `gpu2dImage`
    işleri.
  - `ISLAND_GPU2D=1` ile `tests/v5-compiled/island.mjs`.
- **Sıradaki:**
  - istenirse ileride blitter (veri RAM'ine bir DMA okuma kapısı gerekir);
  - ayrıca kurulan bir 3B dönüşüm yongası (döndürme ve izdüşüm, sıralı çarpıcı), aynı konsolun 2. yuvasında, bu
    üçgenleri besleyecek.
