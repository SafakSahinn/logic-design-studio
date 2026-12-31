# 6. sürüm: Verilog / VHDL'den kapı devresi (özet)

Durum: M1 - M6 uygulandı (`src/gatesynth`, `src/presets/rv32i/hdlCore.ts`, `src/hdlGates`, 2026-12-29); M7'nin örnekleri bitti (`src/presets/rv32i/hdlSamples`) ve 6.0.0'da yayınlandı; kullanım kılavuzunun "HDL'den kapılara" bölümü (bölüm 9) 6.1 için yazıldı. Ayrıntılar İngilizce belgede:
[v6-hdl-to-gates.md](v6-hdl-to-gates.md).

- **Ne:** Öğrenci tasarımını Verilog'la (ya da VHDL'le) yazar, tek düğmeye basar ve elle kurulmuş kapı düzeyi bir
  yongada kullanılan parçalarla aynı parçalardan bir devre alır. Bu parçalar 1 bitlik kapılar, D flip-flop'lar,
  ayırıcılar ve kitaplık IC'leridir. Devre her sayfada en çok 70 parça olan iç içe IC'lerden oluşur, her IC kapılara
  kadar açılabilir. Devre kablolanmış ve okunur biçimde yerleştirilmiş olarak gelir ve HDL ile birebir aynı benzetilir.
- **Hedef boyut: bütün bir CPU.** Kabul tasarımları SERV (bit seri RV32I) ve PicoRV32'dir (RV32I). İkisi de ISC
  lisanslıdır ve RV32I konsolunda program çalıştırırlar.
- **Verilog'un üç yazım biçimi de desteklenir:** davranışsal (`always`, `case`, `if`), veri akışı (`assign`) ve yapısal
  (modül ve kapı örnekleri). Üçünü de yosys okur. Hiçbir sentez aracının kabul etmediği yapılar (`#` gecikmeleri,
  `$display`, sınırsız döngüler) satır numarasıyla birlikte hata verir.
- **VHDL** mevcut ghdl ön ucundan geçer. Bunun için ghdl'in kurulu olması gerekir.
- **Yalnız masaüstü.** Web 5. sürümde kalır (kullanıcı kararı).
- **Üretilen devre elle düzenlenebilir** (kullanıcı kararı). HDL değişip devre yeniden üretilirken elle değiştirilmiş
  IC'ler listelenir. Kullanıcı üç seçenekten birini seçer: üzerine yazmak, düzenlenmiş IC'yi kopya olarak saklayıp
  yenisini üretmek ya da vazgeçmek.

**Zaten var olanlar:** HDL'den netliste giden zincir (`src/hdl`); masaüstünde yerel yosys, o yoksa WebAssembly yosys;
netlist benzeticisi (`src/netlist`); kodla devre kuran `Sheet` oluşturucusu; kapı kitaplığı kuralları; derlenmiş ada.
v6'nın asıl işi yeni bir modüldür: `src/gatesynth`.

**Ölçüm (2026-12-29, yosys 0.70, yalnız 2 girişli kapılar ve 2:1 MUX):**

| Tasarım | Bellek | Kapı | Flip-flop | Toplam |
| --- | --- | ---: | ---: | ---: |
| SERV | kitaplık RAM'inde | 844 | 182 | 1 040 |
| PicoRV32 | kitaplık RAM'inde | 4 645 | 563 | 5 209 |
| PicoRV32 | flip-flop'larla | 9 785 | 1 597 | 11 382 |

v3'ün elle kurulan kapı düzeyi RV32I'si yaklaşık 6 000 parçadır, yani PicoRV32 aynı boyut sınıfındadır. Asıl iş
benzetim hızı değil, bölme ve yerleştirmedir. PicoRV32 tek büyük bir modül olduğundan otomatik bölme zorunludur.

**Kurallar:**
- Kombinasyonel IC'ler saftır: içlerinde sabit yoktur, sabitler ONE / ZERO portlarından gelir.
- Her flip-flop'un CLK ve CLR / PRE girişi doğrudan bir giriş portundan gelir. Kapıdan ya da flip-flop'tan üretilen
  saat ve kapıdan üretilen asenkron sıfırlama, HDL satırıyla birlikte hata verir; hata mesajı saat yetkilendirme
  (clock enable) kullanmayı önerir.
- Mandal (latch) çıkarımı hatadır.
- Bellekler uygun şekildeyse kitaplık RAM'ine, çift portlu RAM'e ya da ROM'a eşlenir, değilse flip-flop'lara çevrilir
  ve sonuçta bir not gösterilir. Saatli okumanın yazmacı bellekten çıkarılıp flip-flop olur, böylece her okuma portu
  asenkrondur. Her okuma portu ayrı bir parçadır: yazma adresinden okuyan RAM, başka adresten okuyan çift portlu RAM
  (yazmaç dosyası), yazma portu yoksa ROM. Bellek saati de flip-flop kuralına uyar. Çekirdek (kernel), içinde bellek
  olan IC'yi, belleğin adres, veri ve yetki pinleri bir giriş portuna doğrudan bağlı olmadıkça düzleştirir.

**Bölme (M4, uygulandı):** Tek sayfaya (70 parça) sığan tasarım tek sayfa kalır. Daha büyüğünde yazmaçlar HDL
adlarıyla gruplara toplanır (en çok 32 flip-flop), her bellek ayrı bir gruptur. Kombinasyonel kapılar, hesapladıkları
sinyalin konisine göre gruplanır: çıkışlardan geriye doğru yürürken her kapı, okuyucularının çoğunun bulunduğu gruba
katılır. Fazla büyük grup en az kablo kesen yerden ikiye bölünür (Fiduccia-Mattheyses), çok küçük gruplar komşusuna
katılır. IC'ler arasındaki teller veri yollarıdır: her grup diğerlerine okudukları bitlerden bir veri yolu verir (en
çok 32 bit), okuyan her IC veri yolunu bütün olarak alır. Böylece üst sayfalarda ayırıcı gerekmez. Bir sayfada 12'den
fazla IC ya da 70'ten fazla parça olacaksa IC'ler yeniden gruplanır ve ağaç bir düzey büyür. Kullanıcının kendi modül
sınırları şimdilik korunmuyor (açık nokta). Sonuç belirlenimcidir: aynı HDL hep aynı devreyi verir.

| Tasarım | IC | Düzey | En dolu sayfa | Üretim süresi | Kernel |
| --- | ---: | ---: | ---: | ---: | --- |
| SERV | 51 | 3 | 65 parça | 1,2 sn | tamamen düzleşir |
| PicoRV32 | 238 | 4 | 65 parça | 2,9 sn | tamamen düzleşir |

**Yerleştirme:** Girişler solda, çıkışlar sağda durur. Kapılar mantık düzeylerine göre sütunlara dizilir. Sütun içi
sıra, aşağı-yukarı-aşağı barycentre taramalarıyla kesişmeleri azaltacak biçimde seçilir ve kablolar `sheetRoute` ile
çekilir. Üretilen IC'nin çip görünümü pin etiketlerinin sığacağı kadar geniştir (tanımda `chipWidth`, en az 120 px):
sabit 120 px, PicoRV32 sayfalarında uzun port adlarını üst üste bindiriyordu; elle yapılan IC'ler 120 px kalır.
Yerleşim testi her üretilen sayfada çakışma, açık pin, giriş ve çıkış etiketleri birbirine giren IC ve parça başına en
çok 100 tel kesişmesi denetler (ortanca sayfa yaklaşık 10).

**Doğrulama:** Her tasarımda netlist benzetimiyle üretilen devrenin çıktıları her saat çevriminde karşılaştırılır.
Aynı küçük tasarımlar üç Verilog biçimiyle ve VHDL ile yazılıp hepsi denenir. SERV ve PicoRV32 için ISA
benzeticisiyle kilit adım (lockstep) testi yapılır.

**CPU'lar konsolda (M5, uygulandı):** Konsol (`rv32iHdlConsole`), şablonun ROM, RAM ve bellek eşlemli G/Ç'sini tek
çevrimli çekirdek yerine üretilen çekirdeğin çevresine koyar. Veri yolu bağdaştırıcıları Verilog'dur ve çekirdekle
birlikte üretilir, yani onlar da kapı kurallarına uyar. İkisi de konsola aynı veri yolunu verir: erişim istendikten bir
çevrim sonra tamamlanır (yazmaçlı onay), bellek saatsiz okunur. Her bağdaştırıcının kendi açılış sıfırlaması vardır
(flip-flop'lar 0'dan başlar). SERV, ECALL / EBREAK'i getirdikten sonra ilk getirmeyi istediğinde (tuzak adresi), PicoRV32
ise `trap` çıkışıyla durur. PicoRV32 iki şey yapar: yükleme ve saklamanın veri erişiminden önce sonraki komutu getirir
ve alınan dallanmadan sonraki komutu getirip atar. Bu yüzden ECALL getirmesi durdurma sayılmaz. Çekirdekler komut
başına birçok çevrim harcadığından test çevrim çevrim değil veri yolu üzerinden karşılaştırır: her getirme adresi ISA
benzeticisinin PC dizisiyle, her RAM yazması (kelime, bayt şeritleri, sonraki değer) ve sonda x1..x31 (ağacın içindeki
yazmaç dosyası belleğinden), bütün RAM, durma, TTY, OUT ve EXIT. RV32I kilit adım testinin dokuz programının hepsi iki
çekirdekte de, ada kapalı ve açıkken eşleşir (`npm run test:v6-cpu`).

| Konsol | Çevrim / komut | Çevrim / sn (ada yok) | Çevrim / sn (ada) | Komut / sn (ada) |
| --- | ---: | ---: | ---: | ---: |
| SERV (48 IC) | 46 - 66 | 32 000 | 55 500 | 1 000 |
| PicoRV32 (232 IC) | 4,3 - 6,6 | 5 000 | 16 600 | 3 300 |
| v3 kapı düzeyi RV32I (elle kurulmuş) | 1 | | 26 800 | 26 800 |

Saat hızı hedef aralıktadır, ama komut başına çok çevrim yüzünden komut hızı elle kurulmuş tek çevrimli çekirdeğin
8 (PicoRV32) ile 27 (SERV) kat altındadır.

**Kilometre taşları:**
- M1: kombinasyonel tasarımlar ve üç yazım biçimi.
- M2: ardışık devreler ve saat kuralları.
- M3: bellekler.
- M4: bölme ve yerleştirme (en büyük ve en riskli adım). Bitti.
- M5: SERV ve PicoRV32 konsolda. Bitti.
- M6: arayüz ve yeniden üretme. Bitti: Verilog / VHDL Entity parçalarında "Kapılara genişlet…" satırı, Dosya ->
  "HDL'yi kapı olarak içe aktar…", aşama ve süre gösteren pencere, özet, ayrı worker'da IC kurulumu, iptal. Üretilen
  IC kimlikleri kaynağa (parça ya da dosya) bağlıdır; aynı kaynaktan yeniden üretmek elle düzenlenmemiş IC'leri sessizce
  yeniler, düzenlenmişler için "üzerine yaz / yeni adlı kopyalarını sakla / iptal" sorulur. Yerleşim: parçanın yerine
  (kablolar aynı adlı pinlere taşınır), yanına (aynı girişlere bağlı, canlı karşılaştırma) ya da içe aktarmada boş bir
  yere; ONE / ZERO sabitleri ve veri portları kendiliğinden bağlanır. Test: `npm run test:v6-ui`.
- M7: belgeler, örnekler ve 6.0.0 sürümü. Örnekler bitti: "Verilog'dan SERV" ve "Verilog'dan PicoRV32", RV32I
  konsolunda üretilmiş çekirdek IC'si ve yanında IC'lerin üretildiği metni tutan bir Verilog Entity parçası. IC'ler bir
  kez üretilip uygulamayla gelir (`npm run gen:v6-samples`, denetimi `npm run test:v6-samples`) ve örnek açılırken
  yüklenir; yosys gerekmez. Parçada "Kapılara genişlet…" artık üçüncü bir yerleşim sunar: yalnız kitaplıktaki IC'leri
  güncellemek (uçlar aynı kaldıkça). Büyük oturumlar otomatik kayda IC iç durumu olmadan yazılır.
- 6.0.0 sonrası cila: aynı kaynaktan önceki bir üretimin artık üretilmeyen IC'leri, sonuç yerleştirilince kitaplıktan
  çıkar (`staleICs`). Yalnız elle düzenlenmemiş ve hiçbir yerde (açık sayfa, sayfa sekmesi, geri al / yinele adımı,
  kitaplıkta kalan bir IC'nin içi) kullanılmayanlar. Kaydedilmiş proje dosyası kullandığı IC'lerin kendi kopyasını
  taşıdığı için etkilenmez.
