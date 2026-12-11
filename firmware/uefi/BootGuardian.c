#include <efi.h>
#include <efilib.h>

#define MAX_OPTIONS 48
#define MAX_FILE_OPTIONS 64
#define MAX_FILE_PATH_CHARS 260
#define MAX_FILE_INFO_BYTES 2048
#define MENU_VISIBLE_ITEMS 12
#define MAX_VARIABLE_BYTES 65536
#define MAX_TITLE_CHARS 96
#define END_TYPE 0x7f
#define END_ENTIRE 0xff

static EFI_GUID GlobalVariableGuid = {
    0x8BE4DF61, 0x93CA, 0x11d2,
    {0xAA, 0x0D, 0x00, 0xE0, 0x98, 0x03, 0x2B, 0x8C}
};
static EFI_GUID LoadedImageProtocolGuid = {
    0x5B1B31A1, 0x9562, 0x11d2,
    {0x8E, 0x3F, 0x00, 0xA0, 0xC9, 0x69, 0x72, 0x3B}
};
static EFI_GUID SimpleFileSystemProtocolGuid = EFI_SIMPLE_FILE_SYSTEM_PROTOCOL_GUID;
static EFI_GUID FileInfoGuid = EFI_FILE_INFO_ID;

typedef struct {
    UINT16 id;
    CHAR16 title[MAX_TITLE_CHARS];
    VOID *raw;
    EFI_DEVICE_PATH_PROTOCOL *device_path;
    UINTN device_path_size;
    VOID *optional_data;
    UINTN optional_data_size;
    BOOLEAN active;
} BOOT_OPTION;

typedef struct {
    EFI_HANDLE volume;
    CHAR16 path[MAX_FILE_PATH_CHARS];
    CHAR16 title[MAX_TITLE_CHARS];
} EFI_FILE_OPTION;

static EFI_HANDLE gImage;

static EFI_STATUS ReadVariable(CHAR16 *name, VOID **buffer, UINTN *buffer_size) {
    EFI_STATUS status;
    UINTN size = 0;
    VOID *data = NULL;
    *buffer = NULL;
    *buffer_size = 0;

    status = uefi_call_wrapper(gRT->GetVariable, 5, name, &GlobalVariableGuid, NULL, &size, NULL);
    if (status != EFI_BUFFER_TOO_SMALL || size == 0) return status;
    if (size > MAX_VARIABLE_BYTES) return EFI_BAD_BUFFER_SIZE;

    status = uefi_call_wrapper(gBS->AllocatePool, 3, EfiLoaderData, size, &data);
    if (EFI_ERROR(status)) return status;
    status = uefi_call_wrapper(gRT->GetVariable, 5, name, &GlobalVariableGuid, NULL, &size, data);
    if (EFI_ERROR(status)) {
        uefi_call_wrapper(gBS->FreePool, 1, data);
        return status;
    }
    *buffer = data;
    *buffer_size = size;
    return EFI_SUCCESS;
}

static BOOLEAN ValidDevicePath(VOID *path, UINTN size) {
    UINTN offset = 0;
    if (path == NULL || size < 4) return FALSE;
    while (offset + 4 <= size) {
        EFI_DEVICE_PATH_PROTOCOL *node = (EFI_DEVICE_PATH_PROTOCOL *)((UINT8 *)path + offset);
        UINTN length = (UINTN)node->Length[0] | ((UINTN)node->Length[1] << 8);
        if (length < 4 || length > size - offset) return FALSE;
        if (node->Type == END_TYPE && node->SubType == END_ENTIRE)
            return length == 4 && offset + length == size;
        offset += length;
    }
    return FALSE;
}

static VOID CopyTitle(CHAR16 *dst, UINTN capacity, CHAR16 *src) {
    UINTN i = 0;
    if (capacity == 0) return;
    while (i + 1 < capacity && src[i] != L'\0') {
        dst[i] = src[i];
        i++;
    }
    dst[i] = L'\0';
}


static VOID AppendText(CHAR16 *dst, UINTN capacity, CHAR16 *src) {
    UINTN used = 0;
    UINTN i = 0;
    if (capacity == 0) return;
    while (used + 1 < capacity && dst[used] != L'\0') used++;
    while (used + 1 < capacity && src[i] != L'\0') dst[used++] = src[i++];
    dst[used] = L'\0';
}

static BOOLEAN IsEfiFileName(CHAR16 *name, UINTN capacity) {
    UINTN length = 0;
    CHAR16 a, b, c, d;
    while (length < capacity && name[length] != L'\0') length++;
    if (length == capacity || length < 4) return FALSE;
    a = name[length - 4];
    b = name[length - 3];
    c = name[length - 2];
    d = name[length - 1];
    if (a != L'.') return FALSE;
    if (b >= L'A' && b <= L'Z') b = (CHAR16)(b + 32);
    if (c >= L'A' && c <= L'Z') c = (CHAR16)(c + 32);
    if (d >= L'A' && d <= L'Z') d = (CHAR16)(d + 32);
    return b == L'e' && c == L'f' && d == L'i';
}

static VOID AddFileOption(EFI_FILE_HANDLE root, EFI_HANDLE volume,
                          CHAR16 *path, CHAR16 *title,
                          EFI_FILE_OPTION *options, UINTN *count) {
    EFI_FILE_HANDLE file = NULL;
    VOID *info_buffer = NULL;
    UINTN info_size = 0;
    EFI_FILE_INFO *info;
    EFI_STATUS status;
    if (*count >= MAX_FILE_OPTIONS) return;
    status = uefi_call_wrapper(root->Open, 5, root, &file, path, EFI_FILE_MODE_READ, 0);
    if (EFI_ERROR(status) || file == NULL) return;
    status = uefi_call_wrapper(file->GetInfo, 4, file, &FileInfoGuid, &info_size, NULL);
    if (status != EFI_BUFFER_TOO_SMALL || info_size < SIZE_OF_EFI_FILE_INFO ||
        info_size > MAX_FILE_INFO_BYTES) {
        uefi_call_wrapper(file->Close, 1, file);
        return;
    }
    status = uefi_call_wrapper(gBS->AllocatePool, 3, EfiLoaderData, info_size, &info_buffer);
    if (EFI_ERROR(status) || info_buffer == NULL) {
        uefi_call_wrapper(file->Close, 1, file);
        return;
    }
    status = uefi_call_wrapper(file->GetInfo, 4, file, &FileInfoGuid, &info_size, info_buffer);
    info = (EFI_FILE_INFO *)info_buffer;
    if (EFI_ERROR(status) || info->Size < SIZE_OF_EFI_FILE_INFO + sizeof(CHAR16) ||
        info->Size > info_size || (info->Attribute & EFI_FILE_DIRECTORY) != 0) {
        uefi_call_wrapper(gBS->FreePool, 1, info_buffer);
        uefi_call_wrapper(file->Close, 1, file);
        return;
    }
    uefi_call_wrapper(gBS->FreePool, 1, info_buffer);
    uefi_call_wrapper(file->Close, 1, file);
    options[*count].volume = volume;
    CopyTitle(options[*count].path, MAX_FILE_PATH_CHARS, path);
    CopyTitle(options[*count].title, MAX_TITLE_CHARS, title);
    (*count)++;
}

static VOID ScanLinuxUkiDirectory(EFI_FILE_HANDLE root, EFI_HANDLE volume,
                                  EFI_FILE_OPTION *options, UINTN *count) {
    EFI_FILE_HANDLE directory = NULL;
    VOID *buffer = NULL;
    EFI_STATUS status;
    CHAR16 directory_path[] = L"\\EFI\\Linux";
    status = uefi_call_wrapper(root->Open, 5, root, &directory,
                               directory_path, EFI_FILE_MODE_READ, 0);
    if (EFI_ERROR(status) || directory == NULL) return;
    status = uefi_call_wrapper(gBS->AllocatePool, 3, EfiLoaderData,
                               MAX_FILE_INFO_BYTES, &buffer);
    if (EFI_ERROR(status) || buffer == NULL) {
        uefi_call_wrapper(directory->Close, 1, directory);
        return;
    }

    while (*count < MAX_FILE_OPTIONS) {
        UINTN bytes = MAX_FILE_INFO_BYTES;
        EFI_FILE_INFO *info;
        CHAR16 path[MAX_FILE_PATH_CHARS];
        CHAR16 title[MAX_TITLE_CHARS];
        status = uefi_call_wrapper(directory->Read, 3, directory, &bytes, buffer);
        if (EFI_ERROR(status) || bytes == 0) break;
        if (bytes < SIZE_OF_EFI_FILE_INFO + sizeof(CHAR16)) break;
        info = (EFI_FILE_INFO *)buffer;
        if (info->Size < SIZE_OF_EFI_FILE_INFO + sizeof(CHAR16) ||
            info->Size > bytes ||
            ((info->Size - SIZE_OF_EFI_FILE_INFO) % sizeof(CHAR16)) != 0 ||
            (info->Attribute & EFI_FILE_DIRECTORY) != 0 ||
            !IsEfiFileName(info->FileName,
                (UINTN)((info->Size - SIZE_OF_EFI_FILE_INFO) / sizeof(CHAR16))))
            continue;

        SetMem(path, sizeof(path), 0);
        SetMem(title, sizeof(title), 0);
        CopyTitle(path, MAX_FILE_PATH_CHARS, L"\\EFI\\Linux\\");
        AppendText(path, MAX_FILE_PATH_CHARS, info->FileName);
        CopyTitle(title, MAX_TITLE_CHARS, L"UKI candidate: ");
        AppendText(title, MAX_TITLE_CHARS, info->FileName);
        AddFileOption(root, volume, path, title, options, count);
    }

    uefi_call_wrapper(gBS->FreePool, 1, buffer);
    uefi_call_wrapper(directory->Close, 1, directory);
}

static VOID ReadFileOptions(EFI_FILE_OPTION *options, UINTN *count) {
    EFI_HANDLE *handles = NULL;
    UINTN handle_count = 0;
    UINTN i;
    EFI_STATUS status;
    EFI_LOADED_IMAGE *self = NULL;
    *count = 0;

    uefi_call_wrapper(gBS->HandleProtocol, 3, gImage,
                      &LoadedImageProtocolGuid, (VOID **)&self);
    status = uefi_call_wrapper(gBS->LocateHandleBuffer, 5, ByProtocol,
                               &SimpleFileSystemProtocolGuid, NULL,
                               &handle_count, &handles);
    if (EFI_ERROR(status) || handles == NULL) return;

    for (i = 0; i < handle_count && *count < MAX_FILE_OPTIONS; i++) {
        EFI_SIMPLE_FILE_SYSTEM_PROTOCOL *file_system = NULL;
        EFI_FILE_HANDLE root = NULL;
        CHAR16 title[MAX_TITLE_CHARS];

        status = uefi_call_wrapper(gBS->HandleProtocol, 3, handles[i],
                                   &SimpleFileSystemProtocolGuid,
                                   (VOID **)&file_system);
        if (EFI_ERROR(status) || file_system == NULL) continue;
        status = uefi_call_wrapper(file_system->OpenVolume, 2, file_system, &root);
        if (EFI_ERROR(status) || root == NULL) continue;

        CopyTitle(title, MAX_TITLE_CHARS, L"Windows Boot Manager");
        AddFileOption(root, handles[i], L"\\EFI\\Microsoft\\Boot\\bootmgfw.efi",
                      title, options, count);
        CopyTitle(title, MAX_TITLE_CHARS, L"systemd-boot");
        AddFileOption(root, handles[i], L"\\EFI\\systemd\\systemd-bootx64.efi",
                      title, options, count);
        CopyTitle(title, MAX_TITLE_CHARS, L"rEFInd");
        AddFileOption(root, handles[i], L"\\EFI\\refind\\refind_x64.efi",
                      title, options, count);

        /* Only offer a fallback image when the current volume is known and differs. */
        if (self != NULL && self->DeviceHandle != NULL && handles[i] != self->DeviceHandle) {
            CopyTitle(title, MAX_TITLE_CHARS, L"EFI fallback application");
            AddFileOption(root, handles[i], L"\\EFI\\BOOT\\BOOTX64.EFI",
                          title, options, count);
        }

        ScanLinuxUkiDirectory(root, handles[i], options, count);
        uefi_call_wrapper(root->Close, 1, root);
    }

    uefi_call_wrapper(gBS->FreePool, 1, handles);
}

static EFI_STATUS ReadBootOption(UINT16 id, BOOT_OPTION *option) {
    CHAR16 name[] = L"Boot0000";
    CHAR16 hex[] = L"0123456789ABCDEF";
    VOID *raw = NULL;
    UINTN size = 0;
    UINTN desc_offset = sizeof(UINT32) + sizeof(UINT16);
    UINTN desc_bytes = 0;
    UINTN path_offset;
    UINT32 attributes = 0;
    UINT16 path_length = 0;
    EFI_STATUS status;

    name[4] = hex[(id >> 12) & 0xf];
    name[5] = hex[(id >> 8) & 0xf];
    name[6] = hex[(id >> 4) & 0xf];
    name[7] = hex[id & 0xf];
    status = ReadVariable(name, &raw, &size);
    if (EFI_ERROR(status)) return status;
    if (size < desc_offset + sizeof(CHAR16)) {
        uefi_call_wrapper(gBS->FreePool, 1, raw);
        return EFI_COMPROMISED_DATA;
    }

    CopyMem(&attributes, raw, sizeof(attributes));
    CopyMem(&path_length, (UINT8 *)raw + sizeof(UINT32), sizeof(path_length));
    while (desc_offset + desc_bytes + sizeof(CHAR16) <= size) {
        CHAR16 current;
        CopyMem(&current, (UINT8 *)raw + desc_offset + desc_bytes, sizeof(CHAR16));
        if (current == L'\0') break;
        desc_bytes += sizeof(CHAR16);
    }
    if (desc_offset + desc_bytes + sizeof(CHAR16) > size) {
        uefi_call_wrapper(gBS->FreePool, 1, raw);
        return EFI_COMPROMISED_DATA;
    }

    path_offset = desc_offset + desc_bytes + sizeof(CHAR16);
    if (path_length == 0 || path_length > size - path_offset ||
        !ValidDevicePath((UINT8 *)raw + path_offset, path_length)) {
        uefi_call_wrapper(gBS->FreePool, 1, raw);
        return EFI_COMPROMISED_DATA;
    }

    option->id = id;
    option->raw = raw;
    option->device_path = (EFI_DEVICE_PATH_PROTOCOL *)((UINT8 *)raw + path_offset);
    option->device_path_size = path_length;
    option->optional_data = (UINT8 *)raw + path_offset + path_length;
    option->optional_data_size = size - path_offset - path_length;
    option->active = (attributes & LOAD_OPTION_ACTIVE) != 0;
    CopyTitle(option->title, MAX_TITLE_CHARS, (CHAR16 *)((UINT8 *)raw + desc_offset));
    return EFI_SUCCESS;
}

static VOID FreeOptions(BOOT_OPTION *options, UINTN count) {
    UINTN i;
    for (i = 0; i < count; i++) {
        if (options[i].raw != NULL) {
            uefi_call_wrapper(gBS->FreePool, 1, options[i].raw);
            options[i].raw = NULL;
        }
    }
}

static BOOLEAN AlreadyLoaded(BOOT_OPTION *options, UINTN count, UINT16 id) {
    UINTN i;
    for (i = 0; i < count; i++) if (options[i].id == id) return TRUE;
    return FALSE;
}

static EFI_STATUS ReadBootOptions(BOOT_OPTION *options, UINTN *count,
                                  UINT16 *current_id, BOOLEAN *has_current) {
    VOID *order = NULL;
    VOID *current = NULL;
    UINTN order_size = 0;
    UINTN current_size = 0;
    UINTN i;
    EFI_STATUS status;
    *count = 0;
    *has_current = FALSE;

    status = ReadVariable(L"BootCurrent", &current, &current_size);
    if (!EFI_ERROR(status) && current_size == sizeof(UINT16)) {
        CopyMem(current_id, current, sizeof(UINT16));
        *has_current = TRUE;
    }
    if (current != NULL) uefi_call_wrapper(gBS->FreePool, 1, current);

    status = ReadVariable(L"BootOrder", &order, &order_size);
    if (EFI_ERROR(status)) return status;
    if (order_size < sizeof(UINT16) || order_size % sizeof(UINT16) != 0) {
        uefi_call_wrapper(gBS->FreePool, 1, order);
        return EFI_COMPROMISED_DATA;
    }

    for (i = 0; i < order_size / sizeof(UINT16) && *count < MAX_OPTIONS; i++) {
        UINT16 id;
        BOOT_OPTION candidate;
        CopyMem(&id, (UINT8 *)order + i * sizeof(UINT16), sizeof(UINT16));
        if (AlreadyLoaded(options, *count, id)) continue;
        SetMem(&candidate, sizeof(candidate), 0);
        status = ReadBootOption(id, &candidate);
        if (!EFI_ERROR(status)) {
            CopyMem(&options[*count], &candidate, sizeof(candidate));
            (*count)++;
        }
    }
    uefi_call_wrapper(gBS->FreePool, 1, order);
    return EFI_SUCCESS;
}

static VOID ShowSecureBoot(VOID) {
    VOID *value = NULL;
    UINTN size = 0;
    EFI_STATUS status = ReadVariable(L"SecureBoot", &value, &size);
    if (!EFI_ERROR(status) && size >= 1) {
        UINT8 enabled = *((UINT8 *)value);
        Print(L"Secure Boot: %s\r\n", enabled == 1 ? L"ativado" :
              enabled == 0 ? L"desativado" : L"desconhecido");
    } else {
        Print(L"Secure Boot: nao foi possivel consultar\r\n");
    }
    if (value != NULL) uefi_call_wrapper(gBS->FreePool, 1, value);
}


static EFI_STATUS StartFileOption(EFI_FILE_OPTION *option) {
    EFI_STATUS status;
    EFI_HANDLE child = NULL;
    EFI_DEVICE_PATH_PROTOCOL *device_path;
    UINTN exit_size = 0;
    CHAR16 *exit_data = NULL;

    Print(L"\r\nIniciando %s...\r\n", option->title);
    device_path = FileDevicePath(option->volume, option->path);
    if (device_path == NULL) {
        Print(L"Nao foi possivel criar o caminho UEFI para este arquivo.\r\n");
        return EFI_OUT_OF_RESOURCES;
    }

    status = uefi_call_wrapper(gBS->LoadImage, 6, TRUE, gImage,
                               device_path, NULL, 0, &child);
    uefi_call_wrapper(gBS->FreePool, 1, device_path);
    if (EFI_ERROR(status)) {
        Print(L"Nao foi possivel carregar esta aplicacao EFI: %r\r\n", status);
        return status;
    }

    status = uefi_call_wrapper(gBS->StartImage, 3, child, &exit_size, &exit_data);
    if (exit_data != NULL) {
        Print(L"\r\nRetorno: %s\r\n", exit_data);
        uefi_call_wrapper(gBS->FreePool, 1, exit_data);
    }
    uefi_call_wrapper(gBS->UnloadImage, 1, child);
    if (EFI_ERROR(status)) Print(L"\r\nA aplicacao retornou com status: %r\r\n", status);
    else Print(L"\r\nA aplicacao retornou ao Guardian EXP.\r\n");
    return status;
}

static EFI_STATUS StartOption(BOOT_OPTION *option) {
    EFI_STATUS status;
    EFI_HANDLE child = NULL;
    EFI_LOADED_IMAGE *loaded = NULL;
    VOID *option_copy = NULL;
    UINTN exit_size = 0;
    CHAR16 *exit_data = NULL;

    if (!option->active) {
        Print(L"\r\nEsta entrada esta desativada no firmware.\r\n");
        return EFI_ACCESS_DENIED;
    }

    Print(L"\r\nIniciando %s (Boot%04x)...\r\n", option->title, option->id);
    status = uefi_call_wrapper(gBS->LoadImage, 6, TRUE, gImage,
                               option->device_path, NULL, 0, &child);
    if (EFI_ERROR(status)) {
        Print(L"Nao foi possivel carregar esta entrada: %r\r\n", status);
        return status;
    }

    if (option->optional_data_size > 0 && option->optional_data_size <= 4096 &&
        !EFI_ERROR(uefi_call_wrapper(gBS->HandleProtocol, 3, child,
                                    &LoadedImageProtocolGuid, (VOID **)&loaded))) {
        status = uefi_call_wrapper(gBS->AllocatePool, 3, EfiLoaderData,
                                   option->optional_data_size, &option_copy);
        if (!EFI_ERROR(status)) {
            CopyMem(option_copy, option->optional_data, option->optional_data_size);
            loaded->LoadOptions = option_copy;
            loaded->LoadOptionsSize = (UINT32)option->optional_data_size;
        }
    }

    status = uefi_call_wrapper(gBS->StartImage, 3, child, &exit_size, &exit_data);
    if (exit_data != NULL) {
        Print(L"\r\nRetorno: %s\r\n", exit_data);
        uefi_call_wrapper(gBS->FreePool, 1, exit_data);
    }
    if (option_copy != NULL) uefi_call_wrapper(gBS->FreePool, 1, option_copy);
    uefi_call_wrapper(gBS->UnloadImage, 1, child);
    if (EFI_ERROR(status)) Print(L"\r\nA entrada retornou com status: %r\r\n", status);
    else Print(L"\r\nA entrada retornou ao Boot Guardian.\r\n");
    return status;
}

static EFI_STATUS RunMenu(VOID) {
    BOOT_OPTION boot_options[MAX_OPTIONS];
    EFI_FILE_OPTION file_options[MAX_FILE_OPTIONS];
    UINTN boot_count = 0;
    UINTN file_count = 0;
    UINTN total_count;
    UINTN selected = 0;
    UINTN first_visible = 0;
    UINTN event_index = 0;
    UINT16 current_id = 0;
    BOOLEAN has_current = FALSE;
    EFI_STATUS status;
    EFI_INPUT_KEY key;

    SetMem(boot_options, sizeof(boot_options), 0);
    SetMem(file_options, sizeof(file_options), 0);
    status = ReadBootOptions(boot_options, &boot_count, &current_id, &has_current);
    if (EFI_ERROR(status)) boot_count = 0;
    ReadFileOptions(file_options, &file_count);
    total_count = boot_count + file_count;

    if (has_current) {
        UINTN i;
        for (i = 0; i < boot_count; i++) {
            if (boot_options[i].id == current_id) { selected = i; break; }
        }
    }
    if (selected >= MENU_VISIBLE_ITEMS) first_visible = selected - MENU_VISIBLE_ITEMS + 1;

    while (1) {
        UINTN i;
        UINTN visible_end;
        uefi_call_wrapper(gST->ConOut->ClearScreen, 1, gST->ConOut);
        Print(L"============================================================\r\n");
        Print(L"                       GUARDIAN EXP\r\n");
        Print(L"============================================================\r\n");
        Print(L"Gerenciador UEFI nativo\r\n");
        ShowSecureBoot();

        if (total_count == 0) {
            Print(L"\r\nNenhuma entrada ou aplicacao EFI compativel foi encontrada.\r\n");
        } else {
            visible_end = first_visible + MENU_VISIBLE_ITEMS;
            if (visible_end > total_count) visible_end = total_count;
            Print(L"\r\nEntradas encontradas: %u\r\n", (UINT32)total_count);
            if (first_visible > 0) Print(L"... mais entradas acima ...\r\n");

            for (i = first_visible; i < visible_end; i++) {
                Print(i == selected ? L"  > " : L"    ");
                if (i < boot_count) {
                    Print(L"Boot%04x  %s", boot_options[i].id, boot_options[i].title);
                    if (!boot_options[i].active) Print(L"  [desativada]");
                    if (has_current && boot_options[i].id == current_id) Print(L"  [atual]");
                } else {
                    Print(L"EFI  %s", file_options[i - boot_count].title);
                }
                Print(L"\r\n");
            }
            if (visible_end < total_count) Print(L"... mais entradas abaixo ...\r\n");
            Print(L"Exibindo %u-%u de %u\r\n",
                  (UINT32)(first_visible + 1), (UINT32)visible_end, (UINT32)total_count);
        }

        Print(L"\r\nSetas: navegar   ENTER: iniciar   R: atualizar   ESC: sair\r\n");
        Print(L"Somente leitura: nenhuma variavel NVRAM ou particao sera alterada.\r\n");

        uefi_call_wrapper(gBS->WaitForEvent, 3, 1, &gST->ConIn->WaitForKey, &event_index);
        status = uefi_call_wrapper(gST->ConIn->ReadKeyStroke, 2, gST->ConIn, &key);
        if (EFI_ERROR(status)) continue;
        if (key.ScanCode == SCAN_ESC) {
            FreeOptions(boot_options, boot_count);
            return EFI_SUCCESS;
        }
        if (total_count == 0) {
            if (key.UnicodeChar == L'r' || key.UnicodeChar == L'R') {
                FreeOptions(boot_options, boot_count);
                return EFI_NOT_READY;
            }
            continue;
        }
        if (key.ScanCode == SCAN_UP) selected = selected == 0 ? total_count - 1 : selected - 1;
        else if (key.ScanCode == SCAN_DOWN) selected = (selected + 1) % total_count;
        else if (key.UnicodeChar == L'r' || key.UnicodeChar == L'R') {
            FreeOptions(boot_options, boot_count);
            return EFI_NOT_READY;
        } else if (key.UnicodeChar == CHAR_CARRIAGE_RETURN) {
            if (selected < boot_count) StartOption(&boot_options[selected]);
            else StartFileOption(&file_options[selected - boot_count]);
        }

        if (selected < first_visible) first_visible = selected;
        else if (selected >= first_visible + MENU_VISIBLE_ITEMS)
            first_visible = selected - MENU_VISIBLE_ITEMS + 1;
    }
}

EFI_STATUS EFIAPI efi_main(EFI_HANDLE image_handle, EFI_SYSTEM_TABLE *system_table) {
    EFI_STATUS status;
    InitializeLib(image_handle, system_table);
    gImage = image_handle;
    do { status = RunMenu(); } while (status == EFI_NOT_READY);
    return status;
}

[executed on device: LinuxMint (07d26072-608d-4638-ab1d-0e014f155998)]