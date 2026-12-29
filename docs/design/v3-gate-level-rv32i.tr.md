# v3 yol haritası: kapı düzeyinde RV32I şablonu (özet)

Ayrıntılı İngilizce belge: [v3-gate-level-rv32i.md](v3-gate-level-rv32i.md). Bu sayfa yalnızca bir özettir; ürün
kodu yazılmadı, yalnızca ölçüm yapıldı (P4 araştırma kodu çekirdekte, kapalı bir bayrağın arkasında: en altta).

## Ne istiyoruz

v2'deki RV32I şablonu RTL düzeyinde kalıyor (KARAR 1). v3'te, şablondaki her entegrenin (ALU, kod çözücü, anlık
değer birimi, yükleme/saklama birimi, PCU, yazmaç dosyası, veri yolu) içi mantık kapılarına ve flip-floplara kadar
açılmış, görünür standart parçalardan kurulu ikinci bir şablon olacak. Portlar ve kodlamalar aynı kaldığı için yeni
birimler eski testlerle (`tests/rv32i`) doğrudan sınanabiliyor. ROM, RAM ve G/Ç aygıtları standart parça olarak
kalıyor.

## Boyut

- Ölçülen: kapı düzeyinde ALU 1 154 parça (1 146 kapı), yazmaç dosyası 3 163 parça (992 D flip-flop, 2 156 kapı).
- Tahmin: bütün çekirdek yaklaşık 5 900 parça (üst düzeydeki çoklayıcılar da açılırsa yaklaşık 6 400), yaklaşık
  1 025 flip-flop ve 8 000 - 9 000 ağ. Bugünkü RTL çekirdek çekirdekte (kernel) 315 parça.

## Ölçüm sonuçları

Deneysel betik: `tests/v3-gate-level/run.mjs` (uygulamanın parçası değil). ALU ve yazmaç dosyası kapı düzeyindeyken
bütün birim testleri ve Rv32imCore'a karşı yedi lockstep programının hepsi geçti; düzleştirme (flattening) açık
kaldı.

| Ölçüm | RTL (v2) | ALU + yazmaçlar kapı düzeyinde | Bütün çekirdek (tahmin) |
| --- | ---: | ---: | ---: |
| Arayüzsüz (Node), sessiz makine | 26,8 kHz | 4,4 - 4,8 kHz | yaklaşık 3 kHz |
| Arayüz, simülasyon işçisiyle | 26,0 kHz | 1,6 kHz | yaklaşık 1 kHz |
| Arayüz, ana iş parçacığında | 11,5 kHz | 18 Hz | 10 - 15 Hz |

Süre parça sayısıyla doğrusal artıyor (parça başına döngüde yaklaşık 0,05 µs); dalga sayısı artmıyor. Ana iş
parçacığındaki çöküşün nedeni simülasyon değil: her toplu çalıştırmadan sonra entegrelerin iç görünümü baştan
kuruluyor (toplu başına yaklaşık 112 ms). Kablo yönlendirici de bu büyüklükteki sayfalarda bitmiyor (ALU'da 100 s'den
uzun, yazmaç dosyasında 9 dakikadan uzun sürdü ve durduruldu).

## Oyunlar için ne gerekiyor

Saniyede 30 kare için blocks 4,5 kHz, brick 5 kHz, snake yaklaşık 7,5 kHz istiyor. Yani arayüzde 5 - 10 kHz
gerekiyor; bugünkü tahmin bunun 5 - 10 kat altında. Çekirdek iyileştirmesi olmadan kapı düzeyindeki CPU izlenebilir
bir gösteri olur, oynanabilir oyun olmaz.

## Gereken çekirdek işleri

1. Entegre iç görünümlerini yalnızca gerektiğinde ve değişen parçalardan kurmak (arayüz için ilk şart).
2. Etkin girişi 0 olan flip-flopları saat kenarında uyandırmamak, ortak saat/etkin girişli flip-flopları kelime
   olarak güncellemek.
3. Birbirine bağlı saf kapı adalarını derleme anında tek bir hesaplayıcıya çevirmek, 32 eş bit dilimini tek 32 bitlik
   işlem olarak hesaplamak (asıl hızlanma buradan; en belirsiz adım da bu).
4. Tek sürücülü 1 bitlik ağlar için hızlı yol.
5. Kablo yönlendiricinin ölçeklenmesi: üreteç kabloları yönlendirilmiş olarak versin, düzenlemede yalnızca dokunulan
   kablolar yönlendirilsin.

## Aşamalar ve süre

P1 görünüm işi (3 - 5 gün), P2 kapı kitaplığı ile ALU ve yazmaçlar (5 - 7 gün), P3 kalan birimler ve ayrı ön ayar
(5 - 7 gün), P4 çekirdek hızlandırma (10 - 15 gün), P5 yönlendirici, kılavuz bölümü ve arayüz testleri (4 - 6 gün).
Toplam yaklaşık 27 - 40 iş günü.

## Karar önerisi

Kapı düzeyinde RV32I şablonu bugünkü üreteçlerle yapılabilir ve doğru çalışıyor, ama bugün oynanabilir değil. Önce
P1 - P3 (doğru, içi açılabilen, yavaş bir CPU), sonra P4'ün ölçülen hızlanmasına göre devam ya da dur kararı.

## P2 bitti: kapı kütüphanesi

`src/presets/rv32i/gates/`: yalnızca kapı, D flip-flop ve ayırıcıdan iç içe 36 entegre (toplayıcılar, çoklayıcı
hücreleri, namlu kaydırıcı, seçiciler, kod çözücüler, yazmaçlar, okuma kapısı, karşılaştırıcılar) ve RTL birimleriyle
aynı uçlu kapı düzeyinde ALU (1 214 kapı) ile yazmaç dosyası (2 516 kapı, 992 FF). "v3 (kapı düzeyi, önizleme)"
kategorisinde üç ön ayar. Çekirdek: durumlu bir entegre, durumlu başka bir entegre tutarken de düzleşiyor
(kernel-diff 0 fark). Testler: kütüphane testi, RTL şablonla çevrim çevrim karşılaştırma ve RV32I lockstep geçiyor.
Başsız hız: ALU + yazmaçlar 2,99 kHz (düz prototip 4,41 kHz, RTL 23,7 kHz). Ayrıntılar ve ölçüm koşulları İngilizce
belgenin 10. bölümünde.

## P3 bitti: bütün çekirdek kapı düzeyinde

Sekiz birim yongasının hepsinin artık RTL birimleriyle aynı uçlu kapı düzeyinde sürümü var
(`src/presets/rv32i/gates/`, birim başına bir modül): program sayacı (PC için 32 D flip-flop, PC + 4 artırıcı, PC + imm
toplayıcı, iki 32 bitlik 2:1 çoklayıcı), komut çözücü (opcode'un 5'ten 32'ye kod çözücüsü ve OR kapıları), sabit
üreteci (bit başına bir AND-OR hücresi), dal birimi (eşitlik, çıkarıcı ve küçüktür), yükleme / saklama birimi (sıfır
dolgulu bayt kaydırma aşamaları, bayt izinleri, yükleme genişletici) ve adres çözücü. Kütüphanede 8 yeni blok, toplam
50 entegre (en + tr metinleriyle). Üst sayfadaki bellekler, G/Ç ve çoklayıcılar standart parça olarak kaldı.

Ön ayarlar: `rv32i_gate_template` artık sekiz birimin hepsini kapı düzeyinde tutuyor; yeni `rv32i_gate_game` ise
ROM'unda Yılan ile açılan kapı düzeyinde RV32I Oyun Konsolu. Testler: altı yeni birimin her biri RTL birimiyle aynı
girdilerde yan yana karşılaştırılıyor; şablon RTL şablonla 2 500 çevrim boyunca eşit; tests/rv32i'nin `units` ve
`lockstep` (yedi program, Rv32imCore'a karşı) testleri bütün kapı çekirdeğinde geçiyor; Yılan aynı girdilerle RTL
konsolla 8 000 çevrim boyunca eşit. Başsız hız: bütün kapı çekirdeği **8 304 çevrim/s** (15 479 çekirdek parçası, düz),
RTL 36 416; yani yaklaşık 4,4 kat yavaş. Ayrıntılar İngilizce belgenin 12. bölümünde.

## P4 araştırması (ölçüldü, bayrak arkasında)

Çekirdekte, varsayılanı (kernel-speed-3'ten beri) açık bir bayrağın (`LDS_KERNEL_GATE_FAST=1`, `src/kernel/gateFast.ts`) arkasında dört
yol denendi: saf parçaların sırası yığın yerine bit kümesinde; kenar tetiklemeli flip-flopun veri ve etkin girişi
"sessiz"; saat, temizleme, ön ayar ve etkin ağları ortak flip-floplar tek banka olarak bir kez işaretleniyor ve
yüklemeyen üyeler atlanıyor; tek başına bir 1 bitlik ağı (ya da ayırıcı ipliğini) süren kapı değerini doğrudan ağa
yazıyor. Bayrak açıkken kernel-diff 0 fark, fast-diff, engine, part-edge, rv32i ve rv32i-games geçiyor; v3
prototipinin lockstep testi de geçiyor (units işi bayrak kapalıyken de bellek yetmezliğinden düşüyor).

Hız (yoğun makine, açık/kapalı sırayla, 5 ölçümün ortancası): ALU + REGS kapı düzeyinde 2 354'ten 6 580 çevrim/s'ye
(**2,8 kat**), yalnız REGS 3,25 kat, yalnız ALU 1,53 kat; RTL oyunları da %12 - 16 hızlandı. Bütün çekirdek için yeni
tahmin: sessiz makinede başsız **~6 - 8 kHz** (önce ~3 kHz), simülasyon işçisiyle arayüzde ~2 - 2,7 kHz. Oyunların
istediği 4,5 - 7,5 kHz'e giriyor, 10 kHz hedefine değil. Derlenmiş kapı adaları denenmedi: bir çevrimde 3 302 kapının
~925'i hesaplanıyor, tek parça bir hesaplayıcı 14 kat fazla kapı hesaplardı. (5. sürüm adaları, yalnız
girişi değişen kapı öbeklerini hesaplayan bir WebAssembly adası olarak kurdu: [roadmap.tr.md](roadmap.tr.md).)
Sonraki kaldıraç, kapı düzeyindeki veri
yollarının biçimi (32 eş bit dilimini kelime olarak hesaplamak). Ayrıntılar İngilizce belgenin 11. bölümünde.

## P4 bitti: bütün çekirdeğin ölçümü, iplikler, kelime dilimleri

Bütün kapı çekirdeğinin profili: zamanın yaklaşık yarısı ağ ve iplik atamasında (`threadNow`, `assign`,
`resolveNets`). Bir çevrimde ~1 460 kapı hesaplanıyor; bunların ~%70'i 32 bitlik tekrarlı hücrelerde (seçiciler,
çoklayıcılar, kaydırıcılar), ~%19'u dalgalı taşımalı toplayıcılarda. Portları ve ayırıcı çiftlerini düz ağa katlamak az
kazandırıyor (tavan %5 - 10): çekirdek bir veri yolunun bitlerini zaten tek iplikte birleştiriyor. Bunun yerine iplikteki
1 bitlik ağlar doğrudan, yalnızca görünüm için tutulan geniş ağlar settle sonunda bir kez yazılıyor: +%7 - 9 (99717a0).

Kelime dilimleri (K3, `src/kernel/slices.ts`, `LDS_KERNEL_SLICES=1` bayrağının arkasında, varsayılan kapalı): eş
1 bitlik kapılar şerit şerit gruplanıp tek kelime işlemi olarak hesaplanıyor; toplayıcılar (taşıma zinciri) dışında
çekirdeğin 3 512 kapısı 20 dilime giriyor. Bayrak açıkken bütün testler (kernel-diff 0 fark, v3 lockstep, oyunlar)
geçiyor, ama kazanç yalnızca ~%4: kalan maliyet dış çıkışların bit bit yazılması ve üst düzeyin geniş veri yolları.
Bu yüzden bayrak kapalı kaldı; sonraki gerçek kaldıraç çekirdekteki ağ modelinin değişmesi (veri yolu başına bir kelime).

Hız (boş makine, sırayla 9 ölçümün ortancası): bütün kapı çekirdeği b16c704'te 9 160, şimdi varsayılan çekirdekle
**10 248**, dilimler açıkken 10 667 çevrim/s; RTL değişmedi. Yani P4'ün başsız **≥ 10 kHz** hedefi karşılandı; arayüz
hedefi (işçiyle ≥ 5 kHz) P3'te zaten aşılmıştı (6,8 kHz). gui-perf'te `gateSnake` ve `gateTemplate` için kendi alt
sınırları var (2 kHz saat; `gateSnake` için saniyede 15 ekran güncellemesi). Ayrıntılar İngilizce belgenin 13. bölümünde.

## P5: üretilmiş sayfaları düzenlemek (K5) ve kılavuz bölümü

Bir IC sayfası üreticinin pinden pine kablolarıyla açılıyor; tuval onları pinlerinden düz ya da Z olarak çiziyor.
Önceden sayfadaki ilk düzenleme (bir parçayı taşımak, yerine bırakmak bile) bütün sayfanın kablolarını yönlendiriyordu:
kapı düzeyindeki `MUX2x32` sayfasında üretim derlemesinde **2 075 ms** sürüyor, sonra 164 kablo 496 yönlendirilmiş
kabloya dönüp bütün sayfanın çevresini dolaşıyordu. Artık `repairWires(..., { keepPinWires })` pinden pine kabloları
olduğu gibi bırakıyor (taşınan parçayla kendiliğinden gidiyorlar ve ağlarına pin kimlikleriyle bağlılar); yalnızca
çizili yolunun üstünde başka bir kablonun başladığı, bittiği ya da dal aldığı kablo eskisi gibi yönlendiriliyor.
Uygulamanın düzenlemeleri (sürükleme, bırakma, kablo çizme, silme, döndürme, öznitelik, parça ekleme, oturumu geri
yükleme) bu seçeneği kullanıyor; seçeneksiz çağrılar değişmedi, hazır devrelerin yönlendirmesi aynı.

Ölçüm: ilk bırakma 2 075 ms'den **22 ms**'ye indi, sayfa 164 kablosunu ve görünüşünü koruyor. `tests/v3-gate-level/
editing.ts` (`npm run test:v3-gates` içinde) bütün kütüphane sayfalarında kabloların ve ağların korunduğunu, dal alınan
kablonun yönlendirildiğini ve sürelerin sınırda kaldığını sınıyor (en yavaş düzenleme 16 ms, en yavaş döndürme
329 ms). Üreticiler hâlâ yönlendirilmiş kablo üretmiyor: kelime bloklarında farklı ağların kabloları üst üste
çizilebiliyor; veri yoluna duyarlı bir yerleşim ayrı bir iş, düzenleme artık ona bağlı değil. (Sonradan yapıldı: aşağıdaki bölüm.)

Kılavuza "Kapılara kadar işlemci" bölümü eklendi (en + tr, `docs/guide/chapters/*/10a-gate-level.tex`; ekran
görüntüleri `gate-game`, `gate-inside`). gui-perf (işçiyle): `gateSnake` 7,8 kHz, saniyede 31 oyun adımı;
`gateTemplate` 7,1 kHz. Ayrıntılar İngilizce belgenin 14. bölümünde.

## Üretilmiş sayfalarda yerleştirilmiş kablolar

Üreticiler eskiden düz pinden pine kablolar üretiyordu; tuval onları iki pinin ortasındaki x'te kırılan Z olarak
çiziyordu. İki sütun arasındaki bütün kablolar aynı x'te kırıldığı için kelime bloklarında farklı ağların kabloları
üst üste biniyordu. Kütüphanenin ve birimlerin 50 sayfasında (`tests/v3-gate-level/layout.ts`): **230 070** üst üste
binme, **463 879** "değme" (bir kablonun ucu ya da kırılması başka ağın kablosunun üstünde, bağlantı noktası gibi
görünüyor) ve parça gövdesinden geçen 7 132 kablo parçası vardı.

Yeni yönlendirici (`src/presets/rv32i/sheetRoute.ts`, yalnız kapı sayfalarında `Sheet.finish()` içinde çalışıyor)
belirlenimci ve sayfanın kendi yapısını kullanıyor: her ağa, kaynağının sütununun sağındaki kanalda ve beslediği her
uzak sütunun solundaki kanalda kendine ait bir dikey şerit; bir sonraki sütundan öteye giden ağlara geçtiği bütün
sütunlarda boş olan ve başka ağın kullanmadığı bir yatay kulvar. Bir kanalın şeritleri sol-kenar algoritmasıyla,
kesişmeyi azaltan bir sırayla veriliyor; kanal genişliği şeritlerin gerektirdiği kadar. Bir sonraki sütuna giden kablo
`elbowX`'li düz pin kablosu, ötekiler yol noktalı (waypoints); hepsi pin kimliklerini koruyor, ağlar aynı.

Sonuç: 50 sayfada 0 binme, 0 değme, gövdeden geçen 0 parça (`layout.ts` `npm run test:v3-gates` içinde). Genel
yönlendirici yol noktalarını koruduğu için `bench:router`'ın `gates` grubu dakikalar yerine 173 ms sürüyor; kapı dışı
hazır devrelerin yönlendirmesi golden dosyasıyla aynı. Düzenleme (K5): `keepPinWires` artık kırılmalı pin kablolarını da
koruyor; aynı pini paylaşan kabloların noktaları değme sayılmıyor; taşınan parçanın yol noktalı kabloları noktalarını
bırakıp pinlerinden çiziliyor. En yavaş düzenleme 22 ms, en yavaş döndürme 536 ms. Sayfalar değiştiği için kimlikler
`sub_gate_<ad>_v2` ve `sub_rv32i_<birim>_gate_v2` oldu. Ayrıntılar İngilizce belgenin 15. bölümünde.

## 16. Üst düzey bağlantılar kapı düzeyinde (bitti)

Bölüm 2'deki isteğe bağlı satır: şablonun üst sayfasındaki üç sözcük çoklayıcısı (ALU A 3:1, ALU B 2:1, geri yazma 3:1)
kapı düzeyi hazır devrelerde artık çoklayıcı parçası değil, kapı kitaplığının IC'leri. `Rv32iTemplateOptions.glue`
(`template.ts`) 32 bitlik bir 2:1 ve bir 4:1 IC alıyor; verilmezse şablon değişmiyor (RTL hazır devreleri, kimlikleri ve
sırası aynı). Kapı hazır devreleri `MUX2x32`'yi ve yeni `MUX4x32`'yi veriyor (`gates/mux.ts`: kitaplığın şimdiye kadar
kullanılmayan 4:1 bit hücresinden, `MUX4`, 32 tane; her seçim bitinde bir tersleyici). 3:1 çoklayıcının boş girişi sabit
0 (DEC onu hiç seçmiyor). Üst sayfada 97 + 2 x 162 = 421 kapı daha; bellekler, G/Ç ve MMIO çoklayıcıları standart parça
olarak kalıyor. Testler ve ölçümler İngilizce belgenin 16. bölümünde.

## 17. Worker'ın kapı düzeyindeki anlık görüntü maliyeti (bitti)

Ölçüm (`tests/sim-worker/speed.mjs`, `V3_GATES=all`, Yılan): worker zamanının %17'sini anlık görüntülere harcıyordu
(görüntü başına 6,8 ms; RTL çekirdekte %6). Profile göre bunun %46'sı çekirdeğin `writeBack` / `writeNet` adımıydı: son
yazmadan beri değişen her ağ ve çıkış yuvası kablo ve pin nesnelerine yeniden yazılıyordu, oysa kapı düzeyinde çoğu zaten
yazılmış değere geri dönmüş oluyor. Çekirdek artık her ağın ve yuvanın en son yazıldığı düzlemleri tutuyor ve aynıysa
yazmayı atlıyor (nesneleri yalnızca çekirdek yazdığı için kesin). Sonuç: görüntü başına 6,8 -> 3,2 ms; gui-perf worker
ile `gateTemplate` 6,5 -> 7,3 kHz (ekran 32 -> 47/s), `gateSnake` 6,9 -> 8,2 kHz (oyun adımı 28 -> 33/s); RTL oyunlar
`bench:games`'te %6-10 hızlı, durum özetleri aynı. Ayrıntılar İngilizce belgenin 17. bölümünde.

