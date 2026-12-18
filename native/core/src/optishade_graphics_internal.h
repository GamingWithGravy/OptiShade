#ifndef OPTISHADE_GRAPHICS_INTERNAL_H
#define OPTISHADE_GRAPHICS_INTERNAL_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

int OptiShadeCoreGraphics_Create(
    char *adapter_name, size_t adapter_name_capacity,
    char *error_message, size_t error_message_capacity);
int OptiShadeCoreGraphics_ProcessRgba8(
    uint32_t width, uint32_t height,
    const uint8_t *input_rgba, size_t input_size,
    uint8_t *output_rgba, size_t output_size,
    float gain,
    char *error_message, size_t error_message_capacity);
void OptiShadeCoreGraphics_Destroy(void);

#ifdef __cplusplus
}
#endif

#endif
