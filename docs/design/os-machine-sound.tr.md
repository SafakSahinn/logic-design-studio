# OS makinesi: ses ve makineden uzun yaşayan kayıtlar (tasarım, yapılmadı)

İngilizce sürüm: [os-machine-sound.md](os-machine-sound.md).

Durum: **öneri, kullanıcının onayını bekliyor.** Burada anlatılanların hiçbiri henüz yapılmadı. Belge,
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
