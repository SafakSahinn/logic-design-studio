# OS makinesinde gerçek Linux'u açmak (v4 E aşaması, E3 işi) — özet

Ayrıntılar İngilizce belgede: [linux-boot.md](linux-boot.md).

- **Görüntüler**: E2'nin betikleri üretir (`scripts/linux/README.tr.md`): Windows'ta depo kökünde
  `wsl -e bash scripts/linux/build.sh`. Çıktılar WSL'de `~/lds-linux/out/` ve derlemeyi çalıştıran kopyanın
  `build/linux/` klasörü (gitignore'da). Testler `build/linux/` ya da `$LDS_LINUX_DIR` klasörünü okur: `Image`,
  `rootfs.cpio.gz`, `rootfs.cpio`, `Image-initramfs`, `System.map`. GPL ikilileri depoya girmez.
- **Pencerede**: Kip = Linux, RAM 32 ya da 64 MB, Çekirdek… = `Image`, Initramfs… = `rootfs.cpio.gz`, bootargs
  `console=ttyS0 earlycon=sbi` (varsayılan), Başlat. "LDS Linux" başlığı ve `#` istemi yaklaşık 6 saniyede gelir.
- **Başsız**: `npm run test:linux-boot` üç kez açar (32 MB'ta Image + rootfs.cpio.gz, 64 MB'ta Image-initramfs,
  SBI konsolunda `console=hvc0`), istemi bekler, `uname -a`, `cat /proc/cpuinfo`, `ls /`, `echo $((6*7))`,
  `cat /proc/interrupts`, `poweroff` yazıp çıktıları denetler; komut sayısını, süreyi, MIPS'i ve çekirdek
  günlüğünün saatine karşı komut sayısını yazar. Görüntüler yoksa SKIP der.
- **Arayüz denetimi**: `tests/os-machine/gui.mjs` (önce `npm run build`), görüntüler varsa en sonda aynı açılışı
  pencerede yapar ve `uname -a` çalıştırır.
- **Değişiklik**: Image artık RAM tabanına (0x8000_0000) yüklenir, taban + text_offset'e (0x8040_0000) değil;
  RV32 çekirdeği kendi yükleme adresinin altındaki RAM'i kullanmıyordu (32 MB'ta 24016K yerine 28076K boş).
- **Hız**: üç sıcak nokta düzeltildi (her çevrilen bellek erişiminde gereksiz hata metni biçimlendirme, küçük
  kod çözme önbelleği, her erişimde yeni bir veriyolu işlemi). İsteme kadar 32 MB + rootfs.cpio.gz:
  11,5 s / 5,4 MIPS → 3,5 s / 18 MIPS; pencerede 5,7 s. WASM motoru gerekmiyor.
- **Çekirdek yapılandırması**: değişiklik gerekmedi.
- **Eksikler**: RTC yok (tarih 1970), `stty -a` pencere boyutu uyarısı, kabuktan `reboot` ve çekirdeğe GDB
  denenmedi.
