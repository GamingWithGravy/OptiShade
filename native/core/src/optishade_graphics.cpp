#include "optishade_graphics_internal.h"

#include <Windows.h>
#include <d3d12.h>
#include <d3dcompiler.h>
#include <dxgi1_2.h>
#include <wrl/client.h>

#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>
#include <mutex>

using Microsoft::WRL::ComPtr;

namespace {

constexpr uint64_t kMaximumPixels = UINT64_C(64) * UINT64_C(1024) * UINT64_C(1024);
constexpr UINT kThreadsPerGroup = 8;

const char kImagePassShader[] = R"(
StructuredBuffer<uint> inputPixels : register(t0);
RWStructuredBuffer<uint> outputPixels : register(u0);

cbuffer PassConstants : register(b0)
{
    uint width;
    uint height;
    float gain;
};

[numthreads(8, 8, 1)]
void main(uint3 dispatchThreadId : SV_DispatchThreadID)
{
    if (dispatchThreadId.x >= width || dispatchThreadId.y >= height)
        return;

    uint pixelIndex = dispatchThreadId.y * width + dispatchThreadId.x;
    uint packed = inputPixels[pixelIndex];
    float3 source = float3(
        (packed      ) & 255,
        (packed >>  8) & 255,
        (packed >> 16) & 255);
    float3 adjusted = min(source * gain + 0.5, float3(255.0, 255.0, 255.0));
    uint3 rgb = (uint3)adjusted;
    uint alpha = (packed >> 24) & 255;
    outputPixels[pixelIndex] = rgb.x | (rgb.y << 8) | (rgb.z << 16) | (alpha << 24);
}
)";

struct GraphicsSession {
  ComPtr<IDXGIFactory1> factory;
  ComPtr<IDXGIAdapter1> adapter;
  ComPtr<ID3D12Device> device;
  ComPtr<ID3D12CommandQueue> queue;
  ComPtr<ID3D12Fence> fence;
  HANDLE fence_event = nullptr;
  UINT64 next_fence_value = 1;
  std::mutex queue_mutex;

  ~GraphicsSession() {
    if (fence_event != nullptr) {
      CloseHandle(fence_event);
      fence_event = nullptr;
    }
  }
};

std::mutex g_session_mutex;
std::unique_ptr<GraphicsSession> g_session;

void write_text(char *destination, size_t capacity, const char *message) {
  if (destination == nullptr || capacity == 0) return;
  std::snprintf(destination, capacity, "%s", message == nullptr ? "" : message);
  destination[capacity - 1] = '\0';
}

void write_hresult(char *destination, size_t capacity, const char *operation, HRESULT result) {
  if (destination == nullptr || capacity == 0) return;
  std::snprintf(destination, capacity, "%s failed (HRESULT 0x%08lX).",
                operation, static_cast<unsigned long>(result));
  destination[capacity - 1] = '\0';
}

bool create_buffer(
    ID3D12Device *device,
    D3D12_HEAP_TYPE heap_type,
    D3D12_RESOURCE_FLAGS flags,
    D3D12_RESOURCE_STATES initial_state,
    uint64_t byte_length,
    ComPtr<ID3D12Resource> *resource) {
  D3D12_HEAP_PROPERTIES heap_properties{};
  heap_properties.Type = heap_type;
  heap_properties.CPUPageProperty = D3D12_CPU_PAGE_PROPERTY_UNKNOWN;
  heap_properties.MemoryPoolPreference = D3D12_MEMORY_POOL_UNKNOWN;
  heap_properties.CreationNodeMask = 1;
  heap_properties.VisibleNodeMask = 1;

  D3D12_RESOURCE_DESC description{};
  description.Dimension = D3D12_RESOURCE_DIMENSION_BUFFER;
  description.Alignment = 0;
  description.Width = byte_length;
  description.Height = 1;
  description.DepthOrArraySize = 1;
  description.MipLevels = 1;
  description.Format = DXGI_FORMAT_UNKNOWN;
  description.SampleDesc.Count = 1;
  description.Layout = D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
  description.Flags = flags;

  return SUCCEEDED(device->CreateCommittedResource(
      &heap_properties,
      D3D12_HEAP_FLAG_NONE,
      &description,
      initial_state,
      nullptr,
      IID_PPV_ARGS(resource->GetAddressOf())));
}

void set_transition(
    D3D12_RESOURCE_BARRIER *barrier,
    ID3D12Resource *resource,
    D3D12_RESOURCE_STATES before,
    D3D12_RESOURCE_STATES after) {
  std::memset(barrier, 0, sizeof(*barrier));
  barrier->Type = D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
  barrier->Flags = D3D12_RESOURCE_BARRIER_FLAG_NONE;
  barrier->Transition.pResource = resource;
  barrier->Transition.Subresource = D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES;
  barrier->Transition.StateBefore = before;
  barrier->Transition.StateAfter = after;
}

bool wait_for_gpu(GraphicsSession *session, char *error_message, size_t error_capacity) {
  const UINT64 signal_value = session->next_fence_value++;
  HRESULT result = session->queue->Signal(session->fence.Get(), signal_value);
  if (FAILED(result)) {
    write_hresult(error_message, error_capacity, "GPU queue signal", result);
    return false;
  }

  if (session->fence->GetCompletedValue() < signal_value) {
    result = session->fence->SetEventOnCompletion(signal_value, session->fence_event);
    if (FAILED(result)) {
      write_hresult(error_message, error_capacity, "GPU fence registration", result);
      return false;
    }
    const DWORD wait_result = WaitForSingleObject(session->fence_event, 30000);
    if (wait_result != WAIT_OBJECT_0) {
      write_text(error_message, error_capacity, "GPU work did not complete within 30 seconds.");
      return false;
    }
  }

  result = session->device->GetDeviceRemovedReason();
  if (FAILED(result)) {
    write_hresult(error_message, error_capacity, "GPU device health check", result);
    return false;
  }
  return true;
}

bool make_root_signature(GraphicsSession *session, ComPtr<ID3D12RootSignature> *root_signature,
                         char *error_message, size_t error_capacity) {
  D3D12_DESCRIPTOR_RANGE ranges[2]{};
  ranges[0].RangeType = D3D12_DESCRIPTOR_RANGE_TYPE_SRV;
  ranges[0].NumDescriptors = 1;
  ranges[0].BaseShaderRegister = 0;
  ranges[0].RegisterSpace = 0;
  ranges[0].OffsetInDescriptorsFromTableStart = D3D12_DESCRIPTOR_RANGE_OFFSET_APPEND;
  ranges[1].RangeType = D3D12_DESCRIPTOR_RANGE_TYPE_UAV;
  ranges[1].NumDescriptors = 1;
  ranges[1].BaseShaderRegister = 0;
  ranges[1].RegisterSpace = 0;
  ranges[1].OffsetInDescriptorsFromTableStart = D3D12_DESCRIPTOR_RANGE_OFFSET_APPEND;

  D3D12_ROOT_PARAMETER parameters[3]{};
  parameters[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
  parameters[0].DescriptorTable.NumDescriptorRanges = 1;
  parameters[0].DescriptorTable.pDescriptorRanges = &ranges[0];
  parameters[0].ShaderVisibility = D3D12_SHADER_VISIBILITY_ALL;
  parameters[1].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
  parameters[1].DescriptorTable.NumDescriptorRanges = 1;
  parameters[1].DescriptorTable.pDescriptorRanges = &ranges[1];
  parameters[1].ShaderVisibility = D3D12_SHADER_VISIBILITY_ALL;
  parameters[2].ParameterType = D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
  parameters[2].Constants.ShaderRegister = 0;
  parameters[2].Constants.RegisterSpace = 0;
  parameters[2].Constants.Num32BitValues = 3;
  parameters[2].ShaderVisibility = D3D12_SHADER_VISIBILITY_ALL;

  D3D12_ROOT_SIGNATURE_DESC description{};
  description.NumParameters = 3;
  description.pParameters = parameters;
  description.NumStaticSamplers = 0;
  description.pStaticSamplers = nullptr;
  description.Flags = D3D12_ROOT_SIGNATURE_FLAG_NONE;

  ComPtr<ID3DBlob> serialized;
  ComPtr<ID3DBlob> serialization_error;
  HRESULT result = D3D12SerializeRootSignature(
      &description,
      D3D_ROOT_SIGNATURE_VERSION_1,
      serialized.GetAddressOf(),
      serialization_error.GetAddressOf());
  if (FAILED(result)) {
    write_hresult(error_message, error_capacity, "GPU root signature serialization", result);
    return false;
  }

  result = session->device->CreateRootSignature(
      0,
      serialized->GetBufferPointer(),
      serialized->GetBufferSize(),
      IID_PPV_ARGS(root_signature->GetAddressOf()));
  if (FAILED(result)) {
    write_hresult(error_message, error_capacity, "GPU root signature creation", result);
    return false;
  }
  return true;
}

bool make_compute_pipeline(GraphicsSession *session, ComPtr<ID3D12PipelineState> *pipeline,
                           ComPtr<ID3D12RootSignature> *root_signature,
                           char *error_message, size_t error_capacity) {
  if (!make_root_signature(session, root_signature, error_message, error_capacity)) return false;

  ComPtr<ID3DBlob> shader;
  ComPtr<ID3DBlob> compile_error;
  HRESULT result = D3DCompile(
      kImagePassShader,
      sizeof(kImagePassShader) - 1,
      "optishade-core-image-pass.hlsl",
      nullptr,
      nullptr,
      "main",
      "cs_5_0",
      D3DCOMPILE_ENABLE_STRICTNESS,
      0,
      shader.GetAddressOf(),
      compile_error.GetAddressOf());
  if (FAILED(result)) {
    write_hresult(error_message, error_capacity, "GPU image-pass shader compilation", result);
    return false;
  }

  D3D12_COMPUTE_PIPELINE_STATE_DESC description{};
  description.pRootSignature = root_signature->Get();
  description.CS.pShaderBytecode = shader->GetBufferPointer();
  description.CS.BytecodeLength = shader->GetBufferSize();
  result = session->device->CreateComputePipelineState(&description, IID_PPV_ARGS(pipeline->GetAddressOf()));
  if (FAILED(result)) {
    write_hresult(error_message, error_capacity, "GPU compute pipeline creation", result);
    return false;
  }
  return true;
}

}  // namespace

extern "C" int OptiShadeCoreGraphics_Create(
    char *adapter_name,
    size_t adapter_name_capacity,
    char *error_message,
    size_t error_message_capacity) {
  if (adapter_name == nullptr || adapter_name_capacity < 2 ||
      error_message == nullptr || error_message_capacity == 0) {
    write_text(error_message, error_message_capacity, "A valid adapter-name buffer is required.");
    return 0;
  }

  std::lock_guard<std::mutex> guard(g_session_mutex);
  if (g_session) {
    write_text(error_message, error_message_capacity, "A standalone GPU session is already active.");
    return 0;
  }

  try {
    auto session = std::make_unique<GraphicsSession>();
    HRESULT result = CreateDXGIFactory1(IID_PPV_ARGS(session->factory.GetAddressOf()));
    if (FAILED(result)) {
      write_hresult(error_message, error_message_capacity, "GPU factory creation", result);
      return 0;
    }

    for (UINT index = 0;; ++index) {
      ComPtr<IDXGIAdapter1> candidate;
      result = session->factory->EnumAdapters1(index, candidate.GetAddressOf());
      if (result == DXGI_ERROR_NOT_FOUND) break;
      if (FAILED(result)) {
        write_hresult(error_message, error_message_capacity, "GPU adapter enumeration", result);
        return 0;
      }

      DXGI_ADAPTER_DESC1 description{};
      result = candidate->GetDesc1(&description);
      if (FAILED(result) || (description.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) != 0) continue;

      ComPtr<ID3D12Device> candidate_device;
      result = D3D12CreateDevice(
          candidate.Get(),
          D3D_FEATURE_LEVEL_11_0,
          IID_PPV_ARGS(candidate_device.GetAddressOf()));
      if (FAILED(result)) continue;

      session->adapter = candidate;
      session->device = candidate_device;
      const int converted = WideCharToMultiByte(
          CP_UTF8,
          WC_ERR_INVALID_CHARS,
          description.Description,
          -1,
          adapter_name,
          static_cast<int>(adapter_name_capacity),
          nullptr,
          nullptr);
      if (converted <= 0) {
        write_text(error_message, error_message_capacity, "The selected GPU name could not be converted to UTF-8.");
        return 0;
      }
      break;
    }

    if (!session->device) {
      write_text(error_message, error_message_capacity, "No hardware GPU supporting the required compute features was found.");
      return 0;
    }

    D3D12_COMMAND_QUEUE_DESC queue_description{};
    queue_description.Type = D3D12_COMMAND_LIST_TYPE_DIRECT;
    queue_description.Priority = D3D12_COMMAND_QUEUE_PRIORITY_NORMAL;
    queue_description.Flags = D3D12_COMMAND_QUEUE_FLAG_NONE;
    queue_description.NodeMask = 0;
    result = session->device->CreateCommandQueue(&queue_description, IID_PPV_ARGS(session->queue.GetAddressOf()));
    if (FAILED(result)) {
      write_hresult(error_message, error_message_capacity, "GPU command queue creation", result);
      return 0;
    }

    result = session->device->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(session->fence.GetAddressOf()));
    if (FAILED(result)) {
      write_hresult(error_message, error_message_capacity, "GPU fence creation", result);
      return 0;
    }
    session->fence_event = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (session->fence_event == nullptr) {
      write_text(error_message, error_message_capacity, "GPU fence event creation failed.");
      return 0;
    }

    g_session = std::move(session);
    write_text(error_message, error_message_capacity, "");
    return 1;
  } catch (...) {
    write_text(error_message, error_message_capacity, "A memory allocation failed while creating the GPU session.");
    return 0;
  }
}

extern "C" int OptiShadeCoreGraphics_ProcessRgba8(
    uint32_t width,
    uint32_t height,
    const uint8_t *input_rgba,
    size_t input_size,
    uint8_t *output_rgba,
    size_t output_size,
    float gain,
    char *error_message,
    size_t error_message_capacity) {
  if (input_rgba == nullptr || output_rgba == nullptr ||
      error_message == nullptr || error_message_capacity == 0 ||
      width == 0 || height == 0 || !std::isfinite(gain) || gain < 0.0f || gain > 4.0f) {
    write_text(error_message, error_message_capacity, "The frame dimensions, buffers, or gain value are invalid.");
    return 0;
  }

  const uint64_t pixel_count = static_cast<uint64_t>(width) * static_cast<uint64_t>(height);
  if (pixel_count > kMaximumPixels || pixel_count > UINT32_MAX) {
    write_text(error_message, error_message_capacity, "The frame exceeds the standalone image-pass size limit.");
    return 0;
  }
  const uint64_t byte_length_64 = pixel_count * UINT64_C(4);
  if (byte_length_64 > SIZE_MAX || input_size != static_cast<size_t>(byte_length_64) ||
      output_size < static_cast<size_t>(byte_length_64)) {
    write_text(error_message, error_message_capacity, "The frame buffer lengths do not match the declared dimensions.");
    return 0;
  }
  const UINT byte_length = static_cast<UINT>(byte_length_64);
  const UINT element_count = static_cast<UINT>(pixel_count);

  std::lock_guard<std::mutex> guard(g_session_mutex);
  if (!g_session) {
    write_text(error_message, error_message_capacity, "Create a standalone GPU session before processing a frame.");
    return 0;
  }
  GraphicsSession *session = g_session.get();
  std::lock_guard<std::mutex> queue_guard(session->queue_mutex);

  ComPtr<ID3D12Resource> upload_buffer;
  ComPtr<ID3D12Resource> input_buffer;
  ComPtr<ID3D12Resource> output_buffer;
  ComPtr<ID3D12Resource> readback_buffer;
  if (!create_buffer(session->device.Get(), D3D12_HEAP_TYPE_UPLOAD, D3D12_RESOURCE_FLAG_NONE,
                     D3D12_RESOURCE_STATE_GENERIC_READ, byte_length, &upload_buffer) ||
      !create_buffer(session->device.Get(), D3D12_HEAP_TYPE_DEFAULT, D3D12_RESOURCE_FLAG_NONE,
                     D3D12_RESOURCE_STATE_COPY_DEST, byte_length, &input_buffer) ||
      !create_buffer(session->device.Get(), D3D12_HEAP_TYPE_DEFAULT, D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS,
                     D3D12_RESOURCE_STATE_UNORDERED_ACCESS, byte_length, &output_buffer) ||
      !create_buffer(session->device.Get(), D3D12_HEAP_TYPE_READBACK, D3D12_RESOURCE_FLAG_NONE,
                     D3D12_RESOURCE_STATE_COPY_DEST, byte_length, &readback_buffer)) {
    write_text(error_message, error_message_capacity, "GPU image-pass buffer allocation failed.");
    return 0;
  }

  void *upload_address = nullptr;
  D3D12_RANGE no_cpu_reads{0, 0};
  HRESULT result = upload_buffer->Map(0, &no_cpu_reads, &upload_address);
  if (FAILED(result)) {
    write_hresult(error_message, error_message_capacity, "GPU upload-buffer mapping", result);
    return 0;
  }
  std::memcpy(upload_address, input_rgba, byte_length);
  D3D12_RANGE cpu_writes{0, byte_length};
  upload_buffer->Unmap(0, &cpu_writes);

  ComPtr<ID3D12DescriptorHeap> descriptor_heap;
  D3D12_DESCRIPTOR_HEAP_DESC heap_description{};
  heap_description.Type = D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV;
  heap_description.NumDescriptors = 2;
  heap_description.Flags = D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE;
  heap_description.NodeMask = 0;
  result = session->device->CreateDescriptorHeap(&heap_description, IID_PPV_ARGS(descriptor_heap.GetAddressOf()));
  if (FAILED(result)) {
    write_hresult(error_message, error_message_capacity, "GPU descriptor heap creation", result);
    return 0;
  }

  D3D12_SHADER_RESOURCE_VIEW_DESC srv_description{};
  srv_description.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
  srv_description.ViewDimension = D3D12_SRV_DIMENSION_BUFFER;
  srv_description.Buffer.FirstElement = 0;
  srv_description.Buffer.NumElements = element_count;
  srv_description.Buffer.StructureByteStride = sizeof(uint32_t);
  srv_description.Buffer.Flags = D3D12_BUFFER_SRV_FLAG_NONE;
  D3D12_CPU_DESCRIPTOR_HANDLE cpu_handle = descriptor_heap->GetCPUDescriptorHandleForHeapStart();
  session->device->CreateShaderResourceView(input_buffer.Get(), &srv_description, cpu_handle);

  D3D12_UNORDERED_ACCESS_VIEW_DESC uav_description{};
  uav_description.Format = DXGI_FORMAT_UNKNOWN;
  uav_description.ViewDimension = D3D12_UAV_DIMENSION_BUFFER;
  uav_description.Buffer.FirstElement = 0;
  uav_description.Buffer.NumElements = element_count;
  uav_description.Buffer.StructureByteStride = sizeof(uint32_t);
  uav_description.Buffer.CounterOffsetInBytes = 0;
  uav_description.Buffer.Flags = D3D12_BUFFER_UAV_FLAG_NONE;
  const UINT descriptor_size = session->device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
  cpu_handle.ptr += descriptor_size;
  session->device->CreateUnorderedAccessView(output_buffer.Get(), nullptr, &uav_description, cpu_handle);

  ComPtr<ID3D12RootSignature> root_signature;
  ComPtr<ID3D12PipelineState> pipeline;
  if (!make_compute_pipeline(session, &pipeline, &root_signature, error_message, error_message_capacity)) return 0;

  ComPtr<ID3D12CommandAllocator> allocator;
  result = session->device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(allocator.GetAddressOf()));
  if (FAILED(result)) {
    write_hresult(error_message, error_message_capacity, "GPU command allocator creation", result);
    return 0;
  }
  ComPtr<ID3D12GraphicsCommandList> command_list;
  result = session->device->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT,
                                               allocator.Get(), nullptr,
                                               IID_PPV_ARGS(command_list.GetAddressOf()));
  if (FAILED(result)) {
    write_hresult(error_message, error_message_capacity, "GPU command list creation", result);
    return 0;
  }

  command_list->CopyBufferRegion(input_buffer.Get(), 0, upload_buffer.Get(), 0, byte_length);
  D3D12_RESOURCE_BARRIER input_barrier{};
  set_transition(&input_barrier, input_buffer.Get(), D3D12_RESOURCE_STATE_COPY_DEST,
                 D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
  command_list->ResourceBarrier(1, &input_barrier);

  ID3D12DescriptorHeap *descriptor_heaps[] = {descriptor_heap.Get()};
  command_list->SetDescriptorHeaps(1, descriptor_heaps);
  command_list->SetComputeRootSignature(root_signature.Get());
  command_list->SetPipelineState(pipeline.Get());
  D3D12_GPU_DESCRIPTOR_HANDLE gpu_handle = descriptor_heap->GetGPUDescriptorHandleForHeapStart();
  command_list->SetComputeRootDescriptorTable(0, gpu_handle);
  gpu_handle.ptr += descriptor_size;
  command_list->SetComputeRootDescriptorTable(1, gpu_handle);
  uint32_t root_constants[3] = {width, height, 0};
  std::memcpy(&root_constants[2], &gain, sizeof(gain));
  command_list->SetComputeRoot32BitConstants(2, 3, root_constants, 0);
  command_list->Dispatch((width + kThreadsPerGroup - 1) / kThreadsPerGroup,
                         (height + kThreadsPerGroup - 1) / kThreadsPerGroup,
                         1);

  D3D12_RESOURCE_BARRIER output_barrier{};
  set_transition(&output_barrier, output_buffer.Get(), D3D12_RESOURCE_STATE_UNORDERED_ACCESS,
                 D3D12_RESOURCE_STATE_COPY_SOURCE);
  command_list->ResourceBarrier(1, &output_barrier);
  command_list->CopyBufferRegion(readback_buffer.Get(), 0, output_buffer.Get(), 0, byte_length);
  result = command_list->Close();
  if (FAILED(result)) {
    write_hresult(error_message, error_message_capacity, "GPU command-list close", result);
    return 0;
  }

  ID3D12CommandList *command_lists[] = {command_list.Get()};
  session->queue->ExecuteCommandLists(1, command_lists);
  if (!wait_for_gpu(session, error_message, error_message_capacity)) return 0;

  void *readback_address = nullptr;
  D3D12_RANGE cpu_reads{0, byte_length};
  result = readback_buffer->Map(0, &cpu_reads, &readback_address);
  if (FAILED(result)) {
    write_hresult(error_message, error_message_capacity, "GPU readback-buffer mapping", result);
    return 0;
  }
  std::memcpy(output_rgba, readback_address, byte_length);
  D3D12_RANGE no_cpu_writes{0, 0};
  readback_buffer->Unmap(0, &no_cpu_writes);
  write_text(error_message, error_message_capacity, "");
  return 1;
}

extern "C" void OptiShadeCoreGraphics_Destroy(void) {
  std::lock_guard<std::mutex> guard(g_session_mutex);
  if (!g_session) return;
  std::lock_guard<std::mutex> queue_guard(g_session->queue_mutex);
  const UINT64 signal_value = g_session->next_fence_value++;
  if (SUCCEEDED(g_session->queue->Signal(g_session->fence.Get(), signal_value)) &&
      g_session->fence->GetCompletedValue() < signal_value &&
      SUCCEEDED(g_session->fence->SetEventOnCompletion(signal_value, g_session->fence_event))) {
    (void)WaitForSingleObject(g_session->fence_event, INFINITE);
  }
  g_session.reset();
}
