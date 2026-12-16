cmake_minimum_required(VERSION 3.13)

set(PICO_BOARD pico_w)
set(PICO_PLATFORM rp2040)

# Configure pico_fota_bootloader: SHA-256 verification ON, AES encryption OFF (no pycryptodome needed)
set(PFB_WITH_SHA256_HASHING ON CACHE BOOL "" FORCE)
set(PFB_WITH_IMAGE_ENCRYPTION OFF CACHE BOOL "" FORCE)
set(PFB_WITH_BOOTLOADER_LOGS OFF CACHE BOOL "" FORCE)

include($ENV{PICO_SDK_PATH}/external/pico_sdk_import.cmake)

project(whale_cpp C CXX ASM)
set(CMAKE_C_STANDARD 11)
set(CMAKE_CXX_STANDARD 17)

pico_sdk_init()

if(DEFINED ENV{PICO_FOTA_BOOTLOADER_PATH})
    set(PICO_FOTA_BOOTLOADER_PATH $ENV{PICO_FOTA_BOOTLOADER_PATH})
else()
    set(PICO_FOTA_BOOTLOADER_PATH "$ENV{HOME}/.local/pico-tools/pico_fota_bootloader")
endif()
add_subdirectory(${PICO_FOTA_BOOTLOADER_PATH} ${CMAKE_BINARY_DIR}/pico_fota_bootloader)

add_executable(whale
    main.cpp
    whale_engine.cpp
    http_server.cpp
)

pico_generate_pio_header(whale ${CMAKE_CURRENT_LIST_DIR}/ws2812.pio)

target_include_directories(whale PRIVATE ${CMAKE_CURRENT_LIST_DIR})

target_compile_options(whale PRIVATE -O3)
target_compile_definitions(whale PRIVATE PICO_STACK_SIZE=0x1000)

target_link_libraries(whale
    pico_stdlib
    pico_multicore
    pico_flash
    hardware_pio
    hardware_dma
    hardware_adc
    pico_cyw43_arch_lwip_threadsafe_background
    pico_lwip_mdns
    pico_fota_bootloader_lib
)

pico_enable_stdio_usb(whale 1)
pico_enable_stdio_uart(whale 0)

pfb_compile_with_bootloader(whale)
pico_add_extra_outputs(whale)
