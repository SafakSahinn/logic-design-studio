# OS makinesi: ekran ve klavye (Doom adım 1) — özet

Ayrıntılar İngilizce belgede: [os-display-keyboard.md](os-display-keyboard.md).

Durum: Doom planının 1. adımı ([doom-step0.tr.md](doom-step0.tr.md) sonrası). Profil V'ye OS makinesinin kendi iki
aygıtı eklendi, böylece çıplak bir program resim çizebilir ve tuş okuyabilir. Kod: `src/soc/osMachine/display.ts`,
`src/soc/osMachine/keyboard.ts`, bağlantısı `src/soc/osMachine/profileV.ts`. Aygıt ağacında düğümleri yok (Linux
bunları sürmüyor); program onları adresinden bulur.

## 1. Bellek haritası

| Aygıt | Taban | Boyut | Kesme |
| --- | --- | --- | --- |
| Ekran | `0x3000_0000` | `0x2_0000` | - |
| Klavye | `0x1000_2000` | `0x1000` | PLIC kaynağı 12 |

Adresler QEMU `virt` benzeri haritanın boşluklarında; PLIC kaynağı 12 boştu (10 UART, 11 RTC, 24..31 kesme girişleri,
32..63 GPIO).

## 2. Ekran

320 × 200 piksel, her piksel 256 renklik bir paletin 8 bitlik sırası. Doom'un çizdiği biçim (`CMAP256`), 1990'ların
birçok PC oyununun biçimi (VGA kip 13h).

| Adres farkı | Yazmaç | Erişim |
| --- | --- | --- |
| `0x0000` | `ID`: `0x4C44_5346` ("LDSF") | okuma, sözcük |
| `0x0004` | `WIDTH`: 320 | okuma, sözcük |
| `0x0008` | `HEIGHT`: 200 | okuma, sözcük |
| `0x000C` | `PRESENT`: yazma resmi gösterir; okuma sıfırlamadan beri yazma sayısını verir | sözcük |
| `0x0400` | `PALETTE[256]`: `0x00RR_GGBB` | okuma / yazma, sözcük |
| `0x1_0000` | `PIXELS[64000]`: satır satır, piksel başına bir bayt | okuma / yazma, bayt, yarım sözcük, sözcük |

**Neden PRESENT.** Makine zaman dilimleriyle çalışıyor, pencere dilimlerin arasında çiziyor; yarım çizilmiş bir kareyi
yakalayabilirdi. PRESENT yazıldığı anda pikseller paletten geçirilip gösterilen kareye kopyalanır, pencere yalnız
onu gösterir. Hiç PRESENT yazmayan program için, sıfırlamadan sonraki ilk PRESENT'e kadar pencere canlı pikselleri
gösterir.

**Neden RAM'den doğrudan tarama değil de kopya.** Gerçek bir VGA kartının da kendi belleği var; kopya (16.000 sözcük
yazması) Doom'a kare başına yaklaşık 39.000 komuta mal oluyor, yaklaşık %1,6 (ölçüldü, doom-step0.tr.md §5).

## 3. Klavye

Tuşa basma ve bırakma olayları, 32 girişlik bir FIFO'da, kesmeyle.

| Adres farkı | Yazmaç | Erişim |
| --- | --- | --- |
| `0x00` | `DATA`: okuma en eski olayı alır: bit 31 geçerli, bit 8 = 1 basıldı / 0 bırakıldı, bit 7:0 tuş; boşsa 0 | okuma |
| `0x04` | `STATUS`: bit 5:0 bekleyen olay sayısı, bit 8 dolu FIFO yüzünden olay kayboldu (okuma temizler) | okuma |
| `0x08` | `CTRL`: bit 0 kesme izni | okuma / yazma |

Yalnız sözcük erişimi. `CTRL.0` açıkken ve bekleyen olay varken kesme hattı yüksektir.

**Tuş kodları.** USB HID klavye kullanım kodları (standart; Doom'un kendi kodları değil). Bunları programın istediğine
çevirmek portun işi (`DG_GetKey`), "port nedir?" dersinin (plan adım 4) konusu da tam olarak bu. Pencere tarayıcının
`KeyboardEvent.code` değerini çevirdiği için kullanıcının klavye düzeni önemli değil: W'nin yerindeki tuş W'dir.

## 4. Zaman

- **MTIME** (CLINT): komut zaman tabanında komut sayar (sözde 10 MHz); gerçek zaman tabanında seçilen hızla saati
  izler. Program seçilen hızı bilmeden bunu milisaniyeye çeviremez.
- **Goldfish RTC** (`0x0010_1000`): bilgisayar saatinin nanosaniyesi, `Date.now()` çözünürlüğünde (1 ms). Zaman
  tabanı ne olursa olsun gerçek zaman.

Doom'a gerçek milisaniye gerekiyor (saniyede 35 tik), 1 ms yeterli: port RTC'yi okuyor. Tekrarlanabilir olması gereken
başsız bir çalıştırma RTC'nin saatini değiştirir (`GoldfishRtc.now`).

## 5. Pencere

Profil V'de OS makinesi penceresinde bir Ekran paneli var: 320 × 200 resim, tam sayı katıyla keskin piksellerle
büyütülmüş, yalnız resim değişince yeniden çiziliyor. Üzerine tıklanınca odak ona geçer; tuş basma ve bırakmaları
klavyeye gider (otomatik tekrar yok). Odak gidince basılı kalan her tuş bırakılır.

## 6. Testler

`npm run test:os-machine`: iki aygıtın yazmaçları, FIFO, kesme ve profil V'de çizen, PRESENT yazan ve PLIC üzerinden
tuş olayları alan bir C programı. Doom ölçüm düzeneği (`npm run measure:doom`) PNG karelerini artık ekrandan alıyor.
