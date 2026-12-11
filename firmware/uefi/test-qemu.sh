#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
UEFI_DIR="$ROOT/firmware/uefi"
TMP="$(mktemp -d /tmp/guardian-exp-qemu.XXXXXX)"
ESP="$TMP/esp.img"
VARS="$TMP/OVMF_VARS.fd"
MONITOR="$TMP/monitor.sock"
QEMU_PID=""

OVMF_CODE=/usr/share/OVMF/OVMF_CODE_4M.fd
OVMF_VARS=/usr/share/OVMF/OVMF_VARS_4M.fd

cleanup() {
  if [[ -n "$QEMU_PID" ]]; then
    kill "$QEMU_PID" 2>/dev/null || true
    wait "$QEMU_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP"
}
trap cleanup EXIT

for tool in make gcc ld objcopy qemu-system-x86_64 mkfs.vfat mmd mcopy mtype socat; do
  command -v "$tool" >/dev/null || { echo "Missing required tool: $tool" >&2; exit 2; }
done
[[ -r "$OVMF_CODE" && -r "$OVMF_VARS" ]] || {
  echo "OVMF firmware files not found at /usr/share/OVMF. Install the OVMF package." >&2
  exit 2
}

make -C "$UEFI_DIR" verify

# Build distinct EFI children so the test proves which discovered path was launched.
build_child() {
  local name="$1"
  shift
  gcc -I/usr/include/efi -I/usr/include/efi/x86_64 -fpic -ffreestanding \
    -fno-stack-protector -fno-stack-check -fshort-wchar -mno-red-zone \
    -maccumulate-outgoing-args -DEFI_FUNCTION_WRAPPER -Wall -Wextra -O2 "$@" \
    -c "$UEFI_DIR/tests/ChildTest.c" -o "$TMP/$name.o"
  ld -nostdlib -znocombreloc -T /usr/lib/elf_x86_64_efi.lds -shared -Bsymbolic \
    /usr/lib/crt0-efi-x86_64.o "$TMP/$name.o" -L/usr/lib -lefi -lgnuefi \
    -o "$TMP/$name.so"
  objcopy -j .text -j .sdata -j .data -j .dynamic -j .dynsym -j .rel -j .rela \
    -j .reloc --output-target=efi-app-x86_64 "$TMP/$name.so" "$TMP/$name.efi"
}
build_child ChildWindows -DCHILD_WINDOWS_TEST=1
build_child ChildSystemd -DCHILD_SYSTEMD_TEST=1
build_child ChildOther

truncate -s 64M "$ESP"
mkfs.vfat -F 32 "$ESP" >/dev/null
for dir in EFI EFI/BOOT EFI/Microsoft EFI/Microsoft/Boot EFI/systemd EFI/refind EFI/Linux; do
  mmd -i "$ESP" "::/$dir"
done
mcopy -i "$ESP" "$UEFI_DIR/build/GuardianEXP.efi" ::/EFI/BOOT/BOOTX64.EFI
mcopy -i "$ESP" "$TMP/ChildWindows.efi" ::/EFI/Microsoft/Boot/bootmgfw.efi
mcopy -i "$ESP" "$TMP/ChildSystemd.efi" ::/EFI/systemd/systemd-bootx64.efi
mcopy -i "$ESP" "$TMP/ChildOther.efi" ::/EFI/refind/refind_x64.efi
mcopy -i "$ESP" "$TMP/ChildOther.efi" ::/EFI/Linux/test-uki.efi
for index in 2 3 4 5 6 7; do
  mcopy -i "$ESP" "$TMP/ChildOther.efi" "::/EFI/Linux/test-uki-0$index.efi"
done
cp "$OVMF_VARS" "$VARS"

# This uses a disposable OVMF variable store and a temporary FAT disk only.
# In the standard OVMF profile BootCurrent is the USB entry. This fixture has
# Scroll through the 17-entry fixture to the first discovered application.
# After the Windows test child returns, one Down selects systemd-boot.
qemu-system-x86_64 -machine q35 -m 512 -cpu qemu64 \
  -drive if=pflash,format=raw,readonly=on,file="$OVMF_CODE" \
  -drive if=pflash,format=raw,file="$VARS" \
  -device qemu-xhci \
  -drive id=usbstick,if=none,format=raw,file="$ESP" \
  -device usb-storage,drive=usbstick \
  -monitor unix:"$MONITOR",server,nowait -display none -serial null \
  >"$TMP/qemu.log" 2>&1 &
QEMU_PID="$!"

for attempt in $(seq 1 30); do
  [[ -S "$MONITOR" ]] && break
  sleep 0.2
done
[[ -S "$MONITOR" ]] || { cat "$TMP/qemu.log"; echo "QEMU monitor did not start." >&2; exit 1; }

sleep 7
for key in $(seq 1 15); do
  printf 'sendkey down\n' | socat - "UNIX-CONNECT:$MONITOR" >/dev/null 2>&1
  sleep 0.12
done
for key in $(seq 1 9); do
  printf 'sendkey up\n' | socat - "UNIX-CONNECT:$MONITOR" >/dev/null 2>&1
  sleep 0.12
done
printf 'sendkey ret\n' | socat - "UNIX-CONNECT:$MONITOR" >/dev/null 2>&1
sleep 2
# If StartImage did not return to the Guardian menu, this second selection
# cannot run. The selected row remains Windows, so one Down reaches systemd-boot.
printf 'sendkey down\n' | socat - "UNIX-CONNECT:$MONITOR" >/dev/null 2>&1
sleep 0.3
printf 'sendkey ret\n' | socat - "UNIX-CONNECT:$MONITOR" >/dev/null 2>&1
sleep 2

kill "$QEMU_PID" 2>/dev/null || true
wait "$QEMU_PID" 2>/dev/null || true
QEMU_PID=""

if mtype -i "$ESP" ::/guardian-exp-qemu-windows.ok 2>/dev/null | grep -q 'GUARDIAN_EXP_CHILD_OK' &&
   mtype -i "$ESP" ::/guardian-exp-qemu-systemd.ok 2>/dev/null | grep -q 'GUARDIAN_EXP_CHILD_OK' &&
   ! mtype -i "$ESP" ::/guardian-exp-qemu-other.ok 2>/dev/null | grep -q 'GUARDIAN_EXP_CHILD_OK'; then
  echo "PASS: Guardian EXP chainloaded Windows Boot Manager, returned to its menu, then chainloaded systemd-boot; both unique markers were confirmed."
else
  echo "FAIL: Windows/systemd chainloading or return-to-menu sequence did not complete. Check OVMF boot-entry ordering and QEMU output." >&2
  cat "$TMP/qemu.log" >&2
  exit 1
fi
