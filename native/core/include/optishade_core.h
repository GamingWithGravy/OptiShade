#ifndef OPTISHADE_CORE_H
#define OPTISHADE_CORE_H

#include <stdint.h>
#include <stddef.h>

#if !defined(_WIN32)
#error OptiShade Core currently targets Windows.
#endif

#if defined(OPTISHADE_CORE_EXPORTS)
#define OPTISHADE_CORE_API __declspec(dllexport)
#else
#define OPTISHADE_CORE_API __declspec(dllimport)
#endif

#define OPTISHADE_CORE_ABI_VERSION UINT32_C(0x00010000)
#define OPTISHADE_CORE_VERSION "0.2.0"

typedef enum OptiShadeCoreStatus {
  OPTISHADE_CORE_STATUS_OK = 0,
  OPTISHADE_CORE_STATUS_INVALID_ARGUMENT = 1,
  OPTISHADE_CORE_STATUS_ABI_MISMATCH = 2,
  OPTISHADE_CORE_STATUS_INVALID_STATE = 3
} OptiShadeCoreStatus;

typedef enum OptiShadeCoreCapability {
  OPTISHADE_CORE_CAPABILITY_SELF_TEST = UINT64_C(1) << 0,
  OPTISHADE_CORE_CAPABILITY_STRUCTURED_DIAGNOSTICS = UINT64_C(1) << 1,
  OPTISHADE_CORE_CAPABILITY_GPU_RGBA8_IMAGE_PASS = UINT64_C(1) << 2
} OptiShadeCoreCapability;

typedef enum OptiShadeCoreGraphicsRouteStatus {
  OPTISHADE_CORE_GRAPHICS_ROUTE_NOT_IMPLEMENTED = 0,
  OPTISHADE_CORE_GRAPHICS_ROUTE_STANDALONE_GPU_ONLY = 1
} OptiShadeCoreGraphicsRouteStatus;

typedef struct OptiShadeCoreIdentity {
  uint32_t struct_size;
  uint32_t abi_version;
  char component_id[24];
  char version[16];
  char build_id[32];
} OptiShadeCoreIdentity;

typedef struct OptiShadeCoreHost {
  uint32_t struct_size;
  uint32_t abi_version;
  char host_id[64];
} OptiShadeCoreHost;

typedef struct OptiShadeCoreCapabilities {
  uint32_t struct_size;
  uint32_t abi_version;
  uint64_t capability_flags;
  uint32_t graphics_route_status;
  uint32_t reserved;
} OptiShadeCoreCapabilities;

typedef struct OptiShadeCoreDiagnostic {
  uint32_t struct_size;
  uint32_t status_code;
  char code[32];
  char message[160];
} OptiShadeCoreDiagnostic;

OPTISHADE_CORE_API uint32_t OptiShadeCore_GetAbiVersion(void);
OPTISHADE_CORE_API OptiShadeCoreStatus OptiShadeCore_GetIdentity(
    OptiShadeCoreIdentity *identity, uint32_t identity_size);
OPTISHADE_CORE_API OptiShadeCoreStatus OptiShadeCore_QueryCapabilities(
    OptiShadeCoreCapabilities *capabilities, uint32_t capabilities_size);
OPTISHADE_CORE_API OptiShadeCoreStatus OptiShadeCore_Initialize(
    const OptiShadeCoreHost *host, uint32_t host_size,
    OptiShadeCoreDiagnostic *diagnostic, uint32_t diagnostic_size);
OPTISHADE_CORE_API OptiShadeCoreStatus OptiShadeCore_Shutdown(
    OptiShadeCoreDiagnostic *diagnostic, uint32_t diagnostic_size);
OPTISHADE_CORE_API OptiShadeCoreStatus OptiShadeCore_RunSelfTest(
    OptiShadeCoreDiagnostic *diagnostic, uint32_t diagnostic_size);
OPTISHADE_CORE_API OptiShadeCoreStatus OptiShadeCore_CreateGraphicsSession(
    char *adapter_name, uint32_t adapter_name_capacity,
    OptiShadeCoreDiagnostic *diagnostic, uint32_t diagnostic_size);
OPTISHADE_CORE_API OptiShadeCoreStatus OptiShadeCore_ProcessRgba8Frame(
    uint32_t width, uint32_t height,
    const uint8_t *input_rgba, size_t input_size,
    uint8_t *output_rgba, size_t output_size,
    float gain,
    OptiShadeCoreDiagnostic *diagnostic, uint32_t diagnostic_size);
OPTISHADE_CORE_API OptiShadeCoreStatus OptiShadeCore_DestroyGraphicsSession(
    OptiShadeCoreDiagnostic *diagnostic, uint32_t diagnostic_size);

#endif
