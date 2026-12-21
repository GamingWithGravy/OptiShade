// Developer-only: a plain DirectX 11 window for checking OptiShade's menu inside
// Fusion Engine without a game. Fusion Engine sits beside it as dxgi.dll, as in a
// real install. The window draws a moving gradient, and after a set number of
// frames saves what it presented (with whatever Fusion Engine drew on top) as a
// PNG and exits. Never shipped.
//
//   OptiShadeFusionTest.exe <frames> <output.png> [dll to load first]
#include <Windows.h>
#include <d3d11.h>
#include <dxgi.h>
#define DIRECTINPUT_VERSION 0x0800
#include <dinput.h>
#include <string>
#include <cmath>
#include <cstdio>
#include <algorithm>
#include <cstdlib>
#include <cstring>
#include <vector>

#pragma comment(lib, "d3d11.lib")
#pragma comment(lib, "dxguid.lib")
#pragma comment(lib, "dinput8.lib")

namespace
{
	constexpr UINT WIDTH = 1280, HEIGHT = 800;

	// OPTISHADE_TEST_STICK=<frame>: the game controllers, keyboard and mouse as a game opened there reads them, printed as they change
	std::vector<IDirectInputDevice8W *> controllers;
	IDirectInput8W *input = nullptr;
	BOOL CALLBACK found(const DIDEVICEINSTANCEW *instance, void *)
	{
		IDirectInputDevice8W *device = nullptr;
		if (SUCCEEDED(input->CreateDevice(instance->guidInstance, &device, nullptr)))
		{
			const DWORD kind = GET_DIDEVICE_TYPE(instance->dwDevType);
			device->SetDataFormat(kind == DI8DEVTYPE_KEYBOARD ? &c_dfDIKeyboard : kind == DI8DEVTYPE_MOUSE ? &c_dfDIMouse2 : &c_dfDIJoystick2);
			device->SetCooperativeLevel(GetForegroundWindow(), DISCL_NONEXCLUSIVE | DISCL_BACKGROUND);
			device->Acquire();
			std::printf("controller %u: %ls (type %02lx)\n", static_cast<unsigned int>(controllers.size()), instance->tszInstanceName, kind);
			controllers.push_back(device);
		}
		return DIENUM_CONTINUE;
	}
	void open_controllers()
	{
		const HMODULE library = LoadLibraryW(L"dinput8.dll");
		using Create = HRESULT(WINAPI *)(HINSTANCE, DWORD, REFIID, LPVOID *, LPUNKNOWN);
		const auto create = reinterpret_cast<Create>(library ? GetProcAddress(library, "DirectInput8Create") : nullptr);
		if (!create || FAILED(create(GetModuleHandleW(nullptr), DIRECTINPUT_VERSION, IID_IDirectInput8W, reinterpret_cast<void **>(&input), nullptr)))
			return;
		input->EnumDevices(DI8DEVCLASS_ALL, found, nullptr, DIEDFL_ATTACHEDONLY);
	}
	void read_controllers(int frame)
	{
		static std::vector<std::vector<BYTE>> last;
		last.resize(controllers.size());
		for (size_t i = 0; i < controllers.size(); ++i)
		{
			DIDEVCAPS caps = { sizeof(caps) };
			controllers[i]->GetCapabilities(&caps);
			const DWORD kind = GET_DIDEVICE_TYPE(caps.dwDevType);
			std::vector<BYTE> state(kind == DI8DEVTYPE_KEYBOARD ? 256 : kind == DI8DEVTYPE_MOUSE ? sizeof(DIMOUSESTATE2) : sizeof(DIJOYSTATE2));
			controllers[i]->Poll();
			const HRESULT result = controllers[i]->GetDeviceState(static_cast<DWORD>(state.size()), state.data());
			if (state == last[i])
				continue;
			last[i] = state;
			const auto &stick = *reinterpret_cast<const DIJOYSTATE2 *>(state.data());
			if (kind != DI8DEVTYPE_KEYBOARD && kind != DI8DEVTYPE_MOUSE)
				std::printf("frame %d, controller %u: %08lx x %ld y %ld z %ld rx %ld ry %ld rz %ld slider %ld %ld\n", frame, static_cast<unsigned int>(i), result, stick.lX, stick.lY, stick.lZ, stick.lRx, stick.lRy, stick.lRz, stick.rglSlider[0], stick.rglSlider[1]);
		}
	}

	LRESULT CALLBACK window_proc(HWND window, UINT message, WPARAM wparam, LPARAM lparam)
	{
		if (message == WM_DESTROY)
		{
			PostQuitMessage(0);
			return 0;
		}
		return DefWindowProcW(window, message, wparam, lparam);
	}

	bool save_png(ID3D11Device *device, ID3D11DeviceContext *context, ID3D11Texture2D *backBuffer, const char *file)
	{
		D3D11_TEXTURE2D_DESC desc = {};
		backBuffer->GetDesc(&desc);
		desc.Usage = D3D11_USAGE_STAGING;
		desc.BindFlags = 0;
		desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
		desc.MiscFlags = 0;
		ID3D11Texture2D *staging = nullptr;
		if (FAILED(device->CreateTexture2D(&desc, nullptr, &staging)))
			return false;
		context->CopyResource(staging, backBuffer);
		D3D11_MAPPED_SUBRESOURCE mapped = {};
		if (FAILED(context->Map(staging, 0, D3D11_MAP_READ, 0, &mapped)))
		{
			staging->Release();
			return false;
		}
		const UINT w = desc.Width, h = desc.Height;
		// PNG rows: filter byte 0, then RGB.
		std::vector<unsigned char> raw;
		raw.reserve(static_cast<size_t>(h) * (w * 3 + 1));
		for (UINT y = 0; y < h; ++y)
		{
			const unsigned char *row = static_cast<const unsigned char *>(mapped.pData) + static_cast<size_t>(y) * mapped.RowPitch;
			raw.push_back(0);
			for (UINT x = 0; x < w; ++x)
				raw.insert(raw.end(), { row[x * 4 + 0], row[x * 4 + 1], row[x * 4 + 2] });
		}
		context->Unmap(staging, 0);
		staging->Release();

		// zlib stream of stored (uncompressed) deflate blocks.
		std::vector<unsigned char> z = { 0x78, 0x01 };
		unsigned int a = 1, b = 0;
		for (unsigned char v : raw) { a = (a + v) % 65521; b = (b + a) % 65521; }
		for (size_t pos = 0; pos < raw.size(); pos += 65535)
		{
			const size_t n = std::min<size_t>(65535, raw.size() - pos);
			z.push_back(pos + n == raw.size() ? 1 : 0);
			z.insert(z.end(), { static_cast<unsigned char>(n), static_cast<unsigned char>(n >> 8), static_cast<unsigned char>(~n), static_cast<unsigned char>(~n >> 8) });
			z.insert(z.end(), raw.begin() + pos, raw.begin() + pos + n);
		}
		const unsigned int adler = (b << 16) | a;
		z.insert(z.end(), { static_cast<unsigned char>(adler >> 24), static_cast<unsigned char>(adler >> 16), static_cast<unsigned char>(adler >> 8), static_cast<unsigned char>(adler) });

		FILE *f = nullptr;
		if (fopen_s(&f, file, "wb") != 0 || !f)
			return false;
		auto be32 = [](unsigned int v, unsigned char *o) { o[0] = static_cast<unsigned char>(v >> 24); o[1] = static_cast<unsigned char>(v >> 16); o[2] = static_cast<unsigned char>(v >> 8); o[3] = static_cast<unsigned char>(v); };
		auto chunk = [&](const char *type, const unsigned char *data, size_t size) {
			unsigned char head[8];
			be32(static_cast<unsigned int>(size), head);
			std::memcpy(head + 4, type, 4);
			fwrite(head, 1, 8, f);
			if (size)
				fwrite(data, 1, size, f);
			unsigned int crc = 0xFFFFFFFFu;
			auto feed = [&](const unsigned char *p, size_t n) {
				for (size_t i = 0; i < n; ++i)
				{
					crc ^= p[i];
					for (int k = 0; k < 8; ++k)
						crc = (crc >> 1) ^ (0xEDB88320u & (0u - (crc & 1u)));
				}
			};
			feed(head + 4, 4);
			feed(data, size);
			unsigned char tail[4];
			be32(crc ^ 0xFFFFFFFFu, tail);
			fwrite(tail, 1, 4, f);
		};
		const unsigned char signature[8] = { 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A };
		fwrite(signature, 1, 8, f);
		unsigned char ihdr[13] = {};
		be32(w, ihdr);
		be32(h, ihdr + 4);
		ihdr[8] = 8; // bit depth
		ihdr[9] = 2; // RGB
		chunk("IHDR", ihdr, sizeof(ihdr));
		chunk("IDAT", z.data(), z.size());
		chunk("IEND", nullptr, 0);
		fclose(f);
		return true;
	}
}

int main(int argc, char **argv)
{
	const int frameLimit = argc > 1 ? std::atoi(argv[1]) : 240;
	const char *output = argc > 2 ? argv[2] : "fusion-test.png";
	// A DLL another program would have loaded into the game (checks how Fusion Engine reacts to it).
	if (argc > 3 && LoadLibraryA(argv[3]) == nullptr)
	{
		std::printf("couldn't load %s\n", argv[3]);
		return 1;
	}

	WNDCLASSW wc = {};
	wc.lpfnWndProc = window_proc;
	wc.hInstance = GetModuleHandleW(nullptr);
	wc.lpszClassName = L"OptiShadeFusionTest";
	wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
	RegisterClassW(&wc);
	RECT rect = { 0, 0, static_cast<LONG>(WIDTH), static_cast<LONG>(HEIGHT) };
	AdjustWindowRect(&rect, WS_OVERLAPPEDWINDOW, FALSE);
	HWND window = CreateWindowW(wc.lpszClassName, L"OptiShade Fusion Engine test", WS_OVERLAPPEDWINDOW | WS_VISIBLE,
		CW_USEDEFAULT, CW_USEDEFAULT, rect.right - rect.left, rect.bottom - rect.top, nullptr, nullptr, wc.hInstance, nullptr);

	// Blt-model swap chain: the back buffer keeps its contents after Present, so the
	// presented picture (with Fusion Engine's drawing) can be read back afterwards.
	DXGI_SWAP_CHAIN_DESC sd = {};
	sd.BufferCount = 1;
	sd.BufferDesc.Width = WIDTH;
	sd.BufferDesc.Height = HEIGHT;
	sd.BufferDesc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
	sd.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
	sd.OutputWindow = window;
	sd.SampleDesc.Count = 1;
	sd.Windowed = TRUE;
	sd.SwapEffect = DXGI_SWAP_EFFECT_SEQUENTIAL;

	ID3D11Device *device = nullptr;
	ID3D11DeviceContext *context = nullptr;
	IDXGISwapChain *swapChain = nullptr;
	const HRESULT hr = D3D11CreateDeviceAndSwapChain(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, nullptr, 0, D3D11_SDK_VERSION,
		&sd, &swapChain, &device, nullptr, &context);
	if (FAILED(hr))
	{
		std::fprintf(stderr, "Couldn't create the DirectX 11 device (0x%08lx)\n", static_cast<unsigned long>(hr));
		return 2;
	}
	ID3D11Texture2D *backBuffer = nullptr;
	swapChain->GetBuffer(0, __uuidof(ID3D11Texture2D), reinterpret_cast<void **>(&backBuffer));
	ID3D11RenderTargetView *target = nullptr;
	device->CreateRenderTargetView(backBuffer, nullptr, &target);

	// OPTISHADE_TEST_SECOND=1: a second, smaller window of the game with a picture of its own (a sim's window moved to
	// another display), drawn and saved too as <output>-second.png.
	HWND second = nullptr;
	IDXGISwapChain *secondChain = nullptr;
	ID3D11Texture2D *secondBuffer = nullptr;
	ID3D11RenderTargetView *secondTarget = nullptr;
	if (GetEnvironmentVariableA("OPTISHADE_TEST_SECOND", nullptr, 0) > 0)
	{
		RECT area = { 0, 0, 640, 400 };
		AdjustWindowRect(&area, WS_OVERLAPPEDWINDOW, FALSE);
		second = CreateWindowW(wc.lpszClassName, L"OptiShade Fusion Engine test: second window", WS_OVERLAPPEDWINDOW | WS_VISIBLE,
			CW_USEDEFAULT, CW_USEDEFAULT, area.right - area.left, area.bottom - area.top, nullptr, nullptr, wc.hInstance, nullptr);
		IDXGIDevice *dxgiDevice = nullptr;
		IDXGIAdapter *adapter = nullptr;
		IDXGIFactory *factory = nullptr;
		if (SUCCEEDED(device->QueryInterface(__uuidof(IDXGIDevice), reinterpret_cast<void **>(&dxgiDevice))) && SUCCEEDED(dxgiDevice->GetAdapter(&adapter)) &&
			SUCCEEDED(adapter->GetParent(__uuidof(IDXGIFactory), reinterpret_cast<void **>(&factory))))
		{
			DXGI_SWAP_CHAIN_DESC sd2 = sd;
			sd2.BufferDesc.Width = 640;
			sd2.BufferDesc.Height = 400;
			sd2.OutputWindow = second;
			if (SUCCEEDED(factory->CreateSwapChain(device, &sd2, &secondChain)))
			{
				secondChain->GetBuffer(0, __uuidof(ID3D11Texture2D), reinterpret_cast<void **>(&secondBuffer));
				device->CreateRenderTargetView(secondBuffer, nullptr, &secondTarget);
				std::printf("second window made\n");
			}
		}
		if (factory) factory->Release();
		if (adapter) adapter->Release();
		if (dxgiDevice) dxgiDevice->Release();
	}

	int frame = 0;
	bool saved = false;
	char sticks[8] = {};
	const int stickFrame = GetEnvironmentVariableA("OPTISHADE_TEST_STICK", sticks, sizeof(sticks)) ? std::atoi(sticks) : -1;
	MSG msg = {};
	while (msg.message != WM_QUIT)
	{
		while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE))
		{
			TranslateMessage(&msg);
			DispatchMessageW(&msg);
		}
		const float t = static_cast<float>(frame) / 60.0f;
		const float colour[4] = { 0.18f + 0.1f * std::sin(t), 0.32f, 0.45f + 0.1f * std::cos(t * 0.7f), 1.0f };
		context->OMSetRenderTargets(1, &target, nullptr);
		context->ClearRenderTargetView(target, colour);
		swapChain->Present(1, 0);
		if (secondChain)
		{
			const float other[4] = { 0.25f, 0.4f, 0.3f, 1.0f };
			context->OMSetRenderTargets(1, &secondTarget, nullptr);
			context->ClearRenderTargetView(secondTarget, other);
			secondChain->Present(0, 0);
		}
		// As games do: the library from the start, the devices later
		if (frame == 1 && stickFrame >= 0)
			LoadLibraryW(L"dinput8.dll");
		if (frame == stickFrame)
			open_controllers();
		if (!controllers.empty())
			read_controllers(frame);
		if (++frame >= frameLimit && !saved)
		{
			saved = save_png(device, context, backBuffer, output);
			std::printf(saved ? "saved %s\n" : "couldn't save %s\n", output);
			if (secondBuffer)
			{
				const std::string name = std::string(output) + "-second.png";
				std::printf(save_png(device, context, secondBuffer, name.c_str()) ? "saved %s\n" : "couldn't save %s\n", name.c_str());
				DestroyWindow(second);
			}
			DestroyWindow(window);
		}
	}
	target->Release();
	backBuffer->Release();
	swapChain->Release();
	context->Release();
	device->Release();
	return saved ? 0 : 1;
}
