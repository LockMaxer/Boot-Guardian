ARCH ?= x86_64
CC ?= gcc
LD ?= ld
OBJCOPY ?= objcopy
EFI_INCLUDE ?= /usr/include/efi
EFI_LIBDIR ?= /usr/lib
EFI_CRT ?= $(EFI_LIBDIR)/crt0-efi-$(ARCH).o
EFI_LDS ?= $(EFI_LIBDIR)/elf_$(ARCH)_efi.lds
BUILD_DIR := build
OBJECT := $(BUILD_DIR)/BootGuardian.o
SHARED_IMAGE := $(BUILD_DIR)/BootGuardian.so
EFI_IMAGE := $(BUILD_DIR)/GuardianEXP.efi
EFI_FALLBACK := $(BUILD_DIR)/BOOTX64.EFI

CFLAGS := -I$(EFI_INCLUDE) -I$(EFI_INCLUDE)/$(ARCH) -fpic -ffreestanding \
	-fno-stack-protector -fno-stack-check -fshort-wchar -mno-red-zone \
	-maccumulate-outgoing-args -DEFI_FUNCTION_WRAPPER -Wall -Wextra -O2

.PHONY: all clean verify
all: $(EFI_IMAGE) $(EFI_FALLBACK)

$(BUILD_DIR):
	mkdir -p $(BUILD_DIR)

$(OBJECT): BootGuardian.c | $(BUILD_DIR)
	$(CC) $(CFLAGS) -c $< -o $@

$(SHARED_IMAGE): $(OBJECT)
	$(LD) -nostdlib -znocombreloc -T $(EFI_LDS) -shared -Bsymbolic \
		$(EFI_CRT) $< -L$(EFI_LIBDIR) -lefi -lgnuefi -o $@

$(EFI_IMAGE): $(SHARED_IMAGE)
	$(OBJCOPY) -j .text -j .sdata -j .data -j .dynamic -j .dynsym \
		-j .rel -j .rela -j .reloc --output-target=efi-app-$(ARCH) $< $@

$(EFI_FALLBACK): $(EFI_IMAGE)
	cp $(EFI_IMAGE) $(EFI_FALLBACK)

verify: $(EFI_IMAGE) $(EFI_FALLBACK)
	file $(EFI_IMAGE) $(EFI_FALLBACK)
	objdump -p $(EFI_IMAGE) | grep -E 'Subsystem.*EFI application'

clean:
	rm -rf $(BUILD_DIR)

[executed on device: LinuxMint (07d26072-608d-4638-ab1d-0e014f155998)]