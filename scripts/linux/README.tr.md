# LDS Linux görüntüleri (RV32IMA, C yok, FPU yok), özet

Bu klasör LDS işletim sistemi makinesinin açtığı Linux çekirdeğini ve BusyBox initramfs'ini
sabitlenmiş upstream kaynaklardan üretir (v4 aşama E). Depoya hiçbir ikili dosya girmez; ayrıntılar
İngilizce [README.md](README.md) dosyasındadır.

- Sürümler: Linux 6.18.71 (longterm), Buildroot 2026.02.3 (LTS); GCC, binutils, musl ve BusyBox
  Buildroot'un kendi sabit sürümleri. Adresler ve SHA-256 değerleri [versions.env](versions.env)
  içinde.
- Hedef: `rv32ima_zicsr_zifencei`, ABI `ilp32`; çekirdek `allnoconfig` +
  [kernel/lds-rv32.config](kernel/lds-rv32.config), ardından yalnız `CONFIG_EXPERT` ile görünen seçenekler için
  [kernel/lds-rv32-expert.config](kernel/lds-rv32-expert.config) (`olddefconfig`; EXPERT `allnoconfig`'e girseydi
  PRINTK, MULTIUSER, FUTEX gibi çekirdek seçeneklerini kapatırdı). Sv32 MMU, S kipi, yerleşik SBI.
- Çekirdekte ayrıca: goldfish RTC sürücüsü ve `RTC_HCTOSYS` (`date` gerçek tarihi gösterir, `hwclock` çalışır);
  GPIOLIB, SiFive GPIO0 sürücüsü, `/dev/gpiochipN` ve `/sys/class/gpio`. initramfs'te libgpiod 2 araçları
  (`gpiodetect`, `gpioinfo`, `gpioget`, `gpioset`, `gpiomon`).
- OS makinesinde `poweroff` syscon poweroff (test bitiricisi, çıkış kodu 0), `reboot` SBI SRST üzerinden gider;
  makine aynı çekirdeği yeniden açar.
- Derleme: depo kökünde `wsl -e bash scripts/linux/build.sh`. Root gerekmez; eksik GNU cpio
  `~/.local` içine derlenir. İlk derleme 20 çekirdekte yaklaşık 17 dakika.
- Çıktılar: WSL'de `~/lds-linux/out/` (Windows'tan `\\wsl.localhost\Ubuntu\home\<kullanıcı>\lds-linux\out\`)
  ve derlemeyi çalıştıran checkout'ta `build/linux/` (gitignore'da): `Image`, `Image-initramfs`,
  `rootfs.cpio`, `rootfs.cpio.gz`, `vmlinux`, `System.map`, `*.config`, `versions.txt`, `SHA256SUMS`.
- Açılış: S kipinde `a0 = 0`, `a1 = DTB`, `Image` 4 MB hizalı bir adrese (yerleşik SBI ile RAM
  başı `0x8000_0000`) yüklenir; `bootargs = "console=ttyS0 earlycon=sbi"`.
- Doğrulama: `verify.sh`, çekirdekte ve initramfs'teki her ELF dosyasında 16 bitlik (C) komut
  olmadığını, Image başlığını ve initramfs içeriğini denetler. İsteğe bağlı `qemu-check.sh`
  görüntüleri C/F/D'siz bir QEMU `virt` hart'ında açar.
- Lisans: Linux ve BusyBox GPL-2.0; görüntüleri dağıtan, `versions.env` içindeki değiştirilmemiş
  kaynakları ve bu klasördeki yapılandırmaları da sunmalıdır.
- Bir yapılandırma değişikliğinden sonra yeniden derleme yaklaşık 2 dakika sürer.
