# OS makinesi: ses ve makineden uzun yaşayan kayıtlar (tasarım; yapıldı)

İngilizce sürüm: [os-machine-sound.md](os-machine-sound.md).

Durum: **kullanıcı 2027-01-01'de önerildiği gibi onayladı (§7 dahil). Üç adımın üçü de yapıldı: ses efektleri
(§3.1), kayıt deposu (§5.1) ve müzik (§4.1)**; her birinde nasıl çıktığı ve plandan nerede ayrıldığı yazıyor. Belge,
[os-machine-doom.tr.md](os-machine-doom.tr.md) §5'teki açık işlerden makineden dışarı bir yol isteyen ikisini
karşılıyor: Doom'un sesi (efektler ve müzik) ile sıfırlamadan ya da uygulamayı kapatmaktan sonra da duran oyun
kayıtları. İkisi de profil V'de OS makinesinin kendi yeni aygıtları; aygıt ağacında düğümleri yok, ekran ve klavye gibi
adresle bulunuyorlar ([os-display-keyboard.tr.md](os-display-keyboard.tr.md)).

## 1. Doom'un istedikleri

- **Ses efektleri.** Efektler WAD'daki parçalar (`DS*`): 8 bitlik işaretsiz, tek kanallı PCM, neredeyse hepsi
  11.025 Hz. Aynı anda en çok 8 tanesi çalıyor (`snd_channels`); her birinin bir ses düzeyi ve oyunun çalarken
  değiştirdiği bir sol / sağ ayrımı var. Özgün DMX kitaplığı bunları yazılımla karıştırıyordu; Chocolate Doom'un SDL
  modülü de öyle yapıyor.
- **Müzik.** Şarkılar MUS parçaları (`D_*`), sıkıştırılmış bir MIDI. Doom bunları WAD'daki çalgı bankasıyla
  (`GENMIDI`) bir OPL2 FM yongası (AdLib / Sound Blaster) ya da bir General MIDI sentezleyicisi üzerinden çalıyordu.
  doomgeneric'te `mus2mid.c` var (MUS'tan standart MIDI dosyasına); SDL müzik modülü MIDI dosyasını SDL_mixer'a veriyor.

## 2. Kısaca öneri

1. **Bir PCM çıkış aygıtı** (`0x1000_3000`, PLIC kaynağı 13): program 16 bitlik stereo örnekleri bir FIFO'ya yazıyor,
   sayfa bunları Web Audio ile çalıyor. Program efektlerini DMX gibi kendisi karıştırıyor: portun ses modülü
   (`i_ldssound.c`, bir `sound_module_t`) 8 kanalı 11.025 Hz'te karıştırıyor. Bu, ekrandaki bölüşümün aynısı (resmi
   program yapıyor, aygıt yalnız gösteriyor) ve portu bir ders olarak koruyor: "port nedir?" dersinin artık bir ses
   kısmı da var.
2. **Müzik ana makinede, aynı aygıtın müzik yazmaçlarıyla**: port bir şarkıyı `mus2mid` ile MIDI dosyasına çeviriyor,
   adresini ve uzunluğunu aygıta veriyor (çal / döngüde çal / durdur / ses düzeyi); sayfa baytları bir kez okuyup kendi
   küçük sentezleyicisiyle çalıyor (General MIDI programları birkaç Web Audio osilatör ve gürültü sesiyle yaklaşık
   olarak). Programın içinde bir OPL2 öykünmesi 1993 gibi ses verirdi ama makineye olmayan MIPS'lere mal olurdu (Doom
   zaten 7-30 fps'te çalışıyor, os-machine-doom.tr.md), bu yüzden sonraki bir seçenek olarak bırakıldı.
3. **Makineden uzun yaşayan dosyalar için bir kayıt deposu aygıtı** (`0x1000_4000`, kesmesiz): C kitaplığının RAM
   dosyaları (os-machine-doom.tr.md §5) buna da yazılıyor ve başlangıçta buradan okunuyor. Sayfa dosyaları parça türü
   ve programa göre saklıyor (Doom için: masaüstü uygulamasının kullanıcı verisi klasöründe `doom-saves/`; web sürümü:
   IndexedDB).

Adımlar: önce 1 (efektler), sonra 3 (kayıtlar), sonra 2 (müzik); her biri testleriyle ayrı bir commit ve kullanıcı her
birine bakıyor.

## 3. PCM çıkış aygıtı (`0x1000_3000`)

| Konum | Yazmaç | Erişim |
| --- | --- | --- |
| `0x00` | `ID`: `0x4C44_5341` ("LDSA") | okuma |
| `0x04` | `RATE`: saniyedeki örnek, 8.000 .. 48.000 (varsayılan 11.025) | okuma / yazma |
| `0x08` | `CTRL`: bit 0 açık (sayfa çalıyor), bit 1 FIFO en çok yarı doluyken kesme | okuma / yazma |
| `0x0C` | `STATUS`: bit 15:0 FIFO'daki boş kare sayısı, bit 16 bir boşalma (underrun) oldu (okuma siler) | okuma |
| `0x10` | `DATA`: bir yazma bir kare sıraya koyuyor; sol bit 15:0, sağ bit 31:16 (işaretli) | yazma |
| `0x20` | `MUSIC_ADDR`, `0x24` `MUSIC_LEN`: RAM'deki bir MIDI dosyası | okuma / yazma |
| `0x28` | `MUSIC_CTRL`: 1 bir kez çal, 2 döngüde çal, 0 durdur | okuma / yazma |
| `0x2C` | `MUSIC_VOLUME`: 0 .. 127 | okuma / yazma |

Klavyedeki gibi yalnız sözcük (word) erişimi. FIFO 4.096 kare tutuyor (11.025 Hz'te yaklaşık 0,37 s): makinenin
dilimlerini (15 ms) ve sayfanın karelerini atlatmaya yetecek, oyun bir efekti istedikten bir iki kare sonra duyulacak
kadar kısa.

**Hızı kim belirliyor.** Sayfanın ses saati. Makine dilimlerle, eline geçen hızda (13-30 MIPS) çalışıyor; bu yüzden
aygıt her komutta bir örnek çalmıyor: sayfa ses çıkışının istediği kadar kareyi FIFO'dan alıyor, `STATUS` boş yeri
sayfanın aldıklarından sayıyor. Port her oyun tikinde FIFO'yu bir hedefe kadar (yaklaşık 2.048 kare) dolduruyor; bu,
saniyede 35 tikte tik başına 315 kare. Makine fazla yavaşsa FIFO boşalıyor, sayfa sessizlik çalıp boşalma bitini
kuruyor; oyun yavaşlamıyor, ses kesik kesik geliyor. Komut zaman tabanı bunu değiştirmiyor: portun zamanı, oyununki gibi,
RTC'den (ana makinenin saati) geliyor.

**Sayfada.** OS makinesinin çalışma zamanı (`src/parts/osMachine/runtime.ts`) her makine için bir ses çıkışı alıyor:
FIFO'dan bir `MessagePort` ile beslenen bir `AudioWorkletNode` (worklet kendi halkasını tutuyor; sayfa dilimler
doldukça blokları gönderiyor). Bir kullanıcı hareketinden sonraki ilk `CTRL.0` yazmasıyla başlıyor (tarayıcının
kendiliğinden çalma kuralı: Başlat'a ya da bir tuşa basmak sayılıyor), makine duraklayınca ya da parçası sayfadan
çıkınca duruyor; makinenin penceresindeki bir Sessiz düğmesine ve ton üretecinin ve sesli uyarıcının da uyduğu
uygulamanın ses kısmasına uyuyor. GUI testleri `--mute-audio` ile sürüyor.

### 3.1 Yapıldığı gibi (1. adım)

- **Aygıt** (`src/soc/osMachine/audio.ts`, `OsAudio`) tablodaki `0x00`-`0x10` yazmaçlarını taşıyor; `MUSIC_*`
  yazmaçları müzikle (3. adım) gelecek, o zamana dek 0 okunuyor. Tablonun açık bıraktığı iki ayrıntı: `CTRL.0`
  kapatılınca sıradaki kareler atılıyor, dolu FIFO'ya yapılan `DATA` yazması da atılıyor. Ana makine kareleri `take`
  ile alıyor (`OsMachine.takeAudio` ardından kesme hattını yeniden örnekliyor).
- **11.025 değil 22.050 Hz.** Freedoom'un efektlerinin çoğu 22.050 Hz'lik parçalar (69 `DS*` parçasının 44'ü;
  22'si 11.025 Hz, birer tanesi 16.000, 17.990 ve 44.100 Hz). Bu yüzden port 22.050 Hz'te karıştırıyor, 11.025 Hz'lik
  bir parçanın her örneğini iki kez çalıyor. FIFO böylece 186 ms tutuyor.
- **Oyun döngüsünde değil, kesmede karıştırılıyor.** Plandaki "her oyun tikinde doldur" yetişmedi: 15 MIPS'te bir
  bölüm karesi 80-200 ms sürüyor, yani bütün FIFO kadar; başsız testte karelerin dörtte biri eksik çıktı. Port
  (`tests/doom-step0/i_ldssound.c`) artık yarı-dolu kesmesini açıyor (PLIC kaynağı 13, M kipi bağlam 0) ve kesme
  işleyicisinde FIFO'yu 3.072 kareye kadar karıştırıyor; DMX'in Sound Blaster'ın DMA kesmesinde yaptığı gibi. Oyun ne
  yaparsa yapsın her 1.024 karede (46 ms) bir kesme geliyor; başsız testte WAD'ın yüklenmesi dahil tek kare eksik
  değil. Bir efekt oyun istedikten 93-139 ms sonra başlıyor. Oyunun kanallarda yaptığı değişiklikler kesmeler
  kapalıyken yapılıyor (`libc.c`'nin trap işleyicisi `lds_external_irq`'yu çağırıyor).
- **Maliyet.** demo1'in 300 karesi: önce kare başına 2.482.623 komut, sesle 2.630.414 (+%6).
- **Sayfa** (`src/parts/osMachine/sound.ts`; gösterilen sayfanın bir makinesi çalışırken `runtime.ts` her 10 ms'de
  pompalıyor): tek bir `AudioContext`, çalan her makine için bir `AudioWorkletNode` (işlemcisi bir Blob URL'den
  yükleniyor ve bağlamın hızına doğrusal olarak yeniden örnekliyor); kareler ses saatinin `LEAD_MS` (80 ms) önünden
  alınıyor. Pencerenin Ses düğmesi ya da uygulamanın ses düğmesi sesi kısınca, ya da tarayıcı bağlamın başlamasına
  izin vermeden önce, kareler yine alınıyor (duvar saatiyle) ve atılıyor; program aygıtı her durumda aynı görüyor. Bir
  takılmadan sonra birikenin en çok 250 ms'si alınıyor.

**Başsız.** Modelde (`src/soc/osMachine/audio.ts`) Web Audio yok: bir ana makine kareleri bir geri çağırmayla alıyor;
böylece `npm run measure:doom` bir çalışmanın ürettiği kareleri sayıp karışımı denetleyebiliyor (bilinen ses düzeyinde
bir atışın örneği, hiçbir şey çalmazken sessizlik).

## 4. Müzik (aynı aygıt, `MUSIC_*`)

Portun müzik modülü (`i_ldsmusic.c`) `mus2mid`'in yaptığı MIDI dosyasını kendi yığınında tutuyor, adresini ve
uzunluğunu yazıyor; bir `MUSIC_CTRL` yazması sayfanın baytları RAM'den bir kez kopyalamasını (gizli okuma, program için
veriyolu trafiği yok) ve çalmasını sağlıyor. Sayfanın sentezleyicisi MIDI dosyasını okuyor (biçim 0 / 1, tempo, nota
açma / kapama, program değişimi, denetleyici 7 ses düzeyi ve 10 yan (pan), perde bükme, kanal 10 davullar) ve her
programı birkaç ses biçiminden biriyle (kare, testere, üçgen, davullar için kısa bir gürültü patlaması), bir zarfla
çalıyor. Bir OPL2 ya da General MIDI modülü gibi duyulmayacak ama ezgiler tanınır ve makineye hiçbir maliyeti yok.
Sentezleyici bizim kodumuz: hiçbir ses fontu ya da üçüncü taraf çalgı bankası paketlenmiyor.

### 4.1 Yapıldığı gibi (3. adım)

- **Aygıt.** `OsAudio` (`src/soc/osMachine/audio.ts`) `0x20` .. `0x2C`'de dört yazmaç taşıyor: `MUSIC_ADDR`,
  `MUSIC_LEN` (en çok 512 KB), `MUSIC_CTRL` (yazma: 1 bir kez, 2 döngülü, 0 dur, 3 duraklat, 4 sürdür; okuma: şarkı
  çalarken 0 / 1 / 2, bit 8 duraklatılmış) ve `MUSIC_VOLUME` (0 .. 127, sınırlanıyor). Çalma yazması dosyayı o anda,
  makinenin `memory()` görünümüyle RAM'den kopyalıyor (veriyolu trafiği yok); RAM dışındaki ya da fazla uzun bir dosya
  hiçbir şey çalmıyor (okuma 0 veriyor). Şarkı `audio.music` {seq, bytes, loop, paused, volume}: `seq` her çalma,
  durdurma ve sıfırlamada artıyor, böylece ana makine değiştiğinde baştan başlıyor. Ana makine bir kez çalınan bir
  şarkıyı sonuna kadar çaldığında `endMusic(seq)`'i çağırıyor ve `MUSIC_CTRL` o andan sonra 0 okunuyor (başsız bir
  çalıştırmada, çalan bir ana makine olmadığından böyle bir şarkı durdurulana dek 1 okunuyor). Gizli bir `MUSIC_CTRL`
  yazması bir şey yapmıyor; sıfırlama şarkıyı durduruyor.
- **Port.** Müzik modülü efektlerin yanında, `i_ldssound.c`'de (ayrı bir `i_ldsmusic.c` değil: aygıtın adresini ve ses
  aygıtı listesini paylaşıyorlar). `RegisterSong` bir MUS lump'ını doomgeneric'in `mus2mid`'iyle MIDI dosyasına
  çeviriyor (`build.mjs` listesine eklendi) ve bellek dosyasını tutuyor; zaten MIDI olan bir lump olduğu gibi teslim
  ediliyor. Freedoom'un 41 şarkısının hepsi MIDI dosyası, yani paketlenen WAD'la `mus2mid` yalnız başka bir WAD'ın MUS
  şarkılarında çalışıyor. `PlaySong` adresi, uzunluğu ve 1 ya da 2'yi yazıyor; Doom'un müzik ses düzeyi (0 .. 127)
  `MUSIC_VOLUME`'a gidiyor.
- **Ana makine.** `src/parts/osMachine/midi.ts` dosyayı okuyor (biçim 0 / 1, çeyrek nota başına tık, herhangi bir
  izdeki tempo haritası, süren durum (running status), hızı 0 olan nota açmayı kapama sayma; sysex ve öbür meta olaylar
  atlanıyor; SMPTE zamanı ve biçim 2 reddediliyor). `midiSynth.ts` onu ses çıkışının AudioContext'inde çalıyor:
  General MIDI'nin sekizli program ailelerinin her biri için bir ses biçimi (piyanolar ve gitarlar çekilmiş tel gibi
  sönen, orglar ve kamışlılar tutulan bir kare, yaylılar ve pad'ler yavaş başlayan, baslar bir oktav aşağıda üçgen),
  kanal 10 süzgeçten geçen gürültü patlamalarından bir davul takımı (trampetler, hi-hat'ler, ziller, tomlar) ve kick'ler
  için düşen bir sinüs, her biri nota kapamadan bağımsız olarak tam uzunluğunda; denetleyiciler 7, 10, 11, 120 / 123, ±2 yarım ton perde bükme; en çok 40 ses (en eskisi
  gidiyor). Her 10 ms'lik ses tikinde 150 ms ilerisini zamanlıyor. `MachineMusic` (`sound.ts`) aygıtı izliyor: yeni bir
  `seq` şarkıyı yeniden okuyor, ses düzeyi izleniyor; ses kapalı, susturulmuş ya da engelliyken, ya da şarkı
  duraklatılmışken sentezleyici duruyor ve sonra kaldığı yerden sürüyor. Makinenin ilk şarkısıyla kuruluyor, yani hiç
  şarkı çalmayan bir makine hiç düğüm yapmıyor.
- **Testler.** `test:os-machine`: yazmaçlar (yazmada kopya, döngü / bir kez / dur, duraklat ve sürdür, RAM dışında ya
  da 512 KB'tan uzun dosya, ses düzeyi sınırı, gizli yazma, sıfırlama) ve MIDI okuyucu (başka bir izde tempo
  değişimiyle biçim 1, süren durum, hız 0, bir denetleyici, bir bükme; bozuk dosya ve SMPTE zamanı reddediliyor).
  `measure:doom -- sound`: başlığın şarkısı bir kez çalınmak üzere teslim ediliyor (2.792 bayt, 174 nota, 7,0 s),
  seviyeninki onun yerini döngülü alıyor (50.124 bayt, 5.483 nota, 130,6 s); ikisini de `midi.ts` okuyor. GUI testi:
  pencerede, Doom başlık ekranındayken sentezleyici nota başlatıyor (saniyede 50 kadar). Nasıl duyulduğu kulağa kalmış:
  onu hiçbir test yargılamıyor.

## 5. Kayıt deposu aygıtı (`0x1000_4000`)

RAM'de bir komut bloğuyla bir dosya deposu (program bir istek kuruyor, `GO` yazılınca aygıt çalıştırıyor):

| Konum | Yazmaç | Erişim |
| --- | --- | --- |
| `0x00` | `ID`: `0x4C44_5353` ("LDSS") | okuma |
| `0x04` | `REQ`: RAM'deki bir istek bloğunun adresi | okuma / yazma |
| `0x08` | `GO`: bir yazma isteği çalıştırıyor | yazma |
| `0x0C` | `RESULT`: 0 tamam, değilse bir hata (böyle bir dosya yok, dolu, fazla büyük) | okuma |

Bir istek bloğu: işlem (listele / oku / yaz / sil), bir dosya adı (en çok 63 bayt), bir arabellek adresi ve uzunluğu.
Aygıt isteği hemen, iki komut arasında, gizli veriyolu erişimleriyle çalıştırıyor (modellenecek bir DMA zamanlaması
yok). Sınırlar: 32 dosya, her biri 1 MB (bir Doom kaydı bir haritanın başında yaklaşık 60 KB, vanilla sınırıyla en çok
180 KB).

**Dosyalar nereye gidiyor.** Devreye göre değil, programa göre: sayfa depoyu parçanın yerleşik programıyla (`doom`) ya
da kullanıcının yüklediği bir program için dosya adıyla adlandırıyor. Masaüstü uygulaması dosyaları, Doom dosyalarının
köprüsünün yanındaki küçük bir köprüyle (`builtIn.ts`), kullanıcı verisi klasörü altında tutuyor (`doom-saves/` vb.);
web sürümü IndexedDB'de. Makinenin penceresi depoyu gösteriyor (dosyaları, boyutları, bir Temizle düğmesi); böylece
kullanıcı programın kaydettiklerini görüp silebiliyor.

**Portta.** libc.c'nin RAM dosyaları çalışma kopyası olarak kalıyor: başlangıçta port depoyu listeleyip `*.dsg`
dosyalarını RAM dosyalarına okuyor; yazmadan sonraki bir `fclose` ve bir `remove` / `rename` depoya da gidiyor. Doom,
kayıtlarının bir sıfırlamadan ya da ertesi günden sonra hâlâ orada olması dışında hiçbir şey fark etmiyor.

### 5.1 Yapıldığı gibi (2. adım)

- **Aygıt** (`src/soc/osMachine/saveStore.ts`, `OsSaveStore`): istek bloğu 80 bayt: `op` (0 listele, 1 oku, 2 yaz,
  3 sil), `buffer`, `length`, `out` (aygıt yazıyor: okumada dosyanın uzunluğu, arabellek küçük olsa da; listede
  baytlar) ve +16'da ad (64 bayt, NUL ile biten). Liste ad sırasıyla 68 baytlık kayıtlar yazıyor (64 bayta NUL ile
  doldurulmuş ad, ardından uzunluk). `RESULT`: 0 tamam, 1 böyle dosya yok, 2 dolu (32 dosya), 3 çok büyük (1 MB'tan
  fazla), 4 arabellek küçük, 5 hatalı istek (blok ya da arabellek RAM'de değil, bilinmeyen işlem, deponun almadığı bir
  ad). Ad 1 .. 63 baytlık yazdırılabilir ASCII; `/ \ : * ? " < > |` içermiyor, `.` ile başlamıyor, `.` ya da boşlukla
  bitmiyor ve Windows'un ayrılmış aygıt adlarından biri değil (`con`, `nul`, `com1` gibi, uzantısı ne olursa olsun);
  böylece ana makine onu aynı adlı bir dosya olarak tutabiliyor; masaüstünün denetimi de aynı. Aygıt RAM'e makinenin yeni `OsMachineContext.memory`'si ile erişiyor.
  Makineyi sıfırlamak dosyaları silmiyor; `GO`'ya gizli (hata ayıklayıcı) bir yazma hiçbir şey çalıştırmıyor.
- **Dosyalar sayfanın** (`src/parts/osMachine/saves.ts`): aygıt, bir programın bütün makinelerinin paylaştığı bir
  eşlem tutuyor (`attach`); eşlem arka uçtan bir kez yükleniyor ve her değişiklik sırayla, arka planda arka uca
  gidiyor. Depo programın adını taşıyor: yerleşik Doom için `doom`, yoksa yüklenen ELF'in dosya adı. Masaüstü uygulaması
  dosyaları `<userData>/<depo>-saves/` içinde tutuyor (`electron/osSaves.cjs`; iki adı da, Windows'un ayrılmış adları
  dahil, yeniden denetliyor ve geçici bir dosya üzerinden yazıyor); web sürümü IndexedDB'de (`lds-os-saves`). Doom,
  kayıtları yüklendikten sonra başlıyor.
- **Port**: RAM dosyaları temel adlarıyla anılıyor (Doom'un adlarında `./.savegame/` var); ilk dosya işlemi depodaki
  `*.dsg` dosyalarını RAM dosyalarına okuyor, bir yazma `fclose`'da depoya gidiyor, `remove` siliyor, `rename` yeni adı
  yazıp eskisini siliyor. Ayar dosyası `default.cfg` de aynı yolla tutuluyor (6.4.0'dan sonra eklendi:
  [os-machine-doom.tr.md](os-machine-doom.tr.md) §5).
- **Pencere** (`savesRow.tsx`) programın kayıtlarını boyutlarıyla listeliyor; Temizle ikinci tıklamadan sonra hepsini
  siliyor (çalışan program sıfırlanana dek RAM'deki kopyasını tutuyor).
- Henüz sınanmadı: web sürümünün IndexedDB arka ucu (web sürümünde Doom yok; kullanıcının kendi programına hizmet
  ediyor).

## 6. Testler (planlanan)

- `npm run test:os-machine`: yazmaç düzeyinde PCM aygıtı (ID, RATE, bir ana makine kare aldıkça FIFO'daki yer,
  boşalma, PLIC kaynağı 13'te yarı dolu kesmesi), müzik yazmaçları (MIDI baytlarının gizli kopyası), kayıt deposu
  (listele / oku / yaz / sil, sınırlar, hatalar).
- `npm run measure:doom -- sound` (başsız): yeni bir oyunda ateş edilince tabancanın sesinden sessiz olmayan kareler
  çıkıyor, sessiz bir başlık ekranı sessizlik üretiyor; müzik: başlık şarkısının MIDI dosyası veriliyor ve çözümleniyor.
- `npm run measure:doom -- saves`: sıfırlama boyunca da (depo dosyayı tutuyor, sonraki açılış onu yüklüyor).
- `node tests/os-machine/gui.mjs`: uygulamada (sessiz) Doom adımı ses çıkışının başladığını ve karelerin aktığını,
  sıfırlamadan önce yapılan bir kaydın sonra yükleme menüsünde olduğunu denetliyor.

## 7. Kullanıcıya sorular

1. Sıra: efektler, sonra makineden uzun yaşayan kayıtlar, sonra müzik. Ya da müzik kayıtlardan önce mi?
2. Müzik önerildiği gibi ana makinede küçük yerleşik bir sentezleyiciyle mi (işlemci maliyeti yok, 1993 sesi değil);
   yoksa ileride, kare hızı pahasına, programın içinde bir OPL2 öykünmesiyle mi?
3. Kayıtların programa göre uygulamanın kullanıcı verisinde (masaüstü) ve IndexedDB'de (web) tutulup makinenin
   penceresinde görünür ve silinebilir olması uygun mu?
