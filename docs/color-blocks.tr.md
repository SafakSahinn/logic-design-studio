# Renkli Bloklar: karo ve sprite çipinde renkli bir düşen bloklar oyunu

[English](color-blocks.md)

Renkli Bloklar, RV32I Oyun Konsolu için renkli bir düşen bloklar oyunudur. Görüntüyü, konsolun genişleme yoluna
bağlı yerleşik karo ve sprite grafik işlemcisi üretir. İşlemci hiçbir zaman piksel çizmez. Renkleri, 8 x 8'lik karo
resimlerini, harita girdilerini ve sprite konumlarını yazar; 256 x 240'lık görüntüyü bunlardan çipin kendisi
oluşturur.

* Hazır devre: **Hazır Devreler > İşlemci > Renkli Bloklar (RV32I + Karo ve Sprite)**. ROM oyunu zaten taşıdığı
  için hazır devre açılır açılmaz oynanır.
* Örnek: **Araçlar > C / C++ programı… > Örnekler > Renkli Bloklar**. Oyunu okumak ya da değiştirmek için aç, sonra
  **Derle ve yükle**'ye bas.

Rehber önce devrenin nasıl kurulduğunu gösterir. Ardından programı, örneğin kaynağının yazıldığı sırayla adım adım
kurar.

## Oynamak

| Düğme | Başlık ekranında | Oyunda |
| --- | --- | --- |
| LEFT / RIGHT | başlangıç seviyesini seçer (1-10) | parçayı kaydırır (basılı tutulursa tekrarlar) |
| A | oyunu başlatır | parçayı saat yönünde döndürür |
| B | | parçayı bir anda bırakır |
| DOWN | | parçayı bir satır indirir (basılı tutulursa kısa bir an sonra her karede bir satır düşer) |
| UP | | oyunu duraklatır, yeniden basınca sürdürür |

Joystick de çalışır: yarıdan fazla itildiğinde ok düğmeleri gibi sayılır.

* Her biri kendi renginde, 4 bloktan oluşan 7 parça vardır ve rastgele gelir. Aynı parça üç kez üst üste gelmez.
  Sıradaki parça NEXT kutusunda görünür.
* Parça kendi kutusunda döner (3 x 3 hücre, uzun parça için 4 x 4), yaygın döndürme sistemindeki gibi. Bu yüzden S,
  Z ve uzun parça bazı dönüşlerde bir sütun yana kaymış gibi görünür: kutu yerinde durur, bloklar kutunun tam
  ortasında değildir. Kare dönmez.
* Bulunduğu yerde dönemeyen bir parça önce bir sütun sola, sonra bir sütun sağa kayarak dönmeyi dener. Uzun parça
  iki sütun da dener.
* Dolan bir satır beyaz yanıp söner ve silinir. Bir seferde silinen satırların puanı: 1 satır = 100, 2 = 300,
  3 = 500, 4 = 800, seviyeyle çarpılır. DOWN her satır için 1 puan, B her satır için 2 puan ekler.
* Her 10 satırda seviye bir artar (en çok 15) ve parçalar daha hızlı düşer.
* Yeni parça sığmazsa oyun biter. Kuyu aşağıdan yukarı gri bloklarla dolar, A başlık ekranına döner. HIGH en iyi
  skoru RESET'e kadar saklar.

## Devre

Hazır devre, genişleme yolunun 2. yuvasında karo ve sprite çipi olan RV32I Oyun Konsoludur. Çip, **RV32I + Karo ve
Sprite** hazır devresindeki gibi bağlanır: üst sayfada bağlayıcının tünelleri ve biraz yapıştırıcı mantık
([expansion-bus.tr.md](expansion-bus.tr.md), "Yerleşik çipleri bağlamak").

| Sinyal | Yapıştırıcı |
| --- | --- |
| çip seçimi | yuva 2, `0xF000_1400`: çipin 0x00-0x7F sözcükleri, yani yazmaçları |
| `ADDR` | sıfırlarla 13 bite genişletilmiş `EXP_A` |
| `WE` | `CS2 VE EXP_WR` |
| `DIN` | `EXP_WD[15:0]` |
| `RE` | sabit 1 (bu çipte okumanın yan etkisi yoktur) |
| `EXP_Q2` | 32 bite genişletilmiş `DOUT` |

Program, çipin görüntü belleğine (paletler, sprite'lar, karo haritası, karo resimleri) iki yazmacı üzerinden ulaşır.
**VADDR** görüntü belleğinde bir adres tutar. **VDATA**'ya yapılan her yazma o adrese bir sözcük yazar ve VADDR'yi
1 ilerletir. CTRL'de INC32 açıksa VADDR 32 ilerler, böylece yazmalar haritanın bir sütununda aşağı iner. Yazmaçların
tam listesi [tile-sprite-registers.md](tile-sprite-registers.md) dosyasındadır.

RV32I + Karo ve Sprite hazır devresinden iki ayar farklıdır. İkisi de kendin değiştirebileceğin özniteliklerdir:

1. **Saat (CLK)** araç çubuğunu izlemez, kendi **4,2 kHz** hızında çalışır. Oyun hızını çevrim sayacıyla ayarlar: bir
   kare 105 çevrimdir, 4,2 kHz'te bu saniyede 40 kare eder. Saat araç çubuğunun 1 MHz'ini izleseydi oyun bilgisayarın
   yetişebildiği kadar hızlı çalışır, hızı da bilgisayarın yüküyle değişirdi.
2. **Çipin ışın hızı** "Saatte 4 satır"dır (timing -2). Işının bir karesi böylece 264 / 4 = 66 saat sürer ve çip
   4,2 kHz'te saniyede yaklaşık 64 yeni görüntü verir. Bu, oyunun saniyedeki 40 karesinden sıktır; her değişiklik bir
   sonraki kare başlamadan ekrandadır.

Devreyi kendin kurmak için **RV32I + Karo ve Sprite** hazır devresini aç, TILE/SPRITE çipini seç ve *Işın hızı*nı
"Saatte 4 satır" yap. Sonra örneği yükle, derle ve çalıştır. Araç çubuğunun saatiyle de oyun oynanır ama hızı
bilgisayarına bağlıdır. Hazır devrenin kendi 4,2 kHz saati hızı sabit tutar.

## Program, adım adım

Aşağıdaki her adım, örneğin `main.c` dosyasının bir bölümüdür ve dosyadaki sırayla verilmiştir. Oyunu sen de aynı
sırayla yazabilirsin. Her adımdan sonra derleyip yükleyerek o adımın neyi eklediğini görebilirsin.

### 1. Renkler ve karo resimleri

Çipte 16 renkli 8 palet vardır, her renk 12 bitlik bir `0x0RGB` değeridir. 0-3 paletleri arka plan haritası için,
4-7 paletleri sprite'lar içindir. Bir paletin 0. rengi saydamdır; 0. paletin 0. rengi ise arka fondur.

| Palet | İçindekiler |
| --- | --- |
| 0 | ekran: arka fon, beyaz yazı, kuyunun iki mavisi, çerçevenin üç grisi, yanıp sönme rengi |
| 1 | 0-3 parçalarının blokları: her biri üç renk (yüz, açık kenar, koyu kenar) |
| 2 | 4-6 parçalarının blokları ve gri |
| 3 | başlıklar için sarı |
| 4, 5 | düşen parçanın sprite'ları için 1 ve 2'nin kopyaları |

Bir karo resmi, pikseli 4 bit olan 8 x 8 pikseldir: 16 sözcük, her piksel bir onaltılık hane. Örnek tek bir blok
resmi saklar: 1 (yüz), 2 (açık kenar) ve 3 (koyu kenar) haneleriyle çizilmiş `BLOCK`. *k*. renk grubunun bloğu her
haneye 3 *k* ekler; bu, her sözcüğe `0x3333 * k` eklemek demektir. Böylece 8 blok karosu, sözcük başına tek bir
toplamayla tek bir tablodan çıkar. Kuyunun çerçevesi de aynı resmin ekran renkleri 4-6 ile çizilmiş halidir.

Yazılar da karodur. Yazı tipi 5 x 7 pikseldir, satır başına bir bayt; `setup_chip` oyun başlarken her satırı çipin
4 bitlik piksellerine açar. Her karakter kendi ASCII kodunun karosuna yazılır: `'A'` 65. karodur. Böylece bir dizgi
haritaya olduğu gibi yazılır, karakter başına tek bir VDATA yazması (`text()`).

### 2. Ekran

Harita 32 x 32 karodur, bunların 32 x 30'u ekrandadır. Kuyu 11. sütun, 5. satırdan başlayan 10 x 20 hücredir; her
hücre bir karodur. `draw_screen` hiç değişmeyen kısımları yazar: başlık, kuyunun çerçevesi ve SCORE, HIGH, LEVEL,
LINES, NEXT başlıkları. Çerçevenin iki yan duvarı INC32 açıkken yazılır, böylece her yazma bir satır aşağı iner.

### 3. Parçalar

Her parça, kenarı 2, 3 ya da 4 hücre olan bir kutudaki 4 hücredir (`SHAPE`, `BOX_SIZE`). `make_turns` başta her
parçayı kutusunda bir kez döndürür ve dört dönüşün hepsini saklar:

* `box_row`: çarpışma sınaması için kutunun satırları, 4 bitlik maskeler olarak;
* `box_left` ve `box_right`: duvarlar için hücrelerin uzandığı sütunlar;
* `cell_x` ve `cell_y`: sprite'lar için her hücrenin kutudaki yeri, piksel olarak.

Yerleşen bloklar, [Tuğla Oyunu](brick-game.tr.md) cihazındaki gibi satır başına 10 bitlik bir sözcükte tutulur
(`field`). Kuyunun altındaki dört dolu satır tabanı oluşturur. Parçanın 4 satır maskesi ile alanın 4 satırının
VE'si 0 veriyorsa parça sığar (`fits`). Bu, hücreler üzerinde döngü olmadan dört VE işlemidir.

### 4. Düşen parça 4 sprite'tır

Çip haritanın üzerinde en çok 64 sprite gösterir. Düşen parça 0-3 sprite'larını kullanır: her blok için bir sprite,
parçanın blok karosu ve 4 ya da 5 numaralı sprite paleti. Parçayı kaydırmak yalnızca 4 sprite'ın X ve Y'sini yazar;
bu da sprite başına üç yazmadır (VADDR, X, Y). Parça düşerken altındaki haritaya hiç dokunulmaz.

Parça yerleşince 4 hücresi harita girdisi olur (`land`): her birini `ts_map` yazar. Yerleşen blokların renkleri
RAM'de de tutulur, her satır 10 baytlık bir dizidir (`colour`). Satırlar silindiğinde program aşağı inen satırları
yeniden çizmek için bunlara ihtiyaç duyar.

### 5. Bir kare

`next_frame` çevrim sayacında karenin zamanını bekler (105 çevrim), düğmeleri okur (`keys` basılı
olanlar, `pressed` bu karede yeni basılanlar) ve çalan sesi ilerletir. `play_game` içindeki oyun döngüsü
her karede şunları yapar:

1. UP oyunu duraklatır;
2. LEFT / RIGHT parçayı kaydırır (basılı tutulunca 11 kare sonra, ardından her 4 karede bir tekrarlar);
3. A parçayı döndürür; bulunduğu yerde sığmazsa yan sütunları dener;
4. B parçayı bir anda bırakır;
5. bir sonraki düşüşe kadar geri sayar (`FALL_FRAMES[level]`, DOWN basılıyken her kare) ve parçayı bir satır
   indirir; inemiyorsa yerleştirir;
6. çipe bir kez yazar: parça kaydıysa ya da döndüyse 4 hareketli nesnenin tamamını, yalnızca düştüyse yalnız
   satırlarını.

Düğmeye basılmayan bir kare, düğme denetimlerini tek bir sınamayla atlar. Sıradan bir kare birkaç düzine komut ve
çipe birkaç yazmadır; 105 çevrimin içinde kalır: parçanın bir satır düştüğü bir kare bile (DOWN basılıyken) 90 çevrim
kadar sürer. Bunu üç şey sağlar. Düğmeler, `main`'in başta hazırladığı bir tablodan okunur (`joystick_keys`,
`read_input`'un joystick kuralları), yalnızca düşüş olan bir kare hareketli nesnelerin yalnız satırlarını yazar
(`show_piece_row`) ve DOWN'un puanları `soft_points`'te sayılıp skora bir kez, parça yerleşirken eklenir. Kaydırmayla
düşüşün aynı kareye denk geldiği bir kare biraz gecikebilir. Yine de zaman çizelgesi korunur; yapacak işi daha az
olan sonraki kareler aradaki zamanı kapatır. Satır silmek gibi bütün bir kare kadar gecikmiş bir kare ise zaman
çizelgesini o andan yeniden başlatır. Hiçbir şey atlanmaz ve oyun sonradan arayı kapatmak için acele etmez.

### 6. Satır silmek

Yalnızca az önce yerleşen parçanın satırları dolmuş olabilir; `land` bu 4 satıra bakar. Dolan her satır:

* yanıp söner: satır beyaz karoyla, sonra yeniden kendi renkleriyle yazılır, 3 kez, her biri 4 kare;
* çıkar: üstündeki alan sözcükleri ve renk satırı işaretçileri bir aşağı kayar. Boşalan renk satırı en üste geçer;
  yalnızca işaretçiler yer değiştirir, renk baytları kopyalanmaz;
* yeniden çizilir: yalnızca blok bulunan en üst satırdan silinen en alt satıra kadar.

Ardından skor, LINES ve her 10 satırda bir seviye artar.

### 7. Bölmesiz sayılar

SCORE, HIGH ve LINES BCD olarak tutulur, 4 bitte bir ondalık hane. Toplama `bcd_add` ile yapılır, bölme olmadan
birkaç komut; bir haneyi çizmek de `'0' + hane` kadar kolaydır. Bırakma puanları (100'ün altında) onlar hanesi
`(puan * 205) >> 11` kaydırmalarla hesaplanarak BCD'ye çevrilir: 10 çıkaran bir döngüyü derleyici yavaş kitaplık
bölmesine çağrıya çevirirdi, çünkü RV32I'da bölme komutu yoktur. Skor, konsolun onaltılık hanelerinde (OUT) de görünür;
orada BCD ondalık sayı olarak okunur.

### 8. Ses

Bir ses, 0 ile biten bir nota listesidir; saniyede 30 nota (`0x10 | nota`, TONE yazmacının beklediği gibi).
`play()` yalnızca listeyi seçer. Sıradaki notayı `next_frame` her 4 karenin 3'ünde çalar (`sound_phase`); böylece
sesler saniyede 40 karede de uzunluklarını korur ve oyunu hiç bekletmez. Kaydırma,
döndürme, yerleşme, satır silme, dört satır, yeni seviye, başlangıç, duraklatma ve oyun sonu için ayrı sesler vardır.

### 9. Başlık ve oyun sonu

Başlık ekranı kuyuya küçük bir renkli blok yığını çizer, PRESS A yazar ve LEFT / RIGHT ile başlangıç seviyesini
seçtirir. A'ya basıldığında çevrim sayacı rastgele sayı tohumuna katılır, böylece her oyunda farklı parçalar gelir.
GAME OVER'da kuyu aşağıdan yukarı, satır başına 3 karede griyle dolar; skor daha iyiyse HIGH'a geçer ve A'ya
basılana kadar GAME OVER yazısı görünür.

## Testler

`npm run test:rv32i-games` oyunu derlenmiş çekirdekte oynar (`colorBlocks` işi). Bir betik oyunu başlatır, düşme
hızını ölçer, önce 2 sonra 4 satır siler ve skoru her parçanın düştüğü yerden hesaplayarak denetler; oyunu
duraklatır, GAME OVER'a ulaşır ve yeni bir oyun başlatır. Sesleri ve motorun çekirdekle aynı çip durumunu
koruduğunu da denetler. `colorBlocksImage` işi, hazır devrenin ROM'unun örneğin şu anki derlenmiş hali olduğunu
denetler (`COLOR_BLOCKS_IMAGE_UPDATE=1`, `src/presets/rv32i/colorBlocksImage.ts` dosyasını yeniden yazar). Ardından
hazır devreyi kendi ROM'undan oynatır ve hızı denetler: 4,2 kHz'te, düğmelere basılırken bile, 1. seviyede her
40 x 105 = 4200 çevrimde bir satır düşer. `npm run test:gui-perf colorBlocks` oyunu masaüstü uygulamasında ölçer.
