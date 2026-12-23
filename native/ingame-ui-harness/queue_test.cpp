// Developer-only: a swap chain shown with a Direct3D 12 queue the effects runtime never saw, as NVIDIA's newer frame
// generation makes it in Microsoft Flight Simulator 2020. On Windows' software renderer: no graphics card is used.
// The effects runtime sits beside it as dxgi.dll, with a look that adds 0.25 to a black picture, so the picture says
// whether effects ran, and that they ran once.
//
//   OptiShadeQueueTest.exe own | outside | joined | again | thread
//   own: the game's queue. outside: another queue, nobody asked (skipped, as before). joined: another queue, asked for.
//   again: joined, after an earlier swap chain on the same queue was let go. thread: asked for on another thread (skipped).
// Exits 0 when the picture is what that case should show.
#include <Windows.h>
#include <d3d12.h>
#include <dxgi1_4.h>
#include <cstdio>
#include <cstring>
#include <thread>

namespace
{
	constexpr UINT WIDTH = 320, HEIGHT = 200, BUFFERS = 3;
	constexpr UINT PITCH = D3D12_TEXTURE_DATA_PITCH_ALIGNMENT * ((WIDTH * 4 + D3D12_TEXTURE_DATA_PITCH_ALIGNMENT - 1) / D3D12_TEXTURE_DATA_PITCH_ALIGNMENT);
	const GUID UNWRAPPED = { 0x7f2c9a11, 0x3b4e, 0x4d6a, { 0x81, 0x2f, 0x5e, 0x9c, 0xd3, 0x7a, 0x1b, 0x42 } };

	bool ok(HRESULT hr, const char *what)
	{
		if (FAILED(hr))
			std::printf("%s failed: %08lx\n", what, static_cast<unsigned long>(hr));
		return SUCCEEDED(hr);
	}
}

int main(int argc, char **argv)
{
	const char *const mode = argc > 1 ? argv[1] : "own";
	const bool outside = std::strcmp(mode, "own") != 0, again = std::strcmp(mode, "again") == 0, thread = std::strcmp(mode, "thread") == 0;
	const bool wanted = std::strcmp(mode, "outside") != 0 && !thread;
	const HMODULE runtime = LoadLibraryW(L".\\dxgi.dll"), d3d12 = LoadLibraryW(L"d3d12.dll");
	if (runtime == nullptr || d3d12 == nullptr)
		return std::puts("no runtime beside the test"), 2;
	const auto createFactory = reinterpret_cast<HRESULT(WINAPI *)(UINT, REFIID, void **)>(GetProcAddress(runtime, "CreateDXGIFactory2"));
	const auto join = reinterpret_cast<void(__cdecl *)(bool)>(GetProcAddress(runtime, "OptiShadeJoinFrameQueue"));
	const auto createDevice = reinterpret_cast<PFN_D3D12_CREATE_DEVICE>(GetProcAddress(d3d12, "D3D12CreateDevice"));

	WNDCLASSW wc = {};
	wc.lpfnWndProc = DefWindowProcW;
	wc.lpszClassName = L"OptiShadeQueueTest";
	RegisterClassW(&wc);
	const HWND window = CreateWindowExW(WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW, wc.lpszClassName, L"", WS_POPUP, 0, 0, WIDTH, HEIGHT, nullptr, nullptr, nullptr, nullptr);
	ShowWindow(window, SW_SHOWNOACTIVATE);

	IDXGIFactory4 *factory = nullptr;
	IDXGIAdapter *software = nullptr;
	ID3D12Device *device = nullptr, *real = nullptr;
	if (!ok(createFactory(0, IID_PPV_ARGS(&factory)), "factory") || !ok(factory->EnumWarpAdapter(IID_PPV_ARGS(&software)), "software renderer") ||
		!ok(createDevice(software, D3D_FEATURE_LEVEL_12_0, IID_PPV_ARGS(&device)), "device") ||
		!ok(device->QueryInterface(UNWRAPPED, reinterpret_cast<void **>(&real)), "the device under the wrapper"))
		return 2;

	const D3D12_COMMAND_QUEUE_DESC queueDesc = {};
	ID3D12CommandQueue *game = nullptr, *other = nullptr;
	device->CreateCommandQueue(&queueDesc, IID_PPV_ARGS(&game));
	real->CreateCommandQueue(&queueDesc, IID_PPV_ARGS(&other));
	ID3D12CommandQueue *const shown = outside ? other : game;

	DXGI_SWAP_CHAIN_DESC1 sd = {};
	sd.Width = WIDTH;
	sd.Height = HEIGHT;
	sd.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
	sd.SampleDesc.Count = 1;
	sd.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
	sd.BufferCount = BUFFERS;
	sd.SwapEffect = DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL; // a shown picture can be read afterwards
	IDXGISwapChain1 *chain1 = nullptr;
	IDXGISwapChain3 *chain = nullptr;
	if (std::strcmp(mode, "joined") == 0 || again || thread)
	{
		if (join == nullptr)
			return std::puts("the runtime can't be asked to join"), 1;
		if (thread)
			std::thread(join, true).join();
		else
			join(true);
	}
	if (again)
	{
		// The first swap chain draws once and goes, its queue stays.
		if (!ok(factory->CreateSwapChainForHwnd(shown, window, &sd, nullptr, nullptr, &chain1), "first swap chain") || !ok(chain1->Present(0, 0), "first Present"))
			return 1;
		if (const ULONG kept = chain1->Release(); kept != 0)
			return std::printf("first swap chain kept: %lu\n", kept), 1;
		chain1 = nullptr;
	}
	const HRESULT made = factory->CreateSwapChainForHwnd(shown, window, &sd, nullptr, nullptr, &chain1);
	if (join != nullptr)
		join(false);
	if (!ok(made, "swap chain") || !ok(chain1->QueryInterface(IID_PPV_ARGS(&chain)), "IDXGISwapChain3"))
		return 2;

	// The game's own drawing: a black picture, on the queue that shows it.
	ID3D12Device *const maker = outside ? real : device;
	ID3D12CommandAllocator *allocator = nullptr;
	ID3D12GraphicsCommandList *list = nullptr;
	ID3D12DescriptorHeap *targets = nullptr;
	ID3D12Fence *fence = nullptr;
	const D3D12_DESCRIPTOR_HEAP_DESC heapDesc = { D3D12_DESCRIPTOR_HEAP_TYPE_RTV, 1 };
	maker->CreateDescriptorHeap(&heapDesc, IID_PPV_ARGS(&targets));
	maker->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&allocator));
	maker->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, allocator, nullptr, IID_PPV_ARGS(&list));
	list->Close();
	maker->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence));
	const HANDLE done = CreateEventW(nullptr, FALSE, FALSE, nullptr);

	const D3D12_HEAP_PROPERTIES readHeap = { D3D12_HEAP_TYPE_READBACK };
	D3D12_RESOURCE_DESC readDesc = {};
	readDesc.Dimension = D3D12_RESOURCE_DIMENSION_BUFFER;
	readDesc.Width = PITCH * HEIGHT;
	readDesc.Height = readDesc.DepthOrArraySize = readDesc.MipLevels = 1;
	readDesc.SampleDesc.Count = 1;
	readDesc.Layout = D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
	ID3D12Resource *readback = nullptr;
	maker->CreateCommittedResource(&readHeap, D3D12_HEAP_FLAG_NONE, &readDesc, D3D12_RESOURCE_STATE_COPY_DEST, nullptr, IID_PPV_ARGS(&readback));

	UINT64 value = 0;
	const auto run = [&](auto &&record) {
		allocator->Reset();
		list->Reset(allocator, nullptr);
		record();
		list->Close();
		ID3D12CommandList *const lists[] = { list };
		shown->ExecuteCommandLists(1, lists);
		shown->Signal(fence, ++value);
		fence->SetEventOnCompletion(value, done);
		WaitForSingleObject(done, 5000);
	};
	const auto barrier = [&](ID3D12Resource *resource, D3D12_RESOURCE_STATES before, D3D12_RESOURCE_STATES after) {
		D3D12_RESOURCE_BARRIER change = { D3D12_RESOURCE_BARRIER_TYPE_TRANSITION };
		change.Transition = { resource, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, before, after };
		list->ResourceBarrier(1, &change);
	};

	int seen = 0, frames = 0;
	bool resized = false;
	// The look is compiled while frames go by; after it is seen the swap chain is resized and it must come back.
	for (const ULONGLONG until = GetTickCount64() + (!wanted ? 3000 : 10000); GetTickCount64() < until; ++frames)
	{
		for (MSG msg; PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE);)
			DispatchMessageW(&msg);
		const UINT index = chain->GetCurrentBackBufferIndex();
		ID3D12Resource *buffer = nullptr;
		chain->GetBuffer(index, IID_PPV_ARGS(&buffer));
		run([&] {
			barrier(buffer, D3D12_RESOURCE_STATE_PRESENT, D3D12_RESOURCE_STATE_RENDER_TARGET);
			maker->CreateRenderTargetView(buffer, nullptr, targets->GetCPUDescriptorHandleForHeapStart());
			const float black[4] = { 0, 0, 0, 1 };
			list->ClearRenderTargetView(targets->GetCPUDescriptorHandleForHeapStart(), black, 0, nullptr);
			barrier(buffer, D3D12_RESOURCE_STATE_RENDER_TARGET, D3D12_RESOURCE_STATE_PRESENT);
		});
		if (!ok(chain->Present(0, 0), "Present"))
			return 1;
		run([&] {
			barrier(buffer, D3D12_RESOURCE_STATE_PRESENT, D3D12_RESOURCE_STATE_COPY_SOURCE);
			D3D12_TEXTURE_COPY_LOCATION from = { buffer, D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX }, to = { readback, D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT };
			to.PlacedFootprint.Footprint = { DXGI_FORMAT_R8G8B8A8_UNORM, WIDTH, HEIGHT, 1, PITCH };
			list->CopyTextureRegion(&to, 0, 0, 0, &from, nullptr);
			barrier(buffer, D3D12_RESOURCE_STATE_COPY_SOURCE, D3D12_RESOURCE_STATE_PRESENT);
		});
		buffer->Release();
		BYTE *pixels = nullptr;
		readback->Map(0, nullptr, reinterpret_cast<void **>(&pixels));
		const int now = pixels[(HEIGHT - 4) * PITCH + (WIDTH - 4) * 4]; // the corner, away from the splash
		readback->Unmap(0, nullptr);
		if (now != 0 && now == seen)
		{
			if (resized)
				break;
			resized = true;
			seen = 0;
			if (!ok(chain->ResizeBuffers(BUFFERS, WIDTH, HEIGHT, DXGI_FORMAT_UNKNOWN, 0), "ResizeBuffers"))
				return 1;
			continue;
		}
		seen = now;
		Sleep(5);
	}
	std::printf("%s: %d frames, picture %d, after a resize %s, device %08lx\n", mode, frames, seen, resized ? "too" : "no", static_cast<unsigned long>(device->GetDeviceRemovedReason()));
	// Let go in a game's order: the swap chain first, the queue that showed it after.
	chain->Release();
	const ULONG left = chain1->Release();
	const ULONG queueLeft = other->Release();
	std::printf("references left: swap chain %lu, queue %lu\n", left, queueLeft);
	// 0.25 of 255 once is 64; twice would be 128.
	return (wanted ? seen >= 62 && seen <= 66 && resized : seen == 0) && left == 0 ? 0 : 1;
}
