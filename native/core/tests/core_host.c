#include "optishade_core.h"

#include <stdio.h>
#include <string.h>

#define CHECK(condition, message) \
  do { \
    if (!(condition)) { \
      fprintf(stderr, "FAIL: %s\n", message); \
      return 1; \
    } \
  } while (0)

static uint8_t gain_channel(uint8_t channel) {
  uint32_t scaled = ((uint32_t)channel * 3U + 1U) / 2U;
  return (uint8_t)(scaled > 255U ? 255U : scaled);
}

static int save_ppm(const char *output_path, const uint8_t *rgba, uint32_t width, uint32_t height) {
  FILE *file = NULL;
  uint32_t y;
  uint32_t x;
  if (fopen_s(&file, output_path, "wb") != 0 || file == NULL) return 0;
  if (fprintf(file, "P6\n%u %u\n255\n", width, height) < 0) {
    fclose(file);
    return 0;
  }
  for (y = 0; y < height; y += 1) {
    for (x = 0; x < width; x += 1) {
      const size_t offset = ((size_t)y * width + x) * 4U;
      const uint8_t rgb[3] = {rgba[offset], rgba[offset + 1U], rgba[offset + 2U]};
      if (fwrite(rgb, sizeof(rgb), 1, file) != 1) {
        fclose(file);
        return 0;
      }
    }
  }
  return fclose(file) == 0;
}

int main(int argc, char **argv) {
  OptiShadeCoreIdentity identity;
  OptiShadeCoreCapabilities capabilities;
  OptiShadeCoreHost host;
  OptiShadeCoreHost bad_host;
  OptiShadeCoreDiagnostic diagnostic;
  char adapter_name[256];
  uint8_t small_input[16] = {
      120, 80, 40, 255,
      200, 160, 120, 128,
      0, 64, 192, 0,
      32, 16, 64, 64,
  };
  uint8_t small_output[sizeof(small_input)] = {0};
  const uint8_t small_expected[sizeof(small_input)] = {
      180, 120, 60, 255,
      255, 240, 180, 128,
      0, 96, 255, 0,
      48, 24, 96, 64,
  };
  enum { WIDE = 37, TALL = 19 };
  uint8_t large_input[WIDE * TALL * 4];
  uint8_t large_output[WIDE * TALL * 4];
  size_t pixel;
  int changed = 0;

  CHECK(argc == 2 && argv[1] != NULL && argv[1][0] != '\0',
        "CTest supplies a bounded output path under the workspace build folder");

  memset(&identity, 0, sizeof(identity));
  memset(&capabilities, 0, sizeof(capabilities));
  memset(&host, 0, sizeof(host));
  memset(&bad_host, 0, sizeof(bad_host));
  memset(&diagnostic, 0, sizeof(diagnostic));
  memset(adapter_name, 0, sizeof(adapter_name));

  CHECK(OptiShadeCore_GetAbiVersion() == OPTISHADE_CORE_ABI_VERSION,
        "exported ABI version matches the header");
  CHECK(OptiShadeCore_GetIdentity(&identity, (uint32_t)sizeof(identity)) ==
            OPTISHADE_CORE_STATUS_OK,
        "identity query succeeds");
  CHECK(strcmp(identity.component_id, "core") == 0,
        "identity reports the Core component id");
  CHECK(strcmp(identity.version, OPTISHADE_CORE_VERSION) == 0,
        "identity reports the compiled version");
  CHECK(OptiShadeCore_QueryCapabilities(&capabilities,
                                        (uint32_t)sizeof(capabilities)) ==
            OPTISHADE_CORE_STATUS_OK,
        "capability query succeeds");
  CHECK(capabilities.graphics_route_status ==
            OPTISHADE_CORE_GRAPHICS_ROUTE_STANDALONE_GPU_ONLY,
        "the build reports only standalone GPU processing, not a game route");
  CHECK((capabilities.capability_flags &
         OPTISHADE_CORE_CAPABILITY_SELF_TEST) != 0,
        "self-test capability is declared");
  CHECK((capabilities.capability_flags &
         OPTISHADE_CORE_CAPABILITY_GPU_RGBA8_IMAGE_PASS) != 0,
        "the standalone RGBA8 GPU pass capability is declared");
  CHECK(OptiShadeCore_GetIdentity(&identity, 1) ==
            OPTISHADE_CORE_STATUS_INVALID_ARGUMENT,
        "undersized ABI structures are rejected");

  host.struct_size = (uint32_t)sizeof(host);
  host.abi_version = OPTISHADE_CORE_ABI_VERSION;
  memcpy(host.host_id, "local-native-test-host", sizeof("local-native-test-host"));
  bad_host = host;
  bad_host.abi_version = OPTISHADE_CORE_ABI_VERSION + 1;
  CHECK(OptiShadeCore_Initialize(&bad_host, (uint32_t)sizeof(bad_host),
                                &diagnostic, (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_ABI_MISMATCH,
        "incompatible host ABI is rejected");
  CHECK(strcmp(diagnostic.code, "ABI_MISMATCH") == 0,
        "ABI mismatch returns a structured diagnostic");
  CHECK(OptiShadeCore_Initialize(&host, (uint32_t)sizeof(host), &diagnostic,
                                (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_OK,
        "compatible host initializes");
  CHECK(OptiShadeCore_Initialize(&host, (uint32_t)sizeof(host), &diagnostic,
                                (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_INVALID_STATE,
        "duplicate initialization is rejected");
  CHECK(OptiShadeCore_Shutdown(&diagnostic, (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_OK,
        "Core shuts down cleanly");
  CHECK(OptiShadeCore_Shutdown(&diagnostic, (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_OK,
        "shutdown is idempotent");
  CHECK(OptiShadeCore_RunSelfTest(&diagnostic,
                                  (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_OK,
        "native self-test succeeds");
  CHECK(strcmp(diagnostic.code, "SELF_TEST_PASSED") == 0,
        "self-test returns a structured result");

  CHECK(OptiShadeCore_CreateGraphicsSession(adapter_name, (uint32_t)sizeof(adapter_name),
                                             &diagnostic, (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_INVALID_STATE,
        "GPU session creation requires an initialized Core");
  CHECK(OptiShadeCore_Initialize(&host, (uint32_t)sizeof(host), &diagnostic,
                                (uint32_t)sizeof(diagnostic)) == OPTISHADE_CORE_STATUS_OK,
        "Core can be initialized for the standalone GPU pass");
  CHECK(OptiShadeCore_CreateGraphicsSession(adapter_name, (uint32_t)sizeof(adapter_name),
                                             &diagnostic, (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_OK,
        "Core creates a hardware GPU session");
  CHECK(adapter_name[0] != '\0', "GPU session reports its hardware adapter");
  CHECK(OptiShadeCore_ProcessRgba8Frame(2, 2, small_input, sizeof(small_input),
                                        small_output, sizeof(small_output), 1.5f,
                                        &diagnostic, (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_OK,
        "GPU pass processes the initial 2x2 RGBA frame");
  CHECK(memcmp(small_output, small_expected, sizeof(small_expected)) == 0,
        "GPU pass changes RGB channels and preserves alpha for known pixels");

  for (pixel = 0; pixel < (size_t)WIDE * TALL; pixel += 1) {
    const uint32_t x = (uint32_t)(pixel % WIDE);
    const uint32_t y = (uint32_t)(pixel / WIDE);
    const size_t offset = pixel * 4U;
    large_input[offset] = (uint8_t)((x * 7U + y * 11U) & 255U);
    large_input[offset + 1U] = (uint8_t)((y * 13U + x * 3U) & 255U);
    large_input[offset + 2U] = (uint8_t)((x * 5U + y * 17U) & 255U);
    large_input[offset + 3U] = (uint8_t)((x + y) & 255U);
  }
  memset(large_output, 0, sizeof(large_output));
  CHECK(OptiShadeCore_ProcessRgba8Frame(WIDE, TALL, large_input, sizeof(large_input),
                                        large_output, sizeof(large_output), 1.5f,
                                        &diagnostic, (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_OK,
        "GPU pass resizes resources and processes a non-aligned 37x19 frame");
  for (pixel = 0; pixel < (size_t)WIDE * TALL; pixel += 1) {
    const size_t offset = pixel * 4U;
    CHECK(large_output[offset] == gain_channel(large_input[offset]),
          "GPU pass produces the expected red channel for every resized pixel");
    CHECK(large_output[offset + 1U] == gain_channel(large_input[offset + 1U]),
          "GPU pass produces the expected green channel for every resized pixel");
    CHECK(large_output[offset + 2U] == gain_channel(large_input[offset + 2U]),
          "GPU pass produces the expected blue channel for every resized pixel");
    CHECK(large_output[offset + 3U] == large_input[offset + 3U],
          "GPU pass preserves alpha for every resized pixel");
    if (large_output[offset] != large_input[offset] ||
        large_output[offset + 1U] != large_input[offset + 1U] ||
        large_output[offset + 2U] != large_input[offset + 2U]) changed = 1;
  }
  CHECK(changed, "GPU pass changes the generated image data");
  CHECK(save_ppm(argv[1], large_output, WIDE, TALL),
        "changed GPU output is saved as a local PPM evidence image");

  CHECK(OptiShadeCore_ProcessRgba8Frame(0, 2, small_input, sizeof(small_input),
                                        small_output, sizeof(small_output), 1.5f,
                                        &diagnostic, (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_INVALID_ARGUMENT,
        "invalid frame dimensions are rejected");
  CHECK(OptiShadeCore_DestroyGraphicsSession(&diagnostic, (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_OK,
        "GPU session releases its resources cleanly");
  CHECK(OptiShadeCore_DestroyGraphicsSession(&diagnostic, (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_OK,
        "GPU session destruction is idempotent");
  CHECK(OptiShadeCore_ProcessRgba8Frame(2, 2, small_input, sizeof(small_input),
                                        small_output, sizeof(small_output), 1.5f,
                                        &diagnostic, (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_INVALID_STATE,
        "frame processing stops after GPU session teardown");
  CHECK(OptiShadeCore_Shutdown(&diagnostic, (uint32_t)sizeof(diagnostic)) ==
            OPTISHADE_CORE_STATUS_OK,
        "Core shuts down after GPU resources have been released");

  printf("GPU adapter: %s\n", adapter_name);
  printf("OptiShade Core V1 standalone GPU image pass passed for 2x2 and 37x19 frames.\n");
  printf("Generated GPU output: %s\n", argv[1]);
  return 0;
}
