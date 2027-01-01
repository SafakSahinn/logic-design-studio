# OS makinesinde Doom: adım 0 (ölçüm)

Durum: 2027-01-01'de ölçüldü. Plan: Doom planının 0. adımı (aygıtları kurmadan önce ölç). Yeniden üretmek için
`npm run measure:doom` (`tests/doom-step0`, bkz. §5).

## 1. Ne çalıştı

- **Program:** doomgeneric (github.com/ozkl/doomgeneric, `e257a095` commit'i), 320 × 200, 8 bitlik palet
  (`CMAP256`). Paketteki clang ile RV32IM + Zicsr + Zifencei için `-O2` ile derlendi. İşletim sisteminin yerini
  platform katmanı (`tests/doom-step0/dg_lds.c`) ve kendi küçük libc'miz tutuyor (`libc.c`: 16550 üzerinde konsol,
  salt okunur bellek dosyası olarak WAD, basit bir bellek ayırıcı, printf). Kayan noktalı yazılım işlemleri ve 64
  bitlik bölme LLVM compiler-rt'den geliyor. Doom kayan noktayı yalnız ölçülen yolun dışında kullanıyor (menüdeki fare
  hızı kutusu, timedemo sonuç satırı).
- **Makine:** OS makinesinin komut düzeyindeki modeli, profil V, çıplak M kipi, 64 MB RAM (profilin üst sınırı).
  MTIME komut zaman tabanında (çalıştırma her seferinde aynı sonucu verir), Node'da ekransız.
- **Veri:** Freedoom 0.13.0 `freedoom1.wad` (28,8 MB). Ölçüm betiği onu RAM'de `0x8200_0000`'a yerleştiriyor.
- **İş yükü:** `-timedemo demo1` (E1M6, 7117 tik). Timedemo her oyun tikinde bir kareyi olabildiğince hızlı çizer. Bu
  yüzden iki `DG_DrawFrame` çağrısı arasındaki komutlar (`minstret` ile okunuyor) bir tiklik oyun mantığı artı bir
  karelik çizimdir. `-nodraw` aynı demoyu çizmeden oynatır: yalnız oyun mantığı.
- **Doğruluk:** 100, 200 ve 300. karelerden alınan görüntülerde bölüm, canavarlar, silah, durum çubuğu ve eşya alma
  paleti beklendiği gibi görünüyor.

## 2. Sonuçlar

| Ne | Komut |
| --- | --- |
| Açılıştan ilk kareye (WAD dizini, tablolar, dokular) | 38,1 M |
| Bir kare, bütün demo üzerinden ortalama (bir tik + çizim) | 1,78 M |
| Bir kare, 1-300. kareler (bölümün kalabalık başı): ortalama / en yüksek | 2,44 M / 3,13 M |
| Yalnız oyun mantığının bir tiki (`-nodraw`, bütün demo) | 88 k |
| Bir karenin çizimi (fark) | yaklaşık 1,69 M |

Bellek: program 0,5 MB, Doom'un bölge belleği 6,6 MB, WAD 28,8 MB. Hepsi 64 MB'a rahatça sığıyor.

Modelin bu iş yükündeki hızı, geliştirme bilgisayarında ekransız: **33 MIPS** (yanında başka işler çalışırken 28-34).
Bu, `test:os-machine`'in C karışımındaki hızdan (20-23 MIPS) yüksek. Masaüstü uygulamasında OS makinesi penceresi o
karışımda ekransız hızın yaklaşık %90'ını göstermişti (os-machine.md: 20-23'e karşı 19,3). Bu yüzden uygulamada Doom
için yaklaşık 29 MIPS bekleniyor; adım 1'de ölçülecek.

## 3. Beklenen kare hızı

Doom'un oyun mantığı kare hızından bağımsız olarak saniyede 35 tik çalışır: 35 × 88 k ≈ saniyede 3,1 M komut. Kalanı
kare çizer: ortalamada fps ≈ (MIPS − 3,1 M) / 1,69 M.

| Makine hızı | Ortalama fps | Kalabalık sahneler (karede 3,1 M) |
| --- | --- | --- |
| 11 MIPS (planın düşük tahmini) | 4,7 | 2,6 |
| 18 MIPS (planın yüksek tahmini) | 8,8 | 4,9 |
| 29 MIPS (uygulamada beklenen) | 15 | 8,5 |
| 33 MIPS (ekransız) | 18 | 9,8 |

Bir kareyi göstermenin ana makinedeki maliyeti (JavaScript'te 64 000 palet araması ve tuvale aktarım) bu sayılarda
yok. Bu iş modelin yanında çalışıyor ve yorumlanan 1,7 M komutun yanında küçük kalıyor.

## 4. Lisanslar

- doomgeneric: dosya başlıklarında GPL-2.0-**or-later** (id Software'in 1997/1999 sürümü ve Chocolate Doom). Deponun
  LICENSE dosyası GPL v2 metni. LDS GPL-3.0-or-later olduğu için port LDS'nin içinde GPL-3.0 altında dağıtılabilir.
  Telif başlıkları korunmalı, yaptığımız değişiklikler belirtilmeli, kaynak sürüm etiketinde yayımlanmalı ve bir not
  eklenmeli (kaynak adres, commit, "GPL-2.0-or-later, GPL-3.0-or-later altında kullanılıyor").
- Freedoom: BSD-3-Clause (sürümün `COPYING.txt` dosyası). Pakete eklenebilir. Lisans notunun ikili dağıtımla birlikte
  gitmesi gerekiyor. Kurulum paketi yalnız `dist/`, `electron/` ve ek kaynakları içerdiği için not oraya konmalı,
  yalnız `licenses/` yetmez.
- Shareware `doom1.wad` özgür yazılım değil (id'nin sınırlı kullanım lisansı): pakete eklenmiyor. Kullanıcı kendi
  kopyasını yükleyebilir.

## 5. Yeniden üretmek

`npm run measure:doom -- [kare | 0 | nodraw]`. İlk çalıştırma doomgeneric'i sabitlenmiş commit'te, Freedoom 0.13.0'ı
ve compiler-rt parçalarını `build/doom/` klasörüne indirir (git yok sayar, üçüncü taraf hiçbir şey commit'lenmez).
Sonra paketteki clang ile derleyip OS makinesinde çalıştırır. `kare` (varsayılan 300) ölçülen kare sayısı; `0` bütün
demo (yaklaşık 7 dakika); `nodraw` yalnız oyun mantığı; `keys` başlık ekranında betikli tuş denemesi (Escape, Aşağı,
Enter menüye ulaşıyor); `saves` yeni bir oyun ilk yuvaya kaydediliyor (F2), biraz yürünüp geri yükleniyor (F3): kayıt
yazılıp tamamen geri okunuyor ve yüklenen görüntü kaydedilen görüntü (os-machine-doom.tr.md §5); ardından makine
sıfırlanıyor, kayıt deposu yuvanın dosyasını tutmuş oluyor ve başlık ekranında F3 onu yeniden yüklüyor; `sound` sessiz bir
başlık ekranı, menünün sesleri ve yeni bir oyunda atılan bir kurşun; kurşunun sesi, oyunun ses düzeyinde tabanca
parçasıyla kare kare aynı olmalı; başlığın ve seviyenin şarkıları da MIDI dosyası olarak teslim edilmeli (ana makine her kipte ses çıkışının karelerini RTC'nin saatiyle alıyor;
os-machine-sound.tr.md §3.1). Portun gösterdiği karelerin bir kısmı `build/doom/frames/` içine PNG olarak kaydedilir.

Adım 1'den beri ([os-display-keyboard.tr.md](os-display-keyboard.tr.md)) port ekrana çiziyor (PRESENT), klavyeyi
okuyor ve zamanı goldfish RTC'den alıyor; ölçüm düzeneği RTC'nin saatini milisaniyede 15.000 komuta bağlıyor, böylece
çalıştırma tekrarlanabilir kalıyor. Ekrana kopya kare başına yaklaşık 39.000 komut ekliyor (demo1'in 300 karesi: önce
ortalama 2.443.727, sonra 2.482.623), yaklaşık %1,6. Ses efektleri (ses çıkışının kesmesinde 22.050 Hz'te
karıştırılıyor) bunu 2.630.414'e çıkarıyor, %6 daha.

## 6. Karar önerisi

Planın 3. adımı (modeli hızlandırmak) yalnız 5 fps'nin altında yapılacaktı. Beklenen hızda Doom ortalama yaklaşık 15
fps, kalabalık sahnelerde 8-10 fps veriyor; bu yüzden porttan önce hızlandırma gerekmiyor. Öneri: adım 1'e (kare
arabelleği ve klavye aygıtları), sonra adım 2'ye geçmek. Uygulamadaki gerçek hız adım 1'de ölçülsün.
