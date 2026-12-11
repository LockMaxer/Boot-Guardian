#include <efi.h>
#include <efilib.h>

static EFI_GUID LoadedImageProtocolGuid = {
    0x5B1B31A1, 0x9562, 0x11d2,
    {0x8E, 0x3F, 0x00, 0xA0, 0xC9, 0x69, 0x72, 0x3B}
};
static EFI_GUID SimpleFileSystemProtocolGuid = EFI_SIMPLE_FILE_SYSTEM_PROTOCOL_GUID;

EFI_STATUS EFIAPI efi_main(EFI_HANDLE image_handle, EFI_SYSTEM_TABLE *system_table) {
    EFI_LOADED_IMAGE *loaded = NULL;
    EFI_SIMPLE_FILE_SYSTEM_PROTOCOL *file_system = NULL;
    EFI_FILE_HANDLE root = NULL;
    EFI_FILE_HANDLE marker = NULL;
#ifdef CHILD_WINDOWS_TEST
    CHAR16 marker_path[] = L"\\guardian-exp-qemu-windows.ok";
#elif defined(CHILD_SYSTEMD_TEST)
    CHAR16 marker_path[] = L"\\guardian-exp-qemu-systemd.ok";
#else
    CHAR16 marker_path[] = L"\\guardian-exp-qemu-other.ok";
#endif
    CHAR8 payload[] = "GUARDIAN_EXP_CHILD_OK";
    UINTN payload_size = sizeof(payload) - 1;
    EFI_STATUS status;

    InitializeLib(image_handle, system_table);
    status = uefi_call_wrapper(gBS->HandleProtocol, 3, image_handle,
                               &LoadedImageProtocolGuid, (VOID **)&loaded);
    if (EFI_ERROR(status) || loaded == NULL) return EFI_NOT_FOUND;
    status = uefi_call_wrapper(gBS->HandleProtocol, 3, loaded->DeviceHandle,
                               &SimpleFileSystemProtocolGuid, (VOID **)&file_system);
    if (EFI_ERROR(status) || file_system == NULL) return EFI_UNSUPPORTED;
    status = uefi_call_wrapper(file_system->OpenVolume, 2, file_system, &root);
    if (EFI_ERROR(status) || root == NULL) return status;

    status = uefi_call_wrapper(root->Open, 5, root, &marker, marker_path,
                               EFI_FILE_MODE_READ | EFI_FILE_MODE_WRITE | EFI_FILE_MODE_CREATE,
                               EFI_FILE_ARCHIVE);
    if (!EFI_ERROR(status) && marker != NULL) {
        status = uefi_call_wrapper(marker->Write, 3, marker, &payload_size, payload);
        uefi_call_wrapper(marker->Close, 1, marker);
    }
    uefi_call_wrapper(root->Close, 1, root);
    return status;
}
