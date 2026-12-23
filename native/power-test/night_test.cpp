// Developer only: the dark-scene shader as it is built into Fusion Engine, on made-up pictures of day and night.
// Runs on Windows' software renderer: no graphics card is used.
//
//   NightTest.exe [older shader (.cso)]     also says what the older one makes of the same pictures
#include <Windows.h>
#include <d3d12.h>
#include <dxgi1_4.h>

#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <functional>
#include <iterator>
#include <vector>

#include "optishade_night.h"
#include "precompile/optishade_night_Shader.h"

namespace
{
	constexpr UINT W = 320, H = 180, PITCH = ((W * 16 + 255) / 256) * 256;
	using Picture = std::vector<float>; // RGBA, as shown on a screen

	ID3D12Device *device;
	ID3D12CommandQueue *queue;
	ID3D12CommandAllocator *allocator;
	ID3D12GraphicsCommandList *list;
	ID3D12Fence *fence;
	ID3D12RootSignature *root;
	ID3D12DescriptorHeap *views;
	ID3D12Resource *shownTex, *answerTex, *sceneTex, *targetTex, *upload, *readback;
	UINT64 fenceValue = 0;
	int failed = 0;

	void must(HRESULT hr, const char *what)
	{
		if (SUCCEEDED(hr))
			return;
		std::printf("FAIL %s: %08lx\n", what, static_cast<unsigned long>(hr));
		std::exit(2);
	}
	void check(bool ok, const char *what)
	{
		failed += ok ? 0 : 1;
		std::printf("%s %s\n", ok ? "ok  " : "FAIL", what);
	}

	ID3D12Resource *make(D3D12_HEAP_TYPE heap, DXGI_FORMAT format, UINT64 width, UINT height, D3D12_RESOURCE_STATES state)
	{
		D3D12_HEAP_PROPERTIES where = { heap };
		D3D12_RESOURCE_DESC d = {};
		const bool buffer = format == DXGI_FORMAT_UNKNOWN;
		d.Dimension = buffer ? D3D12_RESOURCE_DIMENSION_BUFFER : D3D12_RESOURCE_DIMENSION_TEXTURE2D;
		d.Width = width;
		d.Height = height;
		d.DepthOrArraySize = d.MipLevels = 1;
		d.Format = format;
		d.SampleDesc.Count = 1;
		d.Layout = buffer ? D3D12_TEXTURE_LAYOUT_ROW_MAJOR : D3D12_TEXTURE_LAYOUT_UNKNOWN;
		d.Flags = buffer ? D3D12_RESOURCE_FLAG_NONE : D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS;
		ID3D12Resource *made = nullptr;
		must(device->CreateCommittedResource(&where, D3D12_HEAP_FLAG_NONE, &d, state, nullptr, IID_PPV_ARGS(&made)), "resource");
		return made;
	}
	void barrier(ID3D12Resource *r, D3D12_RESOURCE_STATES a, D3D12_RESOURCE_STATES b)
	{
		D3D12_RESOURCE_BARRIER x = {};
		x.Transition = { r, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, a, b };
		list->ResourceBarrier(1, &x);
	}
	void run(const std::function<void()> &record)
	{
		allocator->Reset();
		list->Reset(allocator, nullptr);
		record();
		must(list->Close(), "commands");
		ID3D12CommandList *const lists[] = { list };
		queue->ExecuteCommandLists(1, lists);
		queue->Signal(fence, ++fenceValue);
		must(fence->SetEventOnCompletion(fenceValue, nullptr), "wait");
	}
	D3D12_TEXTURE_COPY_LOCATION placed(ID3D12Resource *buffer, DXGI_FORMAT format, UINT w, UINT h, UINT pitch)
	{
		D3D12_TEXTURE_COPY_LOCATION l = { buffer, D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT };
		l.PlacedFootprint.Footprint = { format, w, h, 1, pitch };
		return l;
	}
	constexpr auto UAV = D3D12_RESOURCE_STATE_UNORDERED_ACCESS;
	constexpr auto SRV = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;

	void fill(ID3D12Resource *to, const Picture &p)
	{
		char *data = nullptr;
		must(upload->Map(0, nullptr, reinterpret_cast<void **>(&data)), "upload");
		for (UINT y = 0; y < H; ++y)
			std::memcpy(data + y * PITCH, &p[y * W * 4], W * 16);
		upload->Unmap(0, nullptr);
		run([&] {
			barrier(to, UAV, D3D12_RESOURCE_STATE_COPY_DEST);
			const auto from = placed(upload, DXGI_FORMAT_R32G32B32A32_FLOAT, W, H, PITCH);
			const D3D12_TEXTURE_COPY_LOCATION dest = { to, D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX };
			list->CopyTextureRegion(&dest, 0, 0, 0, &from, nullptr);
			barrier(to, D3D12_RESOURCE_STATE_COPY_DEST, UAV);
		});
	}

	struct Result { float light = 0; Picture picture; };

	// Metered from nothing, then the model's answer put back as Fusion Engine does.
	Result night(ID3D12PipelineState *shader, const Picture &shown, const Picture &answer, OptiShadeNight::Mode mode = OptiShadeNight::Settle)
	{
		fill(shownTex, shown);
		fill(answerTex, answer);
		OptiShadeNight::Constants meter, settle;
		meter.mode = OptiShadeNight::Meter;
		meter.width = meter.height = 8;
		settle.mode = mode;
		settle.width = W;
		settle.height = H;
		const auto pass = [&](const OptiShadeNight::Constants &c, bool metering) {
			ID3D12DescriptorHeap *const heaps[] = { views };
			list->SetDescriptorHeaps(1, heaps);
			list->SetComputeRootSignature(root);
			list->SetPipelineState(shader);
			list->SetComputeRoot32BitConstants(0, sizeof(c) / 4, &c, 0);
			auto gpu = views->GetGPUDescriptorHandleForHeapStart();
			if (!metering)
				gpu.ptr += 7ull * device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
			list->SetComputeRootDescriptorTable(1, gpu);
			list->Dispatch((c.width + 7) / 8, (c.height + 7) / 8, 1);
		};
		Result result;
		run([&] {
			barrier(shownTex, UAV, SRV);
			barrier(answerTex, UAV, SRV);
			pass(meter, true);
			barrier(sceneTex, UAV, SRV);
			pass(settle, false);
			barrier(sceneTex, SRV, D3D12_RESOURCE_STATE_COPY_SOURCE);
			const D3D12_TEXTURE_COPY_LOCATION from = { sceneTex, D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX };
			const auto to = placed(readback, DXGI_FORMAT_R32_FLOAT, 1, 1, 256);
			list->CopyTextureRegion(&to, 0, 0, 0, &from, nullptr);
			barrier(sceneTex, D3D12_RESOURCE_STATE_COPY_SOURCE, UAV);
		});
		char *data = nullptr;
		must(readback->Map(0, nullptr, reinterpret_cast<void **>(&data)), "read");
		result.light = std::exp2(*reinterpret_cast<const float *>(data));
		readback->Unmap(0, nullptr);
		run([&] {
			barrier(targetTex, UAV, D3D12_RESOURCE_STATE_COPY_SOURCE);
			const D3D12_TEXTURE_COPY_LOCATION from = { targetTex, D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX };
			const auto to = placed(readback, DXGI_FORMAT_R32G32B32A32_FLOAT, W, H, PITCH);
			list->CopyTextureRegion(&to, 0, 0, 0, &from, nullptr);
			barrier(targetTex, D3D12_RESOURCE_STATE_COPY_SOURCE, UAV);
			barrier(shownTex, SRV, UAV);
			barrier(answerTex, SRV, UAV);
		});
		result.picture.resize(W * H * 4);
		must(readback->Map(0, nullptr, reinterpret_cast<void **>(&data)), "read");
		for (UINT y = 0; y < H; ++y)
			std::memcpy(&result.picture[y * W * 4], data + y * PITCH, W * 16);
		readback->Unmap(0, nullptr);
		return result;
	}

	Picture paint(const std::function<float(float, float)> &grey)
	{
		Picture p(W * H * 4);
		for (UINT y = 0; y < H; ++y)
			for (UINT x = 0; x < W; ++x)
			{
				float *c = &p[(y * W + x) * 4];
				c[0] = c[1] = c[2] = grey((x + 0.5f) / W, (y + 0.5f) / H);
				c[3] = 1.0f;
			}
		return p;
	}
	// The share of the model's change that is left, over the whole picture.
	float kept(const Picture &shown, const Picture &answer, const Picture &result)
	{
		double asked = 0, got = 0;
		for (size_t i = 0; i < shown.size(); i += 4)
		{
			asked += std::fabs(answer[i] - shown[i]);
			got += std::fabs(result[i] - shown[i]);
		}
		return asked > 0 ? static_cast<float>(got / asked) : 0.0f;
	}

	ID3D12PipelineState *pipeline(const void *code, size_t size)
	{
		D3D12_COMPUTE_PIPELINE_STATE_DESC d = {};
		d.pRootSignature = root;
		d.CS = { code, size };
		ID3D12PipelineState *made = nullptr;
		must(device->CreateComputePipelineState(&d, IID_PPV_ARGS(&made)), "shader");
		return made;
	}
}

int main(int argc, char **argv)
{
	IDXGIFactory4 *factory = nullptr;
	IDXGIAdapter *software = nullptr;
	must(CreateDXGIFactory1(IID_PPV_ARGS(&factory)), "factory");
	must(factory->EnumWarpAdapter(IID_PPV_ARGS(&software)), "software renderer");
	must(D3D12CreateDevice(software, D3D_FEATURE_LEVEL_12_0, IID_PPV_ARGS(&device)), "device");
	const D3D12_COMMAND_QUEUE_DESC qd = {};
	must(device->CreateCommandQueue(&qd, IID_PPV_ARGS(&queue)), "queue");
	must(device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&allocator)), "allocator");
	must(device->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, allocator, nullptr, IID_PPV_ARGS(&list)), "list");
	list->Close();
	must(device->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence)), "fence");

	D3D12_DESCRIPTOR_RANGE ranges[2] = {};
	ranges[0] = { D3D12_DESCRIPTOR_RANGE_TYPE_SRV, 5, 0, 0, 0 };
	ranges[1] = { D3D12_DESCRIPTOR_RANGE_TYPE_UAV, 2, 0, 0, 5 };
	D3D12_ROOT_PARAMETER params[2] = {};
	params[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
	params[0].Constants = { 0, 0, sizeof(OptiShadeNight::Constants) / 4 };
	params[1].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
	params[1].DescriptorTable = { 2, ranges };
	D3D12_STATIC_SAMPLER_DESC linear = {};
	linear.Filter = D3D12_FILTER_MIN_MAG_MIP_LINEAR;
	linear.AddressU = linear.AddressV = linear.AddressW = D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
	linear.MaxLOD = D3D12_FLOAT32_MAX;
	const D3D12_ROOT_SIGNATURE_DESC rd = { 2, params, 1, &linear, D3D12_ROOT_SIGNATURE_FLAG_NONE };
	ID3DBlob *blob = nullptr;
	must(D3D12SerializeRootSignature(&rd, D3D_ROOT_SIGNATURE_VERSION_1, &blob, nullptr), "root signature");
	must(device->CreateRootSignature(0, blob->GetBufferPointer(), blob->GetBufferSize(), IID_PPV_ARGS(&root)), "root signature");

	shownTex = make(D3D12_HEAP_TYPE_DEFAULT, DXGI_FORMAT_R32G32B32A32_FLOAT, W, H, UAV);
	answerTex = make(D3D12_HEAP_TYPE_DEFAULT, DXGI_FORMAT_R32G32B32A32_FLOAT, W, H, UAV);
	targetTex = make(D3D12_HEAP_TYPE_DEFAULT, DXGI_FORMAT_R32G32B32A32_FLOAT, W, H, UAV);
	sceneTex = make(D3D12_HEAP_TYPE_DEFAULT, DXGI_FORMAT_R32_FLOAT, 1, 1, UAV);
	upload = make(D3D12_HEAP_TYPE_UPLOAD, DXGI_FORMAT_UNKNOWN, PITCH * H, 1, D3D12_RESOURCE_STATE_GENERIC_READ);
	readback = make(D3D12_HEAP_TYPE_READBACK, DXGI_FORMAT_UNKNOWN, PITCH * H, 1, D3D12_RESOURCE_STATE_COPY_DEST);

	// Two sets of seven: metering (the scene is written) and putting back (the scene is read).
	const D3D12_DESCRIPTOR_HEAP_DESC hd = { D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV, 14, D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE };
	must(device->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&views)), "views");
	const UINT step = device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
	const auto at = [&](UINT i) { auto h = views->GetCPUDescriptorHandleForHeapStart(); h.ptr += static_cast<SIZE_T>(i) * step; return h; };
	const auto srv = [&](UINT i, ID3D12Resource *r, DXGI_FORMAT f) {
		D3D12_SHADER_RESOURCE_VIEW_DESC d = {};
		d.Format = f;
		d.ViewDimension = D3D12_SRV_DIMENSION_TEXTURE2D;
		d.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
		d.Texture2D.MipLevels = 1;
		device->CreateShaderResourceView(r, &d, at(i));
	};
	const auto uav = [&](UINT i, ID3D12Resource *r, DXGI_FORMAT f) {
		D3D12_UNORDERED_ACCESS_VIEW_DESC d = {};
		d.Format = f;
		d.ViewDimension = D3D12_UAV_DIMENSION_TEXTURE2D;
		device->CreateUnorderedAccessView(r, nullptr, &d, at(i));
	};
	constexpr auto RGBA = DXGI_FORMAT_R32G32B32A32_FLOAT;
	for (UINT set = 0; set < 14; set += 7)
	{
		srv(set, shownTex, RGBA);
		for (UINT i = 1; i < 4; ++i)
			srv(set + i, set ? answerTex : nullptr, RGBA);
		srv(set + 4, set ? sceneTex : nullptr, DXGI_FORMAT_R32_FLOAT);
		uav(set + 5, set ? targetTex : nullptr, RGBA);
		uav(set + 6, set ? nullptr : sceneTex, DXGI_FORMAT_R32_FLOAT);
	}

	ID3D12PipelineState *const built = pipeline(optishade_night_cso, sizeof(optishade_night_cso));
	ID3D12PipelineState *older = nullptr;
	if (argc > 1)
	{
		std::ifstream file(argv[1], std::ios::binary);
		const std::vector<char> code { std::istreambuf_iterator<char>(file), {} };
		older = pipeline(code.data(), code.size());
	}

	const auto lamps = [](float x, float y) { return std::fmod(x * 20.0f, 1.0f) < 0.2f && std::fmod(y * 10.0f, 1.0f) < 0.15f; };
	const struct { const char *name; bool dark; Picture shown; } SCENES[] = {
		{ "a bright day outside", false, paint([](float, float y) { return y < 0.5f ? 0.75f : 0.45f; }) },
		{ "day from a dark cockpit, sky in the top third", false, paint([](float, float y) { return y < 0.35f ? 0.75f : 0.05f; }) },
		{ "day from a very dark cockpit, sky in a quarter", false, paint([](float, float y) { return y < 0.27f ? 0.70f : 0.03f; }) },
		{ "night with lamps", true, paint([&](float x, float y) { return lamps(x, y) ? 0.95f : 0.06f; }) },
		{ "night cockpit with lit screens", true, paint([](float x, float y) { return y > 0.6f && y < 0.85f && x > 0.3f && x < 0.65f ? 0.55f : 0.05f; }) },
		{ "night on a floodlit apron", true, paint([](float x, float y) { return y > 0.55f && y < 0.85f && x > 0.25f && x < 0.75f ? 0.50f : 0.05f; }) },
		{ "a band of dusk", true, paint([](float, float y) { return y > 0.30f && y < 0.43f ? 0.55f : 0.05f; }) },
		// As automatic HDR brightness hands a picture over: evened out, so even the sky is far from white.
		{ "HDR day from a dark cockpit", false, paint([](float, float y) { return y < 0.35f ? 0.40f : 0.05f; }) },
		{ "a dark night", true, paint([](float, float y) { return y < 0.4f ? 0.08f : 0.03f; }) },
	};
	for (const auto &s : SCENES)
	{
		Picture answer = s.shown;
		for (size_t i = 0; i < answer.size(); ++i)
			if (i % 4 != 3)
				answer[i] = std::min(1.0f, answer[i] * 1.25f);
		const Result now = night(built, s.shown, answer);
		const float share = kept(s.shown, answer, now.picture);
		std::printf("     %s: light %.4f, the answer's change at %.0f%%", s.name, now.light, share * 100.0f);
		if (older != nullptr)
		{
			const Result before = night(older, s.shown, answer);
			std::printf(" (before: %.4f, %.0f%%)", before.light, kept(s.shown, answer, before.picture) * 100.0f);
			if (s.dark)
			{
				float most = 0;
				for (size_t i = 0; i < now.picture.size(); ++i)
					most = std::max(most, std::fabs(now.picture[i] - before.picture[i]));
				std::printf(", differs by at most %.5f", most);
			}
		}
		std::printf("\n");
		// By day the answer goes through untouched; at night it is worked on (the answer here isn't the brighter one the model
		// gives at night, so how much is left says nothing).
		check(s.dark ? now.light < 0.029f && std::fabs(share - 1.0f) > 0.2f : now.light >= 0.03f && std::fabs(share - 1.0f) < 0.01f, s.name);
	}
	// A dusk sky seen from a dark cockpit: exposed for the cockpit, the sky is nearly white in what the model is shown. What
	// comes back is that picture in steps of a 10-bit number with a soft change of a few percent, as a model makes. The sky
	// has to stay as smooth as it was: undoing the exposure blew those steps up into hard-edged patches.
	struct Dusk { const char *name; float top, bottom, cockpit; };
	const Dusk DUSKS[] = {
		{ "dusk from a dark cockpit", 0.15f, 0.42f, 0.05f },
		{ "deep dusk from a dark cockpit", 0.06f, 0.30f, 0.04f },
		{ "late dusk from a black cockpit", 0.20f, 0.34f, 0.02f },
	};
	for (const Dusk &d : DUSKS)
	{
		Picture shown = paint([&](float, float y) { return y < 0.4f ? d.top + (d.bottom - d.top) * y / 0.4f : d.cockpit; });
		for (UINT y = 0; y < H * 2 / 5; ++y) // blue
			for (UINT x = 0; x < W; ++x)
			{
				float *c = &shown[(y * W + x) * 4];
				c[0] *= 0.45f;
				c[1] *= 0.75f;
				c[2] = std::min(1.0f, c[2] * 1.25f);
			}
		const auto roughness = [&](ID3D12PipelineState *shader, float &light, float &moved) {
			Picture answer = night(shader, shown, shown, OptiShadeNight::Lift).picture;
			for (UINT y = 0; y < H; ++y)
				for (UINT x = 0; x < W; ++x)
					for (UINT i = 0; i < 3; ++i)
					{
						float &v = answer[(y * W + x) * 4 + i];
						v = std::floor(std::min(1.0f, v) * 1023.0f + 0.5f) / 1023.0f;
						v *= 1.0f + 0.02f * std::sin(x * 0.05f) * std::cos(y * 0.07f);
						v = std::floor(std::min(1.0f, v) * 1023.0f + 0.5f) / 1023.0f;
					}
			const Result r = night(shader, shown, answer);
			light = r.light;
			moved = 0;
			// The largest jump between two pixels side by side (the sky is the same all along a row), in stops of light.
			const auto stops = [](const float *c) { const auto lin = [](float v) { return v <= 0.04045f ? v / 12.92f : std::pow((v + 0.055f) / 1.055f, 2.4f); }; return std::log2(0.2126f * lin(c[0]) + 0.7152f * lin(c[1]) + 0.0722f * lin(c[2]) + 1e-5f); };
			float worst = 0;
			for (UINT y = 0; y < H * 2 / 5 - 8; ++y)
				for (UINT x = 1; x < W; ++x)
				{
					const float *c = &r.picture[(y * W + x) * 4];
					worst = std::max(worst, std::fabs(stops(c) - stops(c - 4)));
					moved = std::max(moved, std::fabs(stops(c) - stops(&shown[(y * W + x) * 4])));
				}
			return worst;
		};
		float light = 0, moved = 0;
		const float now = roughness(built, light, moved);
		std::printf("     %s: light %.4f, largest jump in the sky %.1f%%, moved %.0f%%", d.name, light, (std::exp2(now) - 1) * 100, (std::exp2(moved) - 1) * 100);
		if (older != nullptr)
		{
			float l = 0, m = 0;
			const float before = roughness(older, l, m);
			std::printf(" (before: %.1f%%, moved %.0f%%)", (std::exp2(before) - 1) * 100, (std::exp2(m) - 1) * 100);
		}
		std::printf("\n");
		check(light < 0.029f && now < 0.03f && moved < 0.25f, d.name);
	}
	std::printf("%zu pictures, %d failed\n", std::size(SCENES) + std::size(DUSKS), failed);
	return failed ? 1 : 0;
}
