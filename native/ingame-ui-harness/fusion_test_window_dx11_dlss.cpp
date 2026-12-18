// Developer-only: a DirectX 11 window that upscales its picture with DLSS the way a game does, for checking neural
// rendering in DirectX 11 games. Fusion Engine sits beside it as dxgi.dll and answers the DLSS calls.
// Never shipped.
//
//   OptiShadeFusionTest11.exe <frames> [screen.bmp]   (the last frame's DLSS output, before the menu)
// OPTISHADE_TEST_SIZE=<width>x<height>, OPTISHADE_TEST_SCALE=<percent rendered, default 67>
// OPTISHADE_TEST_PICTURE=<picture file> is the scene instead: it moves sideways OPTISHADE_TEST_PAN pixels a frame (default 4,
// rendered size), with discs nearer that move three times as fast, and the motion says exactly that.
// OPTISHADE_TEST_SAVE=<frame>:<count>: those frames are saved as <screen.bmp>.<number>.bmp
// OPTISHADE_TEST_LOAD=<n>: the scene costs about that many times as much, so the game has a cost of its own
// OPTISHADE_TEST_TAA=1 (with a picture): a game without DLSS. It smooths its own picture over time (jitter, history,
// motion) at the window's size and has a real depth buffer; DLSS is never started.
// OPTISHADE_TEST_SWITCH=<seconds>:<taa or dlss>,...: the anti-aliasing is changed there, as in a game's settings (with
// OPTISHADE_TEST_TAA=1 it starts with TAA). Going to TAA lets DLSS go; OPTISHADE_TEST_KEEP=1 only stops using it,
// OPTISHADE_TEST_SHUT=1 closes NVIDIA's interface as well.
// OPTISHADE_TEST_SHOT=<frame>:<file.bmp>: what is on the screen there at that frame (the window has to be in front)
// OPTISHADE_TEST_DARK=<light, 1 as the picture is>: that much light (0.03 is night), with a few lamps
// OPTISHADE_TEST_HDR=1: the game's picture is linear HDR, as games hand it to DLSS; saved frames are shown as SDR
// OPTISHADE_TEST_FPS=<n>: no more frames a second than that
// OPTISHADE_TEST_POPOUTS=<n>: that many small windows of their own (638x640, as a flight sim's instrument pop-outs),
//   each with its own swap chain, shown after every frame of the main one
// OPTISHADE_TEST_SECONDS=<n>: ends after that long
// OPTISHADE_TEST_TIMES=1: frame times are printed, every second frame apart
// OPTISHADE_TEST_KEY=<frame>:<virtual key>: that key is pressed at that frame (only while this window is in front),
// and once more at OPTISHADE_TEST_KEY_AGAIN=<frame>
#include <Windows.h>
#include <d3d11_1.h>
#include <dxgi1_4.h>
#include <dbghelp.h>
#include <d3dcompiler.h>
#include <wincodec.h>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include <nvsdk_ngx.h>
#include <nvsdk_ngx_defs.h>
#include <nvsdk_ngx_params.h>

#pragma comment(lib, "dbghelp.lib")
#pragma comment(lib, "dxgi.lib")
#pragma comment(lib, "d3d11.lib")
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "gdi32.lib")
#pragma comment(lib, "d3dcompiler.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "windowscodecs.lib")

namespace
{
	UINT WIDTH = 1920, HEIGHT = 1080;

	LRESULT CALLBACK window_proc(HWND window, UINT message, WPARAM wparam, LPARAM lparam)
	{
		if (message == WM_DESTROY)
		{
			PostQuitMessage(0);
			return 0;
		}
		return DefWindowProcW(window, message, wparam, lparam);
	}

	LONG WINAPI save_dump(EXCEPTION_POINTERS *error)
	{
		HANDLE file = CreateFileW(L"crash.dmp", GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, 0, nullptr);
		MINIDUMP_EXCEPTION_INFORMATION info = { GetCurrentThreadId(), error, FALSE };
		MiniDumpWriteDump(GetCurrentProcess(), GetCurrentProcessId(), file, static_cast<MINIDUMP_TYPE>(MiniDumpNormal | MiniDumpWithIndirectlyReferencedMemory), &info, nullptr, nullptr);
		CloseHandle(file);
		return EXCEPTION_EXECUTE_HANDLER;
	}

	bool ok(HRESULT hr, const char *what)
	{
		if (FAILED(hr))
			std::fprintf(stderr, "%s failed (0x%08lx)\n", what, static_cast<unsigned long>(hr));
		return SUCCEEDED(hr);
	}

	ID3D11Texture2D *texture(ID3D11Device *device, UINT w, UINT h, DXGI_FORMAT format, UINT bind)
	{
		D3D11_TEXTURE2D_DESC desc = {};
		desc.Width = w;
		desc.Height = h;
		desc.MipLevels = desc.ArraySize = 1;
		desc.Format = format;
		desc.SampleDesc.Count = 1;
		desc.BindFlags = bind;
		ID3D11Texture2D *result = nullptr;
		ok(device->CreateTexture2D(&desc, nullptr, &result), "CreateTexture2D");
		return result;
	}

	void save(ID3D11Device *device, ID3D11DeviceContext *context, ID3D11Texture2D *source, const char *file)
	{
		D3D11_TEXTURE2D_DESC desc = {};
		source->GetDesc(&desc);
		desc.Usage = D3D11_USAGE_STAGING;
		desc.BindFlags = 0;
		desc.MiscFlags = 0;
		desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
		ID3D11Texture2D *staging = nullptr;
		if (!ok(device->CreateTexture2D(&desc, nullptr, &staging), "staging"))
			return;
		context->CopyResource(staging, source);
		D3D11_MAPPED_SUBRESOURCE mapped = {};
		if (ok(context->Map(staging, 0, D3D11_MAP_READ, 0, &mapped), "Map"))
		{
			FILE *out = nullptr;
			if (fopen_s(&out, file, "wb") == 0 && out)
			{
				BITMAPINFOHEADER info = { sizeof(BITMAPINFOHEADER), static_cast<LONG>(desc.Width), -static_cast<LONG>(desc.Height), 1, 32, BI_RGB, 0, 0, 0, 0, 0 };
				BITMAPFILEHEADER head = { 0x4D42, 54 + desc.Width * desc.Height * 4, 0, 0, 54 };
				fwrite(&head, sizeof(head), 1, out);
				fwrite(&info, sizeof(info), 1, out);
				const bool half = desc.Format == DXGI_FORMAT_R16G16B16A16_FLOAT;
				std::vector<unsigned char> row(desc.Width * 4);
				for (UINT y = 0; y < desc.Height; ++y)
				{
					const auto line = static_cast<const unsigned char *>(mapped.pData) + y * mapped.RowPitch;
					for (UINT x = 0; half && x < desc.Width; ++x)
					{
						const auto pixel = reinterpret_cast<const unsigned short *>(line) + x * 4;
						for (int i = 0; i < 3; ++i)
						{
							const unsigned short h = pixel[2 - i];
							const int e = (h >> 10) & 31;
							float v = (h & 0x8000) ? 0.0f : e == 0 ? (h & 1023) / 16777216.0f : std::ldexp(1.0f + (h & 1023) / 1024.0f, e - 15);
							row[x * 4 + i] = static_cast<unsigned char>(std::pow(v > 1.0f ? 1.0f : v, 1 / 2.2f) * 255.0f + 0.5f);
						}
						row[x * 4 + 3] = 255;
					}
					for (UINT x = 0; !half && x < desc.Width; ++x)
					{
						row[x * 4] = line[x * 4 + 2];
						row[x * 4 + 1] = line[x * 4 + 1];
						row[x * 4 + 2] = line[x * 4];
						row[x * 4 + 3] = 255;
					}
					fwrite(row.data(), 1, row.size(), out);
				}
				fclose(out);
			}
			context->Unmap(staging, 0);
		}
		staging->Release();
	}

	const char *const SCENE = R"(
cbuffer Scene : register(b0) { float2 size; float pan; float frame; float load; float light; float hdr; float taa; };
Texture2D now : register(t1);
Texture2D before : register(t2);
Texture2D moved : register(t3);
Texture2D picture : register(t0);
SamplerState mirrored : register(s0);
void vs(uint id : SV_VertexID, out float4 p : SV_Position) { p = float4(id == 1 ? 3.0 : -1.0, id == 2 ? -3.0 : 1.0, 0, 1); }
struct Out { float4 color : SV_Target0; float depth : SV_Target1; float2 motion : SV_Target2; };
float halton(float i, float b) { float f = 1, r = 0; [unroll(8)] for (int k = 0; k < 8 && i > 0; ++k) { f /= b; r += f * fmod(i, b); i = floor(i / b); } return r; }
float4 smoothed(float4 p : SV_Position) : SV_Target
{
	const int2 q = int2(p.xy);
	float3 c = now.Load(int3(q, 0)).rgb, low = c, high = c;
	[unroll] for (int y = -1; y <= 1; ++y)
		[unroll] for (int x = -1; x <= 1; ++x)
		{
			const float3 n = now.Load(int3(clamp(q + int2(x, y), int2(0, 0), int2(size) - 1), 0)).rgb;
			low = min(low, n);
			high = max(high, n);
		}
	const float2 from = (p.xy + moved.Load(int3(q, 0)).xy) / size;
	const float3 h = before.SampleLevel(mirrored, from, 0).rgb;
	const bool inside = all(from > 0) && all(from < 1) && frame > 0.5;
	return float4(inside ? lerp(clamp(h, low, high), c, 0.1) : c, 1);
}
Out ps(float4 p0 : SV_Position, out float z : SV_Depth)
{
	Out o;
	float4 p = p0;
	if (taa > 0.5)
		p.xy += float2(halton(fmod(frame, 8) + 1, 2), halton(fmod(frame, 8) + 1, 3)) - 0.5;
	float speed = pan; // everything goes left by this much
	float2 at = p.xy + float2(speed * frame, 0);
	float3 shade = 1;
	o.depth = 0.01;
	const float nearer = pan * 3.0, spacing = size.x * 0.31;
	const float2 n = p.xy + float2(nearer * frame, 0);
	const float cell = floor(n.x / spacing);
	const float2 middle = float2((cell + 0.5) * spacing, size.y * (0.3 + 0.4 * frac(cell * 0.618)));
	if (length(n - middle) < size.y * 0.11)
	{
		speed = nearer;
		at = n * 1.7;
		shade = float3(1.1, 0.95, 0.8);
		o.depth = 0.2;
	}
	float3 sum = picture.SampleLevel(mirrored, at / size, 0).rgb;
	for (float i = 1; i < load; ++i)
		sum += (picture.SampleLevel(mirrored, at / size + sum.xy + i, 0).rgb) * 1e-7;
	float3 lit = pow(max(sum * shade, 0), 2.2) * light;
	if (light < 0.99)
	{
		// Lamps that stand still in the scene
		const float2 cellSize = size * float2(0.23, 0.37);
		const float2 w = p.xy + float2(pan * frame, 0);
		const float2 cellAt = floor(w / cellSize);
		const float2 lamp = (cellAt + float2(0.5, 0.3 + 0.4 * frac(cellAt.x * 0.618 + cellAt.y * 0.37))) * cellSize;
		const float away = length(w - lamp) / size.y;
		const float3 tint = frac(cellAt.x * 0.618) < 0.5 ? float3(1, 0.75, 0.45) : float3(0.55, 0.75, 1);
		lit += tint * (away < 0.006 ? 3.0 : 0.0);
		lit += pow(max(sum * shade, 0), 2.2) * tint * 0.35 * exp(-away * 18.0);
	}
	o.color = float4(hdr > 0.5 ? lit : pow(saturate(lit), 1 / 2.2), 1);
	o.motion = float2(speed, 0);
	z = o.depth;
	return o;
}
)";

	ID3D11ShaderResourceView *load_picture(ID3D11Device *device, const char *file)
	{
		(void)CoInitializeEx(nullptr, COINIT_MULTITHREADED);
		IWICImagingFactory *factory = nullptr;
		IWICBitmapDecoder *decoder = nullptr;
		IWICBitmapFrameDecode *frame = nullptr;
		IWICFormatConverter *converter = nullptr;
		wchar_t path[MAX_PATH] = {};
		MultiByteToWideChar(CP_ACP, 0, file, -1, path, MAX_PATH);
		if (!ok(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory)), "WIC") ||
			!ok(factory->CreateDecoderFromFilename(path, nullptr, GENERIC_READ, WICDecodeMetadataCacheOnDemand, &decoder), "the picture") ||
			!ok(decoder->GetFrame(0, &frame), "GetFrame") || !ok(factory->CreateFormatConverter(&converter), "converter") ||
			!ok(converter->Initialize(frame, GUID_WICPixelFormat32bppRGBA, WICBitmapDitherTypeNone, nullptr, 0, WICBitmapPaletteTypeCustom), "convert"))
			return nullptr;
		UINT w = 0, h = 0;
		converter->GetSize(&w, &h);
		std::vector<BYTE> pixels(size_t(w) * h * 4);
		converter->CopyPixels(nullptr, w * 4, static_cast<UINT>(pixels.size()), pixels.data());
		D3D11_TEXTURE2D_DESC desc = { w, h, 1, 1, DXGI_FORMAT_R8G8B8A8_UNORM, { 1, 0 }, D3D11_USAGE_IMMUTABLE, D3D11_BIND_SHADER_RESOURCE, 0, 0 };
		D3D11_SUBRESOURCE_DATA data = { pixels.data(), w * 4, 0 };
		ID3D11Texture2D *result = nullptr;
		ID3D11ShaderResourceView *view = nullptr;
		if (ok(device->CreateTexture2D(&desc, &data, &result), "picture texture"))
			device->CreateShaderResourceView(result, nullptr, &view);
		return view;
	}

	template <typename T> T find(HMODULE module, const char *name)
	{
		const auto result = reinterpret_cast<T>(GetProcAddress(module, name));
		if (result == nullptr)
			std::fprintf(stderr, "%s isn't there\n", name);
		return result;
	}
}

int main(int argc, char **argv)
{
	SetUnhandledExceptionFilter(save_dump);
	const int frameLimit = argc > 1 ? std::atoi(argv[1]) : 600;
	char text[32] = {};
	unsigned int w = 0, h = 0;
	if (GetEnvironmentVariableA("OPTISHADE_TEST_SIZE", text, sizeof(text)) && sscanf_s(text, "%ux%u", &w, &h) == 2)
	{
		WIDTH = w;
		HEIGHT = h;
	}
	const UINT scale = GetEnvironmentVariableA("OPTISHADE_TEST_SCALE", text, sizeof(text)) ? std::atoi(text) : 67;
	const UINT renderW = scale >= 100 ? WIDTH : (WIDTH * scale / 100) & ~1u, renderH = scale >= 100 ? HEIGHT : (HEIGHT * scale / 100) & ~1u;

	WNDCLASSW wc = {};
	wc.lpfnWndProc = window_proc;
	wc.hInstance = GetModuleHandleW(nullptr);
	wc.lpszClassName = L"OptiShadeFusionTest11";
	wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
	RegisterClassW(&wc);
	RECT rect = { 0, 0, static_cast<LONG>(WIDTH), static_cast<LONG>(HEIGHT) };
	AdjustWindowRect(&rect, WS_OVERLAPPEDWINDOW, FALSE);
	HWND window = CreateWindowW(wc.lpszClassName, L"OptiShade Fusion Engine test (DirectX 11, DLSS)", WS_OVERLAPPEDWINDOW | WS_VISIBLE,
		CW_USEDEFAULT, CW_USEDEFAULT, rect.right - rect.left, rect.bottom - rect.top, nullptr, nullptr, wc.hInstance, nullptr);

	IDXGIFactory2 *factory = nullptr;
	if (!ok(CreateDXGIFactory2(0, IID_PPV_ARGS(&factory)), "CreateDXGIFactory2"))
		return 2;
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
	ID3D11Device *device = nullptr;
	ID3D11DeviceContext *context = nullptr;
	const D3D_FEATURE_LEVEL level = D3D_FEATURE_LEVEL_11_1;
	if (!ok(D3D11CreateDevice(adapter, adapter ? D3D_DRIVER_TYPE_UNKNOWN : D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, &level, 1, D3D11_SDK_VERSION, &device, nullptr, &context), "D3D11CreateDevice"))
		return 2;
	ID3D11DeviceContext1 *context1 = nullptr;
	context->QueryInterface(IID_PPV_ARGS(&context1));

	DXGI_SWAP_CHAIN_DESC1 scd = {};
	scd.Width = WIDTH;
	scd.Height = HEIGHT;
	scd.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
	scd.SampleDesc.Count = 1;
	scd.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
	scd.BufferCount = 2;
	scd.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
	IDXGISwapChain1 *swapchain = nullptr;
	// OPTISHADE_TEST_LEGACY=1: made as DCS makes it
	if (GetEnvironmentVariableA("OPTISHADE_TEST_LEGACY", text, sizeof(text)))
	{
		DXGI_SWAP_CHAIN_DESC old = {};
		old.BufferDesc.Width = WIDTH;
		old.BufferDesc.Height = HEIGHT;
		old.BufferDesc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
		old.SampleDesc.Count = 1;
		old.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
		old.BufferCount = 3;
		old.OutputWindow = window;
		old.Windowed = TRUE;
		old.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
		old.Flags = DXGI_SWAP_CHAIN_FLAG_ALLOW_TEARING;
		IDXGISwapChain *plain = nullptr;
		if (!ok(factory->CreateSwapChain(device, &old, &plain), "CreateSwapChain") || !ok(plain->QueryInterface(IID_PPV_ARGS(&swapchain)), "IDXGISwapChain1"))
			return 2;
		plain->Release();
	}
	else if (!ok(factory->CreateSwapChainForHwnd(device, window, &scd, nullptr, nullptr, &swapchain), "CreateSwapChainForHwnd"))
		return 2;

	struct Popout { HWND window = nullptr; IDXGISwapChain1 *swapchain = nullptr; };
	std::vector<Popout> popouts;
	for (int i = 0, count = GetEnvironmentVariableA("OPTISHADE_TEST_POPOUTS", text, sizeof(text)) ? std::atoi(text) : 0; i < count && i < 8; ++i)
	{
		RECT box = { 0, 0, 638, 640 };
		AdjustWindowRect(&box, WS_OVERLAPPEDWINDOW, FALSE);
		Popout popout;
		popout.window = CreateWindowW(wc.lpszClassName, L"OptiShade test pop-out", WS_OVERLAPPEDWINDOW | WS_VISIBLE,
			40 + i * 60, 40 + i * 60, box.right - box.left, box.bottom - box.top, nullptr, nullptr, wc.hInstance, nullptr);
		DXGI_SWAP_CHAIN_DESC1 pd = scd;
		pd.Width = 638;
		pd.Height = 640;
		pd.Flags = 0;
		if (popout.window && ok(factory->CreateSwapChainForHwnd(device, popout.window, &pd, nullptr, nullptr, &popout.swapchain), "pop-out swap chain"))
			popouts.push_back(popout);
	}
	std::printf("%zu pop-out window(s)\n", popouts.size());

	const bool hdr = GetEnvironmentVariableA("OPTISHADE_TEST_HDR", text, sizeof(text)) != 0;
	const DXGI_FORMAT pictureFormat = hdr ? DXGI_FORMAT_R16G16B16A16_FLOAT : DXGI_FORMAT_R8G8B8A8_UNORM;
	ID3D11Texture2D *color = texture(device, renderW, renderH, pictureFormat, D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE);
	ID3D11Texture2D *depth = texture(device, renderW, renderH, DXGI_FORMAT_R32_FLOAT, D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE);
	ID3D11Texture2D *motion = texture(device, renderW, renderH, DXGI_FORMAT_R16G16_FLOAT, D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE);
	ID3D11Texture2D *output = texture(device, WIDTH, HEIGHT, pictureFormat, D3D11_BIND_UNORDERED_ACCESS | D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE);
	ID3D11RenderTargetView *colorView = nullptr, *depthView = nullptr, *motionView = nullptr;
	device->CreateRenderTargetView(color, nullptr, &colorView);
	device->CreateRenderTargetView(depth, nullptr, &depthView);
	device->CreateRenderTargetView(motion, nullptr, &motionView);

	bool taa = GetEnvironmentVariableA("OPTISHADE_TEST_TAA", text, sizeof(text)) != 0;
	char switches[128] = {};
	const bool switching = GetEnvironmentVariableA("OPTISHADE_TEST_SWITCH", switches, sizeof(switches)) != 0;
	const bool keepFeature = GetEnvironmentVariableA("OPTISHADE_TEST_KEEP", text, sizeof(text)) != 0;
	const bool shutNgx = GetEnvironmentVariableA("OPTISHADE_TEST_SHUT", text, sizeof(text)) != 0;
	const bool withTaa = taa || switching, withDlss = !taa || switching;
	// DLSS, as a game's own copy of NVIDIA's library starts it
	wchar_t folder[MAX_PATH] = {};
	GetModuleFileNameW(nullptr, folder, MAX_PATH);
	*wcsrchr(folder, L'\\') = 0;
	const HMODULE ngx = withDlss ? LoadLibraryW(L"nvngx.dll") : GetModuleHandleW(nullptr);
	if (ngx == nullptr)
	{
		std::fprintf(stderr, "nvngx.dll didn't load\n");
		return 3;
	}
	using Init = NVSDK_NGX_Result(NVSDK_CONV *)(unsigned long long, const wchar_t *, ID3D11Device *, NVSDK_NGX_Version, const NVSDK_NGX_FeatureCommonInfo *);
	using Parameters = NVSDK_NGX_Result(NVSDK_CONV *)(NVSDK_NGX_Parameter **);
	using Create = NVSDK_NGX_Result(NVSDK_CONV *)(ID3D11DeviceContext *, NVSDK_NGX_Feature, NVSDK_NGX_Parameter *, NVSDK_NGX_Handle **);
	using Evaluate = NVSDK_NGX_Result(NVSDK_CONV *)(ID3D11DeviceContext *, const NVSDK_NGX_Handle *, const NVSDK_NGX_Parameter *, PFN_NVSDK_NGX_ProgressCallback);
	const auto init = find<Init>(ngx, "NVSDK_NGX_D3D11_Init_Ext");
	const auto parametersOf = find<Parameters>(ngx, "NVSDK_NGX_D3D11_GetCapabilityParameters");
	const auto create = find<Create>(ngx, "NVSDK_NGX_D3D11_CreateFeature");
	const auto evaluate = find<Evaluate>(ngx, "NVSDK_NGX_D3D11_EvaluateFeature");
	if (withDlss && (!init || !parametersOf || !create || !evaluate))
		return 3;
	NVSDK_NGX_FeatureCommonInfo info = {};
	auto result = NVSDK_NGX_Result_Fail;
	NVSDK_NGX_Parameter *parameters = nullptr;
	NVSDK_NGX_Handle *feature = nullptr;
	const auto openDlss = [&] {
		if (parameters == nullptr)
		{
			result = init(231313132, folder, device, NVSDK_NGX_Version_API, &info);
			std::printf("NGX init %x\n", static_cast<unsigned>(result));
			result = parametersOf(&parameters);
			std::printf("NGX parameters %x\n", static_cast<unsigned>(result));
		}
		if (parameters == nullptr || feature != nullptr)
			return;
		parameters->Set(NVSDK_NGX_Parameter_CreationNodeMask, 1u);
		parameters->Set(NVSDK_NGX_Parameter_VisibilityNodeMask, 1u);
		parameters->Set(NVSDK_NGX_Parameter_Width, renderW);
		parameters->Set(NVSDK_NGX_Parameter_Height, renderH);
		parameters->Set(NVSDK_NGX_Parameter_OutWidth, WIDTH);
		parameters->Set(NVSDK_NGX_Parameter_OutHeight, HEIGHT);
		parameters->Set(NVSDK_NGX_Parameter_PerfQualityValue, static_cast<int>(scale >= 100 ? NVSDK_NGX_PerfQuality_Value_DLAA : NVSDK_NGX_PerfQuality_Value_MaxQuality));
		parameters->Set(NVSDK_NGX_Parameter_DLSS_Feature_Create_Flags, static_cast<int>(NVSDK_NGX_DLSS_Feature_Flags_MVLowRes | NVSDK_NGX_DLSS_Feature_Flags_DepthInverted | (hdr ? NVSDK_NGX_DLSS_Feature_Flags_IsHDR : 0)));
		result = create(context, NVSDK_NGX_Feature_SuperSampling, parameters, &feature);
		std::printf("DLSS create %x\n", static_cast<unsigned>(result));
	};
	const auto letDlssGo = [&] {
		using Release = NVSDK_NGX_Result(NVSDK_CONV *)(NVSDK_NGX_Handle *);
		using CloseDevice = NVSDK_NGX_Result(NVSDK_CONV *)(ID3D11Device *);
		if (keepFeature)
			return;
		if (feature != nullptr)
			std::printf("DLSS release %x\n", static_cast<unsigned>(find<Release>(ngx, "NVSDK_NGX_D3D11_ReleaseFeature")(feature)));
		feature = nullptr;
		if (shutNgx)
		{
			std::printf("NGX shutdown %x\n", static_cast<unsigned>(find<CloseDevice>(ngx, "NVSDK_NGX_D3D11_Shutdown1")(device)));
			parameters = nullptr;
		}
	};
	if (withDlss && !taa)
		openDlss();

	int keyFrame = -1, keyCode = 0;
	const int again = GetEnvironmentVariableA("OPTISHADE_TEST_KEY_AGAIN", text, sizeof(text)) ? std::atoi(text) : -1;
	if (GetEnvironmentVariableA("OPTISHADE_TEST_KEY", text, sizeof(text)))
		sscanf_s(text, "%d:%d", &keyFrame, &keyCode);
	// OPTISHADE_TEST_RESIZE=<frame>:<buffers, 0 the same>: the display is resized to the same size there
	int resizeFrame = -1, resizeCount = 0;
	if (GetEnvironmentVariableA("OPTISHADE_TEST_RESIZE", text, sizeof(text)))
		sscanf_s(text, "%d:%d", &resizeFrame, &resizeCount);
	ID3D11ShaderResourceView *picture = nullptr;
	ID3D11VertexShader *sceneVs = nullptr;
	ID3D11PixelShader *scenePs = nullptr;
	ID3D11SamplerState *mirrored = nullptr;
	ID3D11Buffer *sceneData = nullptr;
	ID3D11RasterizerState *strips = nullptr;
	D3D11_RASTERIZER_DESC cut = {};
	cut.FillMode = D3D11_FILL_SOLID;
	cut.CullMode = D3D11_CULL_NONE;
	cut.ScissorEnable = TRUE;
	cut.DepthClipEnable = TRUE;
	device->CreateRasterizerState(&cut, &strips);
	float pan = 4.0f;
	const float light = GetEnvironmentVariableA("OPTISHADE_TEST_DARK", text, sizeof(text)) ? static_cast<float>(std::atof(text)) : 1.0f;
	char pictureFile[MAX_PATH] = {};
	const int load = GetEnvironmentVariableA("OPTISHADE_TEST_LOAD", text, sizeof(text)) ? std::atoi(text) : 1;
	if (GetEnvironmentVariableA("OPTISHADE_TEST_PICTURE", pictureFile, sizeof(pictureFile)))
	{
		if (GetEnvironmentVariableA("OPTISHADE_TEST_PAN", text, sizeof(text)))
			pan = static_cast<float>(std::atof(text));
		ID3DBlob *vs = nullptr, *ps = nullptr, *errors = nullptr;
		picture = load_picture(device, pictureFile);
		if (!picture || !ok(D3DCompile(SCENE, strlen(SCENE), nullptr, nullptr, nullptr, "vs", "vs_5_0", 0, 0, &vs, &errors), "vs") ||
			!ok(D3DCompile(SCENE, strlen(SCENE), nullptr, nullptr, nullptr, "ps", "ps_5_0", 0, 0, &ps, &errors), "ps"))
			return 6;
		device->CreateVertexShader(vs->GetBufferPointer(), vs->GetBufferSize(), nullptr, &sceneVs);
		device->CreatePixelShader(ps->GetBufferPointer(), ps->GetBufferSize(), nullptr, &scenePs);
		D3D11_SAMPLER_DESC sampler = {};
		sampler.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
		sampler.AddressU = sampler.AddressV = sampler.AddressW = D3D11_TEXTURE_ADDRESS_MIRROR;
		device->CreateSamplerState(&sampler, &mirrored);
		D3D11_BUFFER_DESC buffer = { 32, D3D11_USAGE_DEFAULT, D3D11_BIND_CONSTANT_BUFFER, 0, 0, 0 };
		device->CreateBuffer(&buffer, nullptr, &sceneData);
	}
	ID3D11Texture2D *smooth[2] = {}, *depthBuffer = nullptr;
	ID3D11RenderTargetView *smoothTarget[2] = {};
	ID3D11ShaderResourceView *smoothView[2] = {}, *colorRead = nullptr, *motionRead = nullptr;
	ID3D11DepthStencilView *depthTarget = nullptr;
	ID3D11DepthStencilState *depthAlways = nullptr;
	ID3D11PixelShader *smoothPs = nullptr;
	if (withTaa && picture != nullptr)
	{
		for (int i = 0; i < 2; ++i)
		{
			smooth[i] = texture(device, renderW, renderH, pictureFormat, D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE);
			device->CreateRenderTargetView(smooth[i], nullptr, &smoothTarget[i]);
			device->CreateShaderResourceView(smooth[i], nullptr, &smoothView[i]);
		}
		device->CreateShaderResourceView(color, nullptr, &colorRead);
		device->CreateShaderResourceView(motion, nullptr, &motionRead);
		ID3DBlob *blob = nullptr, *errors = nullptr;
		if (!ok(D3DCompile(SCENE, strlen(SCENE), nullptr, nullptr, nullptr, "smoothed", "ps_5_0", 0, 0, &blob, &errors), "smoothed"))
			return 6;
		device->CreatePixelShader(blob->GetBufferPointer(), blob->GetBufferSize(), nullptr, &smoothPs);
		depthBuffer = texture(device, renderW, renderH, DXGI_FORMAT_D32_FLOAT, D3D11_BIND_DEPTH_STENCIL);
		device->CreateDepthStencilView(depthBuffer, nullptr, &depthTarget);
		D3D11_DEPTH_STENCIL_DESC always = {};
		always.DepthEnable = TRUE;
		always.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ALL;
		always.DepthFunc = D3D11_COMPARISON_ALWAYS;
		device->CreateDepthStencilState(&always, &depthAlways);
	}
	int shotFrame = -1;
	char shotText[MAX_PATH + 16] = {}, shotFile[MAX_PATH] = {};
	if (GetEnvironmentVariableA("OPTISHADE_TEST_SHOT", shotText, sizeof(shotText)))
		sscanf_s(shotText, "%d:%s", &shotFrame, shotFile, static_cast<unsigned>(sizeof(shotFile)));
	int saveFrom = -1, saveCount = 0;
	if (GetEnvironmentVariableA("OPTISHADE_TEST_SAVE", text, sizeof(text)))
		sscanf_s(text, "%d:%d", &saveFrom, &saveCount);
	const bool tearing = GetEnvironmentVariableA("OPTISHADE_TEST_TEARING", text, sizeof(text)) != 0; // with OPTISHADE_TEST_LEGACY
	const int most = GetEnvironmentVariableA("OPTISHADE_TEST_SECONDS", text, sizeof(text)) ? std::atoi(text) : 0;
	const ULONGLONG began = GetTickCount64();
	std::vector<std::pair<int, bool>> plan;
	size_t nextSwitch = 0;
	for (const char *at = switches; switching && at != nullptr && *at; at = strchr(at, ','), at = at ? at + 1 : nullptr)
		if (const char *colon = strchr(at, ':'))
			plan.emplace_back(std::atoi(at), strncmp(colon + 1, "taa", 3) == 0);
	const int cap = GetEnvironmentVariableA("OPTISHADE_TEST_FPS", text, sizeof(text)) ? std::atoi(text) : 0;
	MSG msg = {};
	unsigned failed = 0;
	LARGE_INTEGER frequency, last;
	QueryPerformanceFrequency(&frequency);
	QueryPerformanceCounter(&last);
	std::vector<float> times;
	// When the GPU finished each frame
	std::vector<ID3D11Query *> finished;
	ID3D11Query *clock = nullptr;
	const D3D11_QUERY_DESC stamp = { D3D11_QUERY_TIMESTAMP, 0 }, clockDesc = { D3D11_QUERY_TIMESTAMP_DISJOINT, 0 };
	const bool timing = GetEnvironmentVariableA("OPTISHADE_TEST_TIMES", text, sizeof(text)) != 0;
	if (timing)
	{
		device->CreateQuery(&clockDesc, &clock);
		context->Begin(clock);
	}
	for (int frame = 0; frame < frameLimit; ++frame)
	{
		while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE))
		{
			if (msg.message == WM_QUIT)
				frame = frameLimit;
			DispatchMessageW(&msg);
		}
		if (most > 0 && GetTickCount64() - began > most * 1000ull)
			break;
		if (nextSwitch < plan.size() && GetTickCount64() - began > plan[nextSwitch].first * 1000ull)
		{
			taa = plan[nextSwitch].second;
			std::printf("at %d s: %s%c", plan[nextSwitch++].first, taa ? "taa" : "dlss", 10);
			std::fflush(stdout);
			if (taa)
				letDlssGo();
			else
				openDlss();
		}
		if (frame == resizeFrame)
		{
			context->ClearState();
			DXGI_SWAP_CHAIN_DESC now = {};
			swapchain->GetDesc(&now);
			ok(swapchain->ResizeBuffers(resizeCount, WIDTH, HEIGHT, DXGI_FORMAT_UNKNOWN, now.Flags), "ResizeBuffers");
			std::printf("resized, %d buffers asked for\n", resizeCount);
		}
		if (frame == again)
			keyFrame = again;
		if ((frame == keyFrame || frame == keyFrame + 4) && keyFrame >= 0)
		{
			SetForegroundWindow(window);
			if (GetForegroundWindow() == window)
				keybd_event(static_cast<BYTE>(keyCode), 0, frame == keyFrame ? 0 : KEYEVENTF_KEYUP, 0);
			else
				std::fprintf(stderr, "not in front, key not pressed\n");
		}
		// A still scene: sky, ground and buildings, with one block that moves.
		const float sky[4] = { 0.35f, 0.5f, 0.7f, 1 }, ground[4] = { 0.25f, 0.3f, 0.18f, 1 };
		const float farDepth[4] = { 0.001f }, zero[4] = {};
		context->ClearRenderTargetView(colorView, sky);
		context->ClearRenderTargetView(depthView, farDepth);
		context->ClearRenderTargetView(motionView, zero);
		const D3D11_RECT low = { 0, static_cast<LONG>(renderH * 2 / 3), static_cast<LONG>(renderW), static_cast<LONG>(renderH) };
		context1->ClearView(colorView, ground, &low, 1);
		const float nearDepth[4] = { 0.1f };
		context1->ClearView(depthView, nearDepth, &low, 1);
		for (int i = 0; i < 24; ++i)
		{
			const float shade[4] = { 0.2f + 0.025f * (i % 9), 0.25f + 0.02f * (i % 7), 0.3f + 0.03f * (i % 5), 1 };
			const LONG left = static_cast<LONG>(renderW) * i / 24, top = static_cast<LONG>(renderH) / 3 + (i * 37) % (renderH / 4);
			const D3D11_RECT block = { left, top, left + static_cast<LONG>(renderW) / 30, static_cast<LONG>(renderH * 2 / 3) };
			context1->ClearView(colorView, shade, &block, 1);
			const float blockDepth[4] = { 0.02f + 0.002f * i };
			context1->ClearView(depthView, blockDepth, &block, 1);
		}
		const float bright[4] = { 0.9f, 0.6f, 0.2f, 1 };
		const LONG x = (frame * 3) % static_cast<LONG>(renderW - 60);
		const D3D11_RECT mover = { x, static_cast<LONG>(renderH) * 4 / 5, x + 60, static_cast<LONG>(renderH) * 4 / 5 + 40 };
		context1->ClearView(colorView, bright, &mover, 1);

		if (picture != nullptr)
		{
			const float scene[8] = { static_cast<float>(renderW), static_cast<float>(renderH), pan, static_cast<float>(frame), static_cast<float>(load), light, hdr ? 1.0f : 0.0f, taa ? 1.0f : 0.0f };
			context->UpdateSubresource(sceneData, 0, nullptr, scene, 0, 0);
			ID3D11RenderTargetView *const targets[3] = { colorView, depthView, motionView };
			const D3D11_VIEWPORT view = { 0, 0, static_cast<float>(renderW), static_cast<float>(renderH), 0, 1 };
			if (depthTarget != nullptr)
				context->ClearDepthStencilView(depthTarget, D3D11_CLEAR_DEPTH, 0.0f, 0);
			context->OMSetDepthStencilState(depthAlways, 0);
			context->OMSetRenderTargets(3, targets, depthTarget);
			context->RSSetViewports(1, &view);
			context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
			context->VSSetShader(sceneVs, nullptr, 0);
			context->PSSetShader(scenePs, nullptr, 0);
			context->PSSetShaderResources(0, 1, &picture);
			context->PSSetSamplers(0, 1, &mirrored);
			context->PSSetConstantBuffers(0, 1, &sceneData);
			// In strips, as a game draws many things: one long draw would hold everything else up
			context->RSSetState(strips);
			for (LONG y = 0; y < static_cast<LONG>(renderH); y += 24)
			{
				const D3D11_RECT strip = { 0, y, static_cast<LONG>(renderW), y + 24 };
				context->RSSetScissorRects(1, &strip);
				context->Draw(3, 0);
			}
			context->RSSetState(nullptr);
			context->OMSetRenderTargets(0, nullptr, nullptr);
			if (smoothPs != nullptr && taa)
			{
				ID3D11ShaderResourceView *const reads[3] = { colorRead, smoothView[frame & 1], motionRead };
				context->OMSetRenderTargets(1, &smoothTarget[(frame & 1) ^ 1], nullptr);
				context->PSSetShader(smoothPs, nullptr, 0);
				context->PSSetShaderResources(1, 3, reads);
				context->Draw(3, 0);
				context->OMSetRenderTargets(0, nullptr, nullptr);
				ID3D11ShaderResourceView *const none[3] = {};
				context->PSSetShaderResources(1, 3, none);
				context->CopyResource(output, smooth[(frame & 1) ^ 1]);
			}
		}

		if (feature != nullptr && !taa)
		{
			parameters->Set(NVSDK_NGX_Parameter_Color, static_cast<ID3D11Resource *>(color));
			parameters->Set(NVSDK_NGX_Parameter_Output, static_cast<ID3D11Resource *>(output));
			parameters->Set(NVSDK_NGX_Parameter_Depth, static_cast<ID3D11Resource *>(depth));
			parameters->Set(NVSDK_NGX_Parameter_MotionVectors, static_cast<ID3D11Resource *>(motion));
			parameters->Set(NVSDK_NGX_Parameter_Jitter_Offset_X, 0.f);
			parameters->Set(NVSDK_NGX_Parameter_Jitter_Offset_Y, 0.f);
			parameters->Set(NVSDK_NGX_Parameter_MV_Scale_X, 1.f);
			parameters->Set(NVSDK_NGX_Parameter_MV_Scale_Y, 1.f);
			parameters->Set(NVSDK_NGX_Parameter_Reset, frame == 0 ? 1 : 0);
			parameters->Set(NVSDK_NGX_Parameter_DLSS_Render_Subrect_Dimensions_Width, renderW);
			parameters->Set(NVSDK_NGX_Parameter_DLSS_Render_Subrect_Dimensions_Height, renderH);
			result = evaluate(context, feature, parameters, nullptr);
			if (NVSDK_NGX_FAILED(result) && failed++ == 0)
				std::printf("DLSS evaluate %x at frame %d\n", static_cast<unsigned>(result), frame);
		}
		ID3D11Texture2D *back = nullptr;
		if (!ok(swapchain->GetBuffer(0, IID_PPV_ARGS(&back)), "GetBuffer"))
			return 4;
		if (frame == frameLimit - 1 && argc > 2)
			save(device, context, output, argv[2]);
		if (frame >= saveFrom && frame < saveFrom + saveCount && argc > 2)
			save(device, context, output, (std::string(argv[2]) + "." + std::to_string(frame) + ".bmp").c_str());
		if (!hdr)
			context->CopyResource(back, output);
		if (timing && (most > 0 ? GetTickCount64() - began > most * 700ull : frame >= frameLimit / 2))
		{
			ID3D11Query *query = nullptr;
			device->CreateQuery(&stamp, &query);
			context->End(query);
			finished.push_back(query);
		}
		back->Release();
		for (LARGE_INTEGER t; cap > 0 && QueryPerformanceCounter(&t) && (t.QuadPart - last.QuadPart) * cap < frequency.QuadPart;)
			Sleep((t.QuadPart - last.QuadPart) * cap * 10 < frequency.QuadPart * 8 ? 1 : 0);
		const HRESULT shown = swapchain->Present(0, tearing ? DXGI_PRESENT_ALLOW_TEARING : 0);
		for (size_t i = 0; i < popouts.size(); ++i)
		{
			ID3D11Texture2D *pback = nullptr;
			if (FAILED(popouts[i].swapchain->GetBuffer(0, IID_PPV_ARGS(&pback))))
				continue;
			ID3D11RenderTargetView *view = nullptr;
			if (SUCCEEDED(device->CreateRenderTargetView(pback, nullptr, &view)))
			{
				const float shade[4] = { 0.1f, 0.15f + 0.1f * static_cast<float>(i), 0.2f, 1.0f };
				context->ClearRenderTargetView(view, shade);
				view->Release();
			}
			pback->Release();
			popouts[i].swapchain->Present(0, 0);
		}
		if (frame == shotFrame)
		{
			SetForegroundWindow(window);
			Sleep(200);
			POINT corner = {};
			ClientToScreen(window, &corner);
			HDC screen = GetDC(nullptr), memory = CreateCompatibleDC(screen);
			BITMAPINFO info2 = { { sizeof(BITMAPINFOHEADER), static_cast<LONG>(WIDTH), -static_cast<LONG>(HEIGHT), 1, 32, BI_RGB, 0, 0, 0, 0, 0 } };
			void *bits = nullptr;
			HBITMAP bitmap = CreateDIBSection(screen, &info2, DIB_RGB_COLORS, &bits, nullptr, 0);
			SelectObject(memory, bitmap);
			BitBlt(memory, 0, 0, WIDTH, HEIGHT, screen, corner.x, corner.y, SRCCOPY);
			FILE *out = nullptr;
			if (fopen_s(&out, shotFile, "wb") == 0 && out)
			{
				BITMAPFILEHEADER head = { 0x4D42, 54 + WIDTH * HEIGHT * 4, 0, 0, 54 };
				fwrite(&head, sizeof(head), 1, out);
				fwrite(&info2.bmiHeader, sizeof(BITMAPINFOHEADER), 1, out);
				fwrite(bits, 1, size_t(WIDTH) * HEIGHT * 4, out);
				fclose(out);
			}
			DeleteDC(memory);
			DeleteObject(bitmap);
			ReleaseDC(nullptr, screen);
		}
		LARGE_INTEGER now;
		QueryPerformanceCounter(&now);
		times.push_back(static_cast<float>((now.QuadPart - last.QuadPart) * 1000.0 / frequency.QuadPart));
		last = now;
		if (FAILED(shown))
		{
			std::printf("Present %lx, device %lx at frame %d\n", static_cast<unsigned long>(shown), static_cast<unsigned long>(device->GetDeviceRemovedReason()), frame);
			return 5;
		}
	}
	std::printf("%d frames, %u DLSS failures\n", frameLimit, failed);
	if (GetEnvironmentVariableA("OPTISHADE_TEST_TIMES", text, sizeof(text)) && times.size() > 8)
	{
		double even = 0, odd = 0, all = 0;
		const size_t from = (times.size() / 2) & ~size_t(1), count = times.size() - from;
		for (size_t i = from; i < times.size(); ++i)
			(i & 1 ? odd : even) += times[i], all += times[i];
		context->End(clock);
		D3D11_QUERY_DATA_TIMESTAMP_DISJOINT rate = {};
		while (context->GetData(clock, &rate, sizeof(rate), 0) == S_FALSE)
			Sleep(1);
		std::vector<double> gaps;
		UINT64 before = 0, at = 0;
		for (ID3D11Query *query : finished)
		{
			while (context->GetData(query, &at, sizeof(at), 0) == S_FALSE)
				Sleep(1);
			if (before != 0)
				gaps.push_back((at - before) * 1000.0 / rate.Frequency);
			before = at;
		}
		double mean = 0, apart = 0, side[2] = {};
		for (size_t i = 0; i < gaps.size(); ++i)
			mean += gaps[i] / gaps.size(), side[i & 1] += gaps[i] * 2 / gaps.size();
		for (const double gap : gaps)
			apart += std::fabs(gap - mean) / gaps.size();
		std::printf("finished by the GPU: %.2f ms, every second one %.2f and %.2f, %.2f ms from even\n", mean, side[0], side[1], apart);
		std::printf("frame times: %.2f ms, every second one %.2f and %.2f\n", all / count, even * 2 / count, odd * 2 / count);
	}
	// OPTISHADE_TEST_SHUTDOWN: how DLSS is closed, in order: r release the feature, p destroy the parameters,
	// 1 shut down for the device, n shut down with no device, 0 the old shut down, d the device is let go first
	char steps[16] = {};
	if (GetEnvironmentVariableA("OPTISHADE_TEST_SHUTDOWN", steps, sizeof(steps)))
	{
		using Release = NVSDK_NGX_Result(NVSDK_CONV *)(NVSDK_NGX_Handle *);
		using Destroy = NVSDK_NGX_Result(NVSDK_CONV *)(NVSDK_NGX_Parameter *);
		using Close = NVSDK_NGX_Result(NVSDK_CONV *)();
		using CloseDevice = NVSDK_NGX_Result(NVSDK_CONV *)(ID3D11Device *);
		for (const char *step = steps; *step; ++step)
		{
			unsigned code = 0;
			if (*step == 'r')
				code = find<Release>(ngx, "NVSDK_NGX_D3D11_ReleaseFeature")(feature);
			else if (*step == 'p')
				code = find<Destroy>(ngx, "NVSDK_NGX_D3D11_DestroyParameters")(parameters);
			else if (*step == '1')
				code = find<CloseDevice>(ngx, "NVSDK_NGX_D3D11_Shutdown1")(device);
			else if (*step == 'n')
				code = find<CloseDevice>(ngx, "NVSDK_NGX_D3D11_Shutdown1")(nullptr);
			else if (*step == '0')
				code = find<Close>(ngx, "NVSDK_NGX_D3D11_Shutdown")();
			else if (*step == 'd')
				context->ClearState(), context->Flush();
			std::printf("shutdown step %c: %x\n", *step, code);
			std::fflush(stdout);
		}
	}
	return 0;
}
