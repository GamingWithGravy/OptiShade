// Developer-only: a plain DirectX 12 window for checking Fusion Engine without a game.
// Fusion Engine sits beside it as dxgi.dll, as in a real install. It draws a moving
// gradient through a flip-model swap chain for a set number of frames and exits.
// Never shipped.
//
//   OptiShadeFusionTest12.exe <frames> [resize|resize-loop|-] [screen.bmp]   (resize: the swap chain is resized half way;
//   resize-loop: every 120 frames, alternating sizes, printing this process's video memory each time, to find a leak)
#include <Windows.h>
#include <d3d12.h>
#include <dxgi1_4.h>
#include <algorithm>
#include <cmath>
#include <iterator>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <utility>
#include <string>

#pragma comment(lib, "dxgi.lib")
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "gdi32.lib")

// With a D3D12 folder beside the EXE (a game that ships its own DirectX 12 runtime, version 619),
// Windows uses that runtime; without one it uses its own.
extern "C" __declspec(dllexport) extern const UINT D3D12SDKVersion = 619;
extern "C" __declspec(dllexport) extern const char *D3D12SDKPath = ".\\D3D12\\";

namespace
{
	constexpr UINT MAX_BUFFERS = 8;
	// OPTISHADE_TEST_BUFFERS=<at first>:<after "resize">
	UINT BUFFERS = 3, LATER_BUFFERS = 3;
	UINT WIDTH = 1280, HEIGHT = 800;

	LRESULT CALLBACK window_proc(HWND window, UINT message, WPARAM wparam, LPARAM lparam)
	{
		if (message == WM_DESTROY)
		{
			PostQuitMessage(0);
			return 0;
		}
		return DefWindowProcW(window, message, wparam, lparam);
	}

	// What is on screen in the window's client area, as a 32-bit BMP.
	void save_screen(HWND window, const char *file)
	{
		RECT client = {};
		GetClientRect(window, &client);
		POINT at = { 0, 0 };
		ClientToScreen(window, &at);
		const LONG w = client.right, h = client.bottom;
		HDC screen = GetDC(nullptr);
		HDC memory = CreateCompatibleDC(screen);
		BITMAPINFO info = {};
		info.bmiHeader = { sizeof(BITMAPINFOHEADER), w, -h, 1, 32, BI_RGB, 0, 0, 0, 0, 0 };
		void *bits = nullptr;
		HBITMAP bitmap = CreateDIBSection(screen, &info, DIB_RGB_COLORS, &bits, nullptr, 0);
		HGDIOBJ old = SelectObject(memory, bitmap);
		BitBlt(memory, 0, 0, w, h, screen, at.x, at.y, SRCCOPY);
		GdiFlush();
		FILE *out = nullptr;
		if (fopen_s(&out, file, "wb") == 0 && out)
		{
			const DWORD size = static_cast<DWORD>(w * h * 4);
			BITMAPFILEHEADER head = { 0x4D42, 54 + size, 0, 0, 54 };
			fwrite(&head, sizeof(head), 1, out);
			fwrite(&info.bmiHeader, sizeof(info.bmiHeader), 1, out);
			fwrite(bits, 1, size, out);
			fclose(out);
		}
		SelectObject(memory, old);
		DeleteObject(bitmap);
		DeleteDC(memory);
		ReleaseDC(nullptr, screen);
	}

	bool ok(HRESULT hr, const char *what)
	{
		if (FAILED(hr))
			std::fprintf(stderr, "%s failed (0x%08lx)\n", what, static_cast<unsigned long>(hr));
		return SUCCEEDED(hr);
	}
}

int main(int argc, char **argv)
{
	const int frameLimit = argc > 1 ? std::atoi(argv[1]) : 600;
	// OPTISHADE_TEST_SIZE=<width>x<height>
	char size[32] = {};
	unsigned int w = 0, h = 0;
	if (GetEnvironmentVariableA("OPTISHADE_TEST_SIZE", size, sizeof(size)) && sscanf_s(size, "%ux%u", &w, &h) == 2)
	{
		WIDTH = w;
		HEIGHT = h;
	}

	char counts[32] = {};
	if (GetEnvironmentVariableA("OPTISHADE_TEST_BUFFERS", counts, sizeof(counts)))
		sscanf_s(counts, "%u:%u", &BUFFERS, &LATER_BUFFERS);

	WNDCLASSW wc = {};
	wc.lpfnWndProc = window_proc;
	wc.hInstance = GetModuleHandleW(nullptr);
	wc.lpszClassName = L"OptiShadeFusionTest12";
	wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
	RegisterClassW(&wc);
	RECT rect = { 0, 0, static_cast<LONG>(WIDTH), static_cast<LONG>(HEIGHT) };
	AdjustWindowRect(&rect, WS_OVERLAPPEDWINDOW, FALSE);
	HWND window = CreateWindowW(wc.lpszClassName, L"OptiShade Fusion Engine test (DirectX 12)", WS_OVERLAPPEDWINDOW | WS_VISIBLE,
		CW_USEDEFAULT, CW_USEDEFAULT, rect.right - rect.left, rect.bottom - rect.top, nullptr, nullptr, wc.hInstance, nullptr);

	IDXGIFactory4 *factory = nullptr;
	if (!ok(CreateDXGIFactory2(0, IID_PPV_ARGS(&factory)), "CreateDXGIFactory2"))
		return 2;
	// The NVIDIA card when there is one: the integrated GPU may be listed first.
	IDXGIAdapter1 *adapter = nullptr;
	for (UINT i = 0; factory->EnumAdapters1(i, &adapter) == S_OK; ++i)
	{
		DXGI_ADAPTER_DESC1 desc = {};
		adapter->GetDesc1(&desc);
		if (desc.VendorId == 0x10DE)
			break;
		adapter->Release();
		adapter = nullptr;
	}
	// d3d12.dll is loaded here, not at start, as many games do (it changes who wraps whom).
	const HMODULE d3d12 = LoadLibraryW(L"d3d12.dll");
	const auto createDevice = reinterpret_cast<PFN_D3D12_CREATE_DEVICE>(d3d12 ? GetProcAddress(d3d12, "D3D12CreateDevice") : nullptr);
	if (!createDevice)
		return 2;
	ID3D12Device *device = nullptr;
	if (!ok(createDevice(adapter, D3D_FEATURE_LEVEL_12_0, IID_PPV_ARGS(&device)), "D3D12CreateDevice"))
		return 2;
	// This process's own video memory, for resize-loop.
	IDXGIAdapter3 *memory = nullptr;
	if (adapter)
		adapter->QueryInterface(IID_PPV_ARGS(&memory));
	const bool resizeLoop = argc > 2 && std::strcmp(argv[2], "resize-loop") == 0;
	int resizes = 0;
	ID3D12CommandQueue *queue = nullptr;
	D3D12_COMMAND_QUEUE_DESC queueDesc = {};
	device->CreateCommandQueue(&queueDesc, IID_PPV_ARGS(&queue));

	DXGI_SWAP_CHAIN_DESC1 sd = {};
	sd.Width = WIDTH;
	sd.Height = HEIGHT;
	// OPTISHADE_TEST_HDR=1: a linear HDR picture, brighter than white in places. 2: HDR10.
	char hdrText[4] = {};
	const bool hdr = GetEnvironmentVariableA("OPTISHADE_TEST_HDR", hdrText, sizeof(hdrText)) && hdrText[0] == '1';
	const bool hdr10 = hdrText[0] == '2';
	const DXGI_FORMAT format = hdr ? DXGI_FORMAT_R16G16B16A16_FLOAT : hdr10 ? DXGI_FORMAT_R10G10B10A2_UNORM : DXGI_FORMAT_R8G8B8A8_UNORM;
	sd.Format = format;
	sd.SampleDesc.Count = 1;
	sd.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
	sd.BufferCount = BUFFERS;
	sd.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
	IDXGISwapChain1 *chain1 = nullptr;
	if (!ok(factory->CreateSwapChainForHwnd(queue, window, &sd, nullptr, nullptr, &chain1), "CreateSwapChainForHwnd"))
		return 2;
	IDXGISwapChain3 *chain = nullptr;
	if (!ok(chain1->QueryInterface(IID_PPV_ARGS(&chain)), "IDXGISwapChain3"))
		return 2;

	if (hdr10)
		ok(chain->SetColorSpace1(DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020), "SetColorSpace1");

	ID3D12DescriptorHeap *heap = nullptr;
	D3D12_DESCRIPTOR_HEAP_DESC heapDesc = { D3D12_DESCRIPTOR_HEAP_TYPE_RTV, MAX_BUFFERS, D3D12_DESCRIPTOR_HEAP_FLAG_NONE, 0 };
	device->CreateDescriptorHeap(&heapDesc, IID_PPV_ARGS(&heap));
	const UINT step = device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_RTV);
	ID3D12Resource *buffers[MAX_BUFFERS] = {};
	D3D12_CPU_DESCRIPTOR_HANDLE targets[MAX_BUFFERS] = {};
	ID3D12CommandAllocator *allocators[MAX_BUFFERS] = {};
	UINT64 done[MAX_BUFFERS] = {};
	for (UINT i = 0; i < BUFFERS; ++i)
	{
		chain->GetBuffer(i, IID_PPV_ARGS(&buffers[i]));
		targets[i] = heap->GetCPUDescriptorHandleForHeapStart();
		targets[i].ptr += static_cast<SIZE_T>(i) * step;
		device->CreateRenderTargetView(buffers[i], nullptr, targets[i]);
		device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&allocators[i]));
	}
	ID3D12GraphicsCommandList *list = nullptr;
	device->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, allocators[0], nullptr, IID_PPV_ARGS(&list));
	list->Close();
	ID3D12Fence *fence = nullptr;
	device->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence));
	HANDLE event = CreateEventW(nullptr, FALSE, FALSE, nullptr);
	UINT64 fenceValue = 0;

	SetWindowPos(window, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
	SetForegroundWindow(window);
	char number[16] = {};
	const int load = GetEnvironmentVariableA("OPTISHADE_TEST_LOAD", number, sizeof(number)) ? std::atoi(number) : 0;
	// OPTISHADE_TEST_VSYNC=0: present without waiting for the screen.
	const UINT sync = GetEnvironmentVariableA("OPTISHADE_TEST_VSYNC", number, sizeof(number)) && number[0] == '0' ? 0 : 1;
	const int removeAt = GetEnvironmentVariableA("OPTISHADE_TEST_REMOVE", number, sizeof(number)) ? std::atoi(number) : 0;
	D3D12_CPU_DESCRIPTOR_HANDLE heavy = {};
	if (load > 0)
	{
		D3D12_HEAP_PROPERTIES memory = {};
		memory.Type = D3D12_HEAP_TYPE_DEFAULT;
		D3D12_RESOURCE_DESC desc = {};
		desc.Dimension = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
		desc.Width = 3840;
		desc.Height = 2160;
		desc.DepthOrArraySize = 1;
		desc.MipLevels = 1;
		desc.Format = DXGI_FORMAT_R32G32B32A32_FLOAT;
		desc.SampleDesc.Count = 1;
		desc.Flags = D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET;
		ID3D12Resource *texture = nullptr;
		ID3D12DescriptorHeap *heavyHeap = nullptr;
		D3D12_DESCRIPTOR_HEAP_DESC heavyDesc = { D3D12_DESCRIPTOR_HEAP_TYPE_RTV, 1, D3D12_DESCRIPTOR_HEAP_FLAG_NONE, 0 };
		device->CreateDescriptorHeap(&heavyDesc, IID_PPV_ARGS(&heavyHeap));
		heavy = heavyHeap->GetCPUDescriptorHandleForHeapStart();
		if (!ok(device->CreateCommittedResource(&memory, D3D12_HEAP_FLAG_NONE, &desc, D3D12_RESOURCE_STATE_RENDER_TARGET, nullptr, IID_PPV_ARGS(&texture)), "load texture"))
			return 2;
		device->CreateRenderTargetView(texture, nullptr, heavy);
	}
	// OPTISHADE_TEST_SECOND=1: a second, smaller window with a picture of its own, made through the same factory (a
	// sim's view or instrument window on another display); saved too, as <picture>-second.bmp.
	HWND second = nullptr;
	IDXGISwapChain3 *secondChain = nullptr;
	ID3D12Resource *secondBuffers[2] = {};
	D3D12_CPU_DESCRIPTOR_HANDLE secondTargets[2] = {};
	ID3D12CommandAllocator *secondAllocator = nullptr;
	ID3D12GraphicsCommandList *secondList = nullptr;
	if (GetEnvironmentVariableA("OPTISHADE_TEST_SECOND", nullptr, 0) > 0)
	{
		RECT area = { 0, 0, 640, 400 };
		AdjustWindowRect(&area, WS_OVERLAPPEDWINDOW, FALSE);
		char title[64] = "OptiShade Fusion Engine test: second window";
		GetEnvironmentVariableA("OPTISHADE_TEST_SECOND_TITLE", title, sizeof(title));
		// OPTISHADE_TEST_SECOND_CLASS=AceApp: the class Flight Simulator gives all its windows. With a title holding
		// WINDOW it is one of its views on another display; with another title, a pop-out panel.
		char kind[32] = "STATIC";
		if (GetEnvironmentVariableA("OPTISHADE_TEST_SECOND_CLASS", kind, sizeof(kind)) > 0)
		{
			WNDCLASSA own = {};
			own.lpfnWndProc = DefWindowProcA;
			own.hInstance = GetModuleHandleW(nullptr);
			own.lpszClassName = kind;
			RegisterClassA(&own);
		}
		second = CreateWindowA(kind, title, WS_OVERLAPPEDWINDOW | WS_VISIBLE, 40, 40, area.right - area.left, area.bottom - area.top, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
		DXGI_SWAP_CHAIN_DESC1 sd2 = sd;
		sd2.Width = 640;
		sd2.Height = 400;
		sd2.BufferCount = 2;
		sd2.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
		IDXGISwapChain1 *made = nullptr;
		if (ok(factory->CreateSwapChainForHwnd(queue, second, &sd2, nullptr, nullptr, &made), "second CreateSwapChainForHwnd") && SUCCEEDED(made->QueryInterface(IID_PPV_ARGS(&secondChain))))
		{
			ID3D12DescriptorHeap *secondHeap = nullptr;
			D3D12_DESCRIPTOR_HEAP_DESC secondHeapDesc = { D3D12_DESCRIPTOR_HEAP_TYPE_RTV, 2, D3D12_DESCRIPTOR_HEAP_FLAG_NONE, 0 };
			device->CreateDescriptorHeap(&secondHeapDesc, IID_PPV_ARGS(&secondHeap));
			for (UINT i = 0; i < 2; ++i)
			{
				secondChain->GetBuffer(i, IID_PPV_ARGS(&secondBuffers[i]));
				secondTargets[i] = secondHeap->GetCPUDescriptorHandleForHeapStart();
				secondTargets[i].ptr += static_cast<SIZE_T>(i) * step;
				device->CreateRenderTargetView(secondBuffers[i], nullptr, secondTargets[i]);
			}
			device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&secondAllocator));
			device->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, secondAllocator, nullptr, IID_PPV_ARGS(&secondList));
			secondList->Close();
			std::printf("second window made\n");
		}
	}
	// Over the game's window, so the saved picture is its own.
	if (second)
		SetWindowPos(second, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
	int frame = 0;
	MSG msg = {};
	const ULONGLONG start = GetTickCount64();
	while (msg.message != WM_QUIT)
	{
		while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE))
		{
			TranslateMessage(&msg);
			DispatchMessageW(&msg);
		}
		if ((frame == frameLimit / 2 && argc > 2 && std::strcmp(argv[2], "resize") == 0) || (resizeLoop && frame > 0 && frame % 120 == 0))
		{
			++resizes;
			fence->SetEventOnCompletion(fenceValue, event);
			WaitForSingleObject(event, 2000);
			for (UINT i = 0; i < BUFFERS; ++i)
				buffers[i]->Release();
			BUFFERS = LATER_BUFFERS;
			std::fill(std::begin(done), std::end(done), 0);
			const bool smaller = !resizeLoop || (resizes % 2) == 1;
			ok(chain->ResizeBuffers(BUFFERS, smaller ? WIDTH - 160 : WIDTH, smaller ? HEIGHT - 100 : HEIGHT, format, 0), "ResizeBuffers");
			if (resizeLoop && memory)
			{
				DXGI_QUERY_VIDEO_MEMORY_INFO info = {};
				if (SUCCEEDED(memory->QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &info)))
					std::printf("resize %d: video memory %.1f MB\n", resizes, static_cast<double>(info.CurrentUsage) / (1024.0 * 1024.0));
				std::fflush(stdout);
			}
			for (UINT i = 0; i < BUFFERS; ++i)
			{
				chain->GetBuffer(i, IID_PPV_ARGS(&buffers[i]));
				targets[i] = heap->GetCPUDescriptorHandleForHeapStart();
				targets[i].ptr += static_cast<SIZE_T>(i) * step;
				device->CreateRenderTargetView(buffers[i], nullptr, targets[i]);
				if (!allocators[i])
					device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&allocators[i]));
			}
		}
		// OPTISHADE_TEST_REMOVE=<frame>: the device is lost there, as after a GPU hang (no real hang).
		if (frame == removeAt && removeAt > 0)
		{
			ID3D12Device5 *device5 = nullptr;
			if (SUCCEEDED(device->QueryInterface(IID_PPV_ARGS(&device5))))
				device5->RemoveDevice();
		}
		const UINT index = chain->GetCurrentBackBufferIndex();
		if (fence->GetCompletedValue() < done[index])
		{
			fence->SetEventOnCompletion(done[index], event);
			WaitForSingleObject(event, 2000);
		}
		allocators[index]->Reset();
		list->Reset(allocators[index], nullptr);
		D3D12_RESOURCE_BARRIER barrier = {};
		barrier.Type = D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
		barrier.Transition = { buffers[index], D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, D3D12_RESOURCE_STATE_PRESENT, D3D12_RESOURCE_STATE_RENDER_TARGET };
		list->ResourceBarrier(1, &barrier);
		const float t = static_cast<float>(frame) / 60.0f;
		const float colour[4] = { 0.18f + 0.1f * std::sin(t), 0.32f, 0.45f + 0.1f * std::cos(t * 0.7f), 1.0f };
		list->ClearRenderTargetView(targets[index], colour, 0, nullptr);
		// A block that moves, so there is something to generate between.
		// OPTISHADE_TEST_LOAD: extra full-size clears per frame, to keep the GPU busy as a game does.
		for (int i = 0; i < load; ++i)
		{
			const float shade[4] = { 0.2f + 0.001f * static_cast<float>(i % 100), 0.3f, 0.4f, 1.0f };
			list->ClearRenderTargetView(heavy, shade, 0, nullptr);
		}
		const LONG x = static_cast<LONG>(static_cast<UINT>(frame * 6) % (WIDTH - 200));
		const D3D12_RECT block = { x, 300, x + 200, 500 };
		const float bright[4] = { hdr ? 9.0f : 0.9f, hdr ? 7.0f : 0.7f, hdr ? 2.0f : 0.2f, 1.0f };
		list->ClearRenderTargetView(targets[index], bright, 1, &block);
		std::swap(barrier.Transition.StateBefore, barrier.Transition.StateAfter);
		list->ResourceBarrier(1, &barrier);
		list->Close();
		ID3D12CommandList *lists[] = { list };
		queue->ExecuteCommandLists(1, lists);
		if (const HRESULT presented = chain->Present(sync, 0); FAILED(presented))
		{
			std::printf("frame %d: present failed 0x%08lx, device 0x%08lx\n", frame, static_cast<unsigned long>(presented), static_cast<unsigned long>(device->GetDeviceRemovedReason()));
			return 3;
		}
		queue->Signal(fence, ++fenceValue);
		done[index] = fenceValue;
		if (secondChain)
		{
			// Simple and slow: the GPU finishes the last one first.
			fence->SetEventOnCompletion(fenceValue, event);
			WaitForSingleObject(event, 2000);
			const UINT at = secondChain->GetCurrentBackBufferIndex();
			secondAllocator->Reset();
			secondList->Reset(secondAllocator, nullptr);
			D3D12_RESOURCE_BARRIER b2 = {};
			b2.Type = D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
			b2.Transition = { secondBuffers[at], D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, D3D12_RESOURCE_STATE_PRESENT, D3D12_RESOURCE_STATE_RENDER_TARGET };
			secondList->ResourceBarrier(1, &b2);
			const float other[4] = { 0.25f, 0.4f, 0.3f, 1.0f };
			secondList->ClearRenderTargetView(secondTargets[at], other, 0, nullptr);
			std::swap(b2.Transition.StateBefore, b2.Transition.StateAfter);
			secondList->ResourceBarrier(1, &b2);
			secondList->Close();
			ID3D12CommandList *secondLists[] = { secondList };
			queue->ExecuteCommandLists(1, secondLists);
			secondChain->Present(0, 0);
			queue->Signal(fence, ++fenceValue);
			done[index] = fenceValue;
		}
		if (++frame == frameLimit - 5 && argc > 3)
		{
			save_screen(window, argv[3]);
			if (second)
				save_screen(second, (std::string(argv[3]) + "-second.bmp").c_str());
		}
		if (frame == frameLimit)
		{
			std::printf("%d frames in %.1f s\n", frame, static_cast<double>(GetTickCount64() - start) / 1000.0);
			DestroyWindow(window);
		}
	}
	fence->SetEventOnCompletion(fenceValue, event);
	WaitForSingleObject(event, 2000);
	return frame >= frameLimit ? 0 : 1;
}
