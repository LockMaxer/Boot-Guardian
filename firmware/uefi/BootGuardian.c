#include <efi.h>
#include <efilib.h>

#define MAX_OPTIONS 48
#define MAX_VARIABLE_BYTES 65536
#define MAX_TITLE_CHARS 96
#define LOAD_OPTION_ACTIVE 1U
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

static EFI_SYSTEM_TABLE *gST;
static EFI_BOOT_SERVICES *gBS;
static EFI_RUNTIME_SERVICES *gRT;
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
        UINTN length = node->Length;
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
    BOOT_OPTION options[MAX_OPTIONS];
    UINTN count = 0;
    UINTN selected = 0;
    UINTN event_index = 0;
    UINT16 current_id = 0;
    BOOLEAN has_current = FALSE;
    EFI_STATUS status;
    EFI_INPUT_KEY key;

    SetMem(options, sizeof(options), 0);
    status = ReadBootOptions(options, &count, &current_id, &has_current);
    uefi_call_wrapper(gST->ConOut->ClearScreen, 1, gST->ConOut);
    Print(L"============================================================\r\n");
    Print(L"                  BOOT GUARDIAN UEFI\r\n");
    Print(L"============================================================\r\n");
    Print(L"Gerenciador nativo, independente do GRUB\r\n");
    ShowSecureBoot();
    Print(L"\r\n");

    if (EFI_ERROR(status) || count == 0) {
        Print(L"Nenhuma entrada valida foi encontrada em BootOrder.\r\n");
        Print(L"Nenhuma variavel do firmware foi alterada.\r\n");
        Print(L"\r\nR: atualizar     ESC: sair\r\n");
        while (1) {
            uefi_call_wrapper(gBS->WaitForEvent, 3, 1, &gST->ConIn->WaitForKey, &event_index);
            uefi_call_wrapper(gST->ConIn->ReadKeyStroke, 2, gST->ConIn, &key);
            if (key.ScanCode == SCAN_ESC) return EFI_SUCCESS;
            if (key.UnicodeChar == L'r' || key.UnicodeChar == L'R') return EFI_NOT_READY;
        }
    }

    if (has_current) {
        UINTN i;
        for (i = 0; i < count; i++) if (options[i].id == current_id) { selected = i; break; }
    }

    while (1) {
        UINTN i;
        uefi_call_wrapper(gST->ConOut->ClearScreen, 1, gST->ConOut);
        Print(L"============================================================\r\n");
        Print(L"                  BOOT GUARDIAN UEFI\r\n");
        Print(L"============================================================\r\n");
        ShowSecureBoot();
        Print(L"Escolha uma entrada existente do firmware:\r\n\r\n");
        for (i = 0; i < count; i++) {
            Print(i == selected ? L"  > " : L"    ");
            Print(L"Boot%04x  %s", options[i].id, options[i].title);
            if (!options[i].active) Print(L"  [desativada]");
            if (has_current && options[i].id == current_id) Print(L"  [atual]");
            Print(L"\r\n");
        }
        Print(L"\r\nSetas: navegar   ENTER: iniciar   R: atualizar   ESC: sair\r\n");
        Print(L"Somente leitura: a ordem do firmware nao sera alterada.\r\n");

        uefi_call_wrapper(gBS->WaitForEvent, 3, 1, &gST->ConIn->WaitForKey, &event_index);
        status = uefi_call_wrapper(gST->ConIn->ReadKeyStroke, 2, gST->ConIn, &key);
        if (EFI_ERROR(status)) continue;
        if (key.ScanCode == SCAN_ESC) {
            FreeOptions(options, count);
            return EFI_SUCCESS;
        }
        if (key.ScanCode == SCAN_UP) selected = selected == 0 ? count - 1 : selected - 1;
        else if (key.ScanCode == SCAN_DOWN) selected = (selected + 1) % count;
        else if (key.UnicodeChar == L'r' || key.UnicodeChar == L'R') {
            FreeOptions(options, count);
            return EFI_NOT_READY;
        } else if (key.UnicodeChar == CHAR_CARRIAGE_RETURN) {
            StartOption(&options[selected]);
        }
    }
}

EFI_STATUS EFIAPI efi_main(EFI_HANDLE image_handle, EFI_SYSTEM_TABLE *system_table) {
    EFI_STATUS status;
    InitializeLib(image_handle, system_table);
    gImage = image_handle;
    gST = system_table;
    gBS = system_table->BootServices;
    gRT = system_table->RuntimeServices;
    do { status = RunMenu(); } while (status == EFI_NOT_READY);
    return status;
}
