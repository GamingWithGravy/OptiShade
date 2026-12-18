#include "optishade_core.h"
#include "optishade_graphics_internal.h"

#include <windows.h>
#include <limits.h>
#include <string.h>

static volatile LONG g_initialized = 0;

static void copy_text(char *destination, size_t capacity, const char *source) {
  size_t index = 0;
  if (destination == NULL || capacity == 0 || source == NULL) return;
  while (index + 1 < capacity && source[index] != '\0') {
    destination[index] = source[index];
    index += 1;
  }
  destination[index] = '\0';
}

static int has_terminator(const char *value, size_t capacity) {
  size_t index;
  if (value == NULL) return 0;
  for (index = 0; index < capacity; index += 1) {
    if (value[index] == '\0') return 1;
  }
  return 0;
}

static void set_diagnostic(
    OptiShadeCoreDiagnostic *diagnostic,
    uint32_t diagnostic_size,
    OptiShadeCoreStatus status,
    const char *code,
    const char *message) {
  if (diagnostic == NULL || diagnostic_size < sizeof(*diagnostic)) return;
  memset(diagnostic, 0, sizeof(*diagnostic));
  diagnostic->struct_size = (uint32_t)sizeof(*diagnostic);
  diagnostic->status_code = (uint32_t)status;
  copy_text(diagnostic->code, sizeof(diagnostic->code), code);
  copy_text(diagnostic->message, sizeof(diagnostic->message), message);
}

static OptiShadeCoreStatus validate_diagnostic(
    OptiShadeCoreDiagnostic *diagnostic,
    uint32_t diagnostic_size) {
  if (diagnostic == NULL && diagnostic_size == 0) return OPTISHADE_CORE_STATUS_OK;
  if (diagnostic == NULL || diagnostic_size < sizeof(*diagnostic)) {
    return OPTISHADE_CORE_STATUS_INVALID_ARGUMENT;
  }
  return OPTISHADE_CORE_STATUS_OK;
}

uint32_t OptiShadeCore_GetAbiVersion(void) {
  return OPTISHADE_CORE_ABI_VERSION;
}

OptiShadeCoreStatus OptiShadeCore_GetIdentity(
    OptiShadeCoreIdentity *identity,
    uint32_t identity_size) {
  if (identity == NULL || identity_size < sizeof(*identity)) {
    return OPTISHADE_CORE_STATUS_INVALID_ARGUMENT;
  }
  memset(identity, 0, sizeof(*identity));
  identity->struct_size = (uint32_t)sizeof(*identity);
  identity->abi_version = OPTISHADE_CORE_ABI_VERSION;
  copy_text(identity->component_id, sizeof(identity->component_id), "core");
  copy_text(identity->version, sizeof(identity->version), OPTISHADE_CORE_VERSION);
  copy_text(identity->build_id, sizeof(identity->build_id), "local-native-v1-gpu");
  return OPTISHADE_CORE_STATUS_OK;
}

OptiShadeCoreStatus OptiShadeCore_QueryCapabilities(
    OptiShadeCoreCapabilities *capabilities,
    uint32_t capabilities_size) {
  if (capabilities == NULL || capabilities_size < sizeof(*capabilities)) {
    return OPTISHADE_CORE_STATUS_INVALID_ARGUMENT;
  }
  memset(capabilities, 0, sizeof(*capabilities));
  capabilities->struct_size = (uint32_t)sizeof(*capabilities);
  capabilities->abi_version = OPTISHADE_CORE_ABI_VERSION;
  capabilities->capability_flags =
      (uint64_t)OPTISHADE_CORE_CAPABILITY_SELF_TEST |
      (uint64_t)OPTISHADE_CORE_CAPABILITY_STRUCTURED_DIAGNOSTICS |
      (uint64_t)OPTISHADE_CORE_CAPABILITY_GPU_RGBA8_IMAGE_PASS;
  capabilities->graphics_route_status =
      OPTISHADE_CORE_GRAPHICS_ROUTE_STANDALONE_GPU_ONLY;
  return OPTISHADE_CORE_STATUS_OK;
}

OptiShadeCoreStatus OptiShadeCore_Initialize(
    const OptiShadeCoreHost *host,
    uint32_t host_size,
    OptiShadeCoreDiagnostic *diagnostic,
    uint32_t diagnostic_size) {
  OptiShadeCoreStatus diagnostic_status =
      validate_diagnostic(diagnostic, diagnostic_size);
  LONG previous;
  if (diagnostic_status != OPTISHADE_CORE_STATUS_OK) return diagnostic_status;
  if (host == NULL || host_size < sizeof(*host) || host->struct_size < sizeof(*host) ||
      !has_terminator(host->host_id, sizeof(host->host_id)) || host->host_id[0] == '\0') {
    set_diagnostic(diagnostic, diagnostic_size, OPTISHADE_CORE_STATUS_INVALID_ARGUMENT,
                   "HOST_INVALID", "A versioned host identity is required.");
    return OPTISHADE_CORE_STATUS_INVALID_ARGUMENT;
  }
  if (host->abi_version != OPTISHADE_CORE_ABI_VERSION) {
    set_diagnostic(diagnostic, diagnostic_size, OPTISHADE_CORE_STATUS_ABI_MISMATCH,
                   "ABI_MISMATCH", "The host and Core ABI versions do not match.");
    return OPTISHADE_CORE_STATUS_ABI_MISMATCH;
  }
  previous = InterlockedCompareExchange(&g_initialized, 1, 0);
  if (previous != 0) {
    set_diagnostic(diagnostic, diagnostic_size, OPTISHADE_CORE_STATUS_INVALID_STATE,
                   "ALREADY_INITIALIZED", "Core is already initialized in this process.");
    return OPTISHADE_CORE_STATUS_INVALID_STATE;
  }
  set_diagnostic(diagnostic, diagnostic_size, OPTISHADE_CORE_STATUS_OK,
                 "CORE_INITIALIZED", "Core initialized with local diagnostics only.");
  return OPTISHADE_CORE_STATUS_OK;
}

OptiShadeCoreStatus OptiShadeCore_Shutdown(
    OptiShadeCoreDiagnostic *diagnostic,
    uint32_t diagnostic_size) {
  OptiShadeCoreStatus diagnostic_status =
      validate_diagnostic(diagnostic, diagnostic_size);
  if (diagnostic_status != OPTISHADE_CORE_STATUS_OK) return diagnostic_status;
  OptiShadeCoreGraphics_Destroy();
  InterlockedExchange(&g_initialized, 0);
  set_diagnostic(diagnostic, diagnostic_size, OPTISHADE_CORE_STATUS_OK,
                 "CORE_STOPPED", "Core stopped; no persistent work remains.");
  return OPTISHADE_CORE_STATUS_OK;
}

OptiShadeCoreStatus OptiShadeCore_RunSelfTest(
    OptiShadeCoreDiagnostic *diagnostic,
    uint32_t diagnostic_size) {
  OptiShadeCoreStatus diagnostic_status =
      validate_diagnostic(diagnostic, diagnostic_size);
  OptiShadeCoreIdentity identity;
  OptiShadeCoreCapabilities capabilities;
  uint32_t abi_version;
  if (diagnostic_status != OPTISHADE_CORE_STATUS_OK) return diagnostic_status;
  memset(&identity, 0, sizeof(identity));
  memset(&capabilities, 0, sizeof(capabilities));
  abi_version = OptiShadeCore_GetAbiVersion();
  if (abi_version == 0 ||
      OptiShadeCore_GetIdentity(&identity, (uint32_t)sizeof(identity)) != OPTISHADE_CORE_STATUS_OK ||
      OptiShadeCore_QueryCapabilities(&capabilities, (uint32_t)sizeof(capabilities)) != OPTISHADE_CORE_STATUS_OK ||
      identity.abi_version != abi_version || capabilities.abi_version != abi_version ||
      capabilities.graphics_route_status != OPTISHADE_CORE_GRAPHICS_ROUTE_STANDALONE_GPU_ONLY ||
      (capabilities.capability_flags & OPTISHADE_CORE_CAPABILITY_GPU_RGBA8_IMAGE_PASS) == 0) {
    set_diagnostic(diagnostic, diagnostic_size, OPTISHADE_CORE_STATUS_INVALID_STATE,
                   "SELF_TEST_FAILED", "The Core ABI self-test failed.");
    return OPTISHADE_CORE_STATUS_INVALID_STATE;
  }
  set_diagnostic(diagnostic, diagnostic_size, OPTISHADE_CORE_STATUS_OK,
                 "SELF_TEST_PASSED", "Core ABI and diagnostics self-test passed.");
  return OPTISHADE_CORE_STATUS_OK;
}

OptiShadeCoreStatus OptiShadeCore_CreateGraphicsSession(
    char *adapter_name,
    uint32_t adapter_name_capacity,
    OptiShadeCoreDiagnostic *diagnostic,
    uint32_t diagnostic_size) {
  OptiShadeCoreStatus diagnostic_status =
      validate_diagnostic(diagnostic, diagnostic_size);
  char error_message[160] = {0};
  if (diagnostic_status != OPTISHADE_CORE_STATUS_OK) return diagnostic_status;
  if (InterlockedCompareExchange(&g_initialized, 0, 0) == 0) {
    set_diagnostic(diagnostic, diagnostic_size, OPTISHADE_CORE_STATUS_INVALID_STATE,
                   "CORE_NOT_INITIALIZED", "Initialize Core before creating a GPU session.");
    return OPTISHADE_CORE_STATUS_INVALID_STATE;
  }
  if (adapter_name == NULL || adapter_name_capacity < 2 ||
      adapter_name_capacity > (uint32_t)INT_MAX) {
    set_diagnostic(diagnostic, diagnostic_size, OPTISHADE_CORE_STATUS_INVALID_ARGUMENT,
                   "ADAPTER_BUFFER_INVALID", "A bounded GPU adapter-name buffer is required.");
    return OPTISHADE_CORE_STATUS_INVALID_ARGUMENT;
  }
  adapter_name[0] = '\0';
  if (!OptiShadeCoreGraphics_Create(adapter_name, adapter_name_capacity,
                                    error_message, sizeof(error_message))) {
    set_diagnostic(diagnostic, diagnostic_size, OPTISHADE_CORE_STATUS_INVALID_STATE,
                   "GPU_SESSION_FAILED", error_message);
    return OPTISHADE_CORE_STATUS_INVALID_STATE;
  }
  set_diagnostic(diagnostic, diagnostic_size, OPTISHADE_CORE_STATUS_OK,
                 "GPU_SESSION_READY", adapter_name);
  return OPTISHADE_CORE_STATUS_OK;
}

OptiShadeCoreStatus OptiShadeCore_ProcessRgba8Frame(
    uint32_t width,
    uint32_t height,
    const uint8_t *input_rgba,
    size_t input_size,
    uint8_t *output_rgba,
    size_t output_size,
    float gain,
    OptiShadeCoreDiagnostic *diagnostic,
    uint32_t diagnostic_size) {
  OptiShadeCoreStatus diagnostic_status =
      validate_diagnostic(diagnostic, diagnostic_size);
  char error_message[160] = {0};
  if (diagnostic_status != OPTISHADE_CORE_STATUS_OK) return diagnostic_status;
  if (InterlockedCompareExchange(&g_initialized, 0, 0) == 0) {
    set_diagnostic(diagnostic, diagnostic_size, OPTISHADE_CORE_STATUS_INVALID_STATE,
                   "CORE_NOT_INITIALIZED", "Initialize Core before processing a frame.");
    return OPTISHADE_CORE_STATUS_INVALID_STATE;
  }
  if (!OptiShadeCoreGraphics_ProcessRgba8(width, height, input_rgba, input_size,
                                          output_rgba, output_size, gain,
                                          error_message, sizeof(error_message))) {
    const uint64_t pixel_count = (uint64_t)width * (uint64_t)height;
    const int frame_size_overflow = pixel_count > ((uint64_t)SIZE_MAX / UINT64_C(4));
    const uint64_t expected_size = frame_size_overflow ? 0 : pixel_count * UINT64_C(4);
    const OptiShadeCoreStatus failure_status =
        input_rgba == NULL || output_rgba == NULL || width == 0 || height == 0 ||
                frame_size_overflow || pixel_count > UINT64_C(64) * UINT64_C(1024) * UINT64_C(1024) ||
                input_size != (size_t)expected_size || output_size < (size_t)expected_size ||
                !(gain >= 0.0f && gain <= 4.0f)
            ? OPTISHADE_CORE_STATUS_INVALID_ARGUMENT
            : OPTISHADE_CORE_STATUS_INVALID_STATE;
    set_diagnostic(diagnostic, diagnostic_size, failure_status,
                   failure_status == OPTISHADE_CORE_STATUS_INVALID_ARGUMENT
                       ? "FRAME_ARGUMENT_INVALID" : "GPU_PASS_FAILED",
                   error_message);
    return failure_status;
  }
  set_diagnostic(diagnostic, diagnostic_size, OPTISHADE_CORE_STATUS_OK,
                 "GPU_PASS_COMPLETE", "The standalone GPU image pass completed.");
  return OPTISHADE_CORE_STATUS_OK;
}

OptiShadeCoreStatus OptiShadeCore_DestroyGraphicsSession(
    OptiShadeCoreDiagnostic *diagnostic,
    uint32_t diagnostic_size) {
  OptiShadeCoreStatus diagnostic_status =
      validate_diagnostic(diagnostic, diagnostic_size);
  if (diagnostic_status != OPTISHADE_CORE_STATUS_OK) return diagnostic_status;
  OptiShadeCoreGraphics_Destroy();
  set_diagnostic(diagnostic, diagnostic_size, OPTISHADE_CORE_STATUS_OK,
                 "GPU_SESSION_STOPPED", "GPU resources were released.");
  return OPTISHADE_CORE_STATUS_OK;
}
