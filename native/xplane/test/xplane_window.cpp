// Developer-only: a Vulkan window named as X-Plane is, with OptiShade's real plugin loaded against a
// stand-in for X-Plane's plugin library. It draws the depth of a known scene (ground and spheres) from
// a moving camera, so Fusion Engine's depth and camera check has a known answer. Never shipped.
//
//   X-Plane.exe <frames> [pass|dynamic] [plain|reversed] [msaa] [fly] [big] [noplugin] [shot]   (shot: screen.bmp near the end)
//   fly: from the cockpit of an aircraft that flies and turns; big: 2560x1440. truth.txt gets the real motion at nine places.
//   scene: the picture shows the scene, with fine detail (else plain grey); look: from frame 1200 the pilot looks around quickly (5 degrees a frame at most), once the camera check has passed
//   msaa: 8 samples with a stencil and no shaders, drawn as small clears, as dynamic rendering does in X-Plane
#define VK_USE_PLATFORM_WIN32_KHR
#define VK_NO_PROTOTYPES
#include "fsr_shape_spv.h"
#include <Windows.h>
#include <dxgi1_2.h>
#include <vulkan/vulkan.h>
#include <ppl.h>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>

#pragma comment(lib, "user32.lib")
#pragma comment(lib, "dxgi.lib")
#pragma comment(lib, "gdi32.lib")

namespace
{
	uint32_t W = 1280, H = 720;
	constexpr float NEAR_PLANE = 0.0592f;
	int failures = 0;

	void check(VkResult r, const char *what)
	{
		if (r == VK_SUCCESS || r == VK_SUBOPTIMAL_KHR)
			return;
		std::printf("%s: %d\n", what, static_cast<int>(r));
		if (++failures > 5)
			std::exit(2);
	}

	struct Vec { double x, y, z; };
	double dot(const Vec &a, const Vec &b) { return a.x * b.x + a.y * b.y + a.z * b.z; }

	// Something that stands at a place and looks that way: rows right, up, back.
	struct Frame
	{
		Vec place, right, up, back;
		Vec to(const Vec &p) const
		{
			const Vec d = { p.x - place.x, p.y - place.y, p.z - place.z };
			return { dot(right, d), dot(up, d), dot(back, d) };
		}
		Vec from(const Vec &p) const
		{
			return { place.x + right.x * p.x + up.x * p.y + back.x * p.z, place.y + right.y * p.x + up.y * p.y + back.y * p.z, place.z + right.z * p.x + up.z * p.y + back.z * p.z };
		}
		Vec turn(const Vec &p) const { const Vec o = from(p); return { o.x - place.x, o.y - place.y, o.z - place.z }; }
	};

	Frame looking(const Vec &place, double pitch, double heading, double roll)
	{
		const double cp = std::cos(pitch), sp = std::sin(pitch), ch = std::cos(heading), sh = std::sin(heading), cr = std::cos(roll), sr = std::sin(roll);
		const Vec right = { ch, 0.0, sh }, up = { -sp * sh, cp, sp * ch };
		Frame f;
		f.place = place;
		f.right = { right.x * cr - up.x * sr, right.y * cr - up.y * sr, right.z * cr - up.z * sr };
		f.up = { up.x * cr + right.x * sr, up.y * cr + right.y * sr, up.z * cr + right.z * sr };
		f.back = { -sh * cp, -sp, ch * cp };
		return f;
	}

	struct View
	{
		Frame eye, aircraft;
		Vec head;
		double headPitch = 0.0, headHeading = 0.0, aircraftPitch = 0.0, aircraftHeading = 0.0, aircraftRoll = 0.0;
		bool inside = false;
	};

	double lookFactor = 1.0;

	View view_at(int frame, bool fly)
	{
		const double t = frame * 0.02;
		View v;
		if (!fly)
		{
			// A camera on a circle, looking at its middle, with a changing speed and height; the aircraft stands there.
			const double angle = t * 0.5 + 0.2 * std::sin(t * 1.7);
			v.eye = looking({ 30.0 * std::sin(angle), 6.0 + 2.0 * std::sin(t), 30.0 * std::cos(angle) }, -0.12 + 0.03 * std::sin(t * 0.9), -angle, 0.0);
			v.aircraft = looking({ 0.0, 200.0, 0.0 }, 0.0, 0.0, 0.0);
			return v;
		}
		// 60 m/s, turning and banking, the pilot looking around.
		v.inside = true;
		v.aircraftHeading = 0.25 * t;
		v.aircraftRoll = 0.35 + 0.1 * std::sin(t);
		v.aircraftPitch = 0.04 * std::sin(t * 0.7);
		const double radius = 60.0 / 0.25;
		v.aircraft = looking({ -radius * std::cos(v.aircraftHeading) + radius, 40.0 + 2.0 * std::sin(t * 0.5), -radius * std::sin(v.aircraftHeading) }, v.aircraftPitch, v.aircraftHeading, v.aircraftRoll);
		v.head = { -0.3, 0.6, -1.0 };
		v.headHeading = 0.35 * std::sin(t * 1.3 + 1.3 * (lookFactor - 1.0) * std::fmax(0.0, t - 24.0));
		v.headPitch = -0.2 + 0.1 * std::sin(t * 0.8);
		const Frame head = looking(v.head, v.headPitch, v.headHeading, 0.0);
		v.eye.place = v.aircraft.from(v.head);
		v.eye.right = v.aircraft.turn(head.right);
		v.eye.up = v.aircraft.turn(head.up);
		v.eye.back = v.aircraft.turn(head.back);
		return v;
	}

	// Distance along the ray to the scene, 0 for sky. own: it is the aircraft's.
	double hit(const View &v, const Vec &d, bool &own)
	{
		const Vec &o = v.eye.place;
		double best = 0.0;
		own = false;
		if (d.y < -1e-9)
			best = -o.y / d.y;
		for (int i = 0; i < 9; ++i)
		{
			const double a = i * 0.7;
			const Vec c = { (4.0 + i * 2.0) * std::sin(a), 2.0, (4.0 + i * 2.0) * std::cos(a) };
			const Vec oc = { o.x - c.x, o.y - c.y, o.z - c.z };
			const double b = dot(oc, d), disc = b * b - (dot(oc, oc) - 4.0);
			if (disc < 0.0)
				continue;
			const double t = -b - std::sqrt(disc);
			if (t > 0.01 && (best <= 0.0 || t < best))
				best = t;
		}
		if (v.inside)
		{
			// The panel below and in front, and two posts.
			const Vec from = v.aircraft.to(o);
			const Vec way = { dot(v.aircraft.right, d), dot(v.aircraft.up, d), dot(v.aircraft.back, d) };
			const auto take = [&](double t, double x, double y, double z) { (void)x; (void)y; (void)z; if (t > 0.02 && (best <= 0.0 || t < best)) { best = t; own = true; } };
			if (way.z < -1e-6)
			{
				const double t = (-1.9 - from.z) / way.z; // a wall 0.9 m ahead with a window in it
				const double x = from.x + way.x * t, y = from.y + way.y * t;
				if (std::abs(x) < 2.0 && y > -1.0 && y < 2.0 && (y < 0.45 || y > 1.1 || std::abs(x - 0.35) < 0.06 || std::abs(x + 1.1) < 0.06))
					take(t, x, y, 0.0);
			}
			if (way.y < -1e-6)
			{
				const double t = (-0.2 - from.y) / way.y; // the floor
				const double x = from.x + way.x * t, z = from.z + way.z * t;
				if (std::abs(x) < 2.0 && z > -1.9 && z < 1.0)
					take(t, x, 0.0, z);
			}
		}
		return best;
	}

	// The window as it is on screen.
	void save_screen(HWND window, const char *file)
	{
		RECT client = {};
		GetClientRect(window, &client);
		POINT at = { 0, 0 };
		ClientToScreen(window, &at);
		SetForegroundWindow(window);
		HDC screen = GetDC(nullptr), memory = CreateCompatibleDC(screen);
		BITMAPINFO info = {};
		info.bmiHeader = { sizeof(BITMAPINFOHEADER), client.right, -client.bottom, 1, 32, BI_RGB, 0, 0, 0, 0, 0 };
		void *bits = nullptr;
		HBITMAP bitmap = CreateDIBSection(screen, &info, DIB_RGB_COLORS, &bits, nullptr, 0);
		SelectObject(memory, bitmap);
		BitBlt(memory, 0, 0, client.right, client.bottom, screen, at.x, at.y, SRCCOPY);
		GdiFlush();
		BITMAPFILEHEADER header = { 0x4D42, 0, 0, 0, sizeof(BITMAPFILEHEADER) + sizeof(BITMAPINFOHEADER) };
		FILE *out = nullptr;
		if (fopen_s(&out, file, "wb") == 0)
		{
			std::fwrite(&header, sizeof(header), 1, out);
			std::fwrite(&info.bmiHeader, sizeof(BITMAPINFOHEADER), 1, out);
			std::fwrite(bits, 4, static_cast<size_t>(client.right) * client.bottom, out);
			std::fclose(out);
		}
	}

	struct Vk
	{
#define F(name) PFN_vk##name name = nullptr;
		F(GetInstanceProcAddr) F(GetDeviceProcAddr) F(CreateInstance) F(EnumeratePhysicalDevices) F(GetPhysicalDeviceProperties) F(CreateDevice) F(GetPhysicalDeviceMemoryProperties)
		F(CreateWin32SurfaceKHR) F(CreateSwapchainKHR) F(GetSwapchainImagesKHR) F(AcquireNextImageKHR) F(QueuePresentKHR) F(GetDeviceQueue) F(CreateCommandPool) F(AllocateCommandBuffers)
		F(CreateImage) F(GetImageMemoryRequirements) F(AllocateMemory) F(BindImageMemory) F(CreateImageView) F(CreateRenderPass2) F(CreateFramebuffer) F(CreateBuffer) F(GetBufferMemoryRequirements)
		F(BindBufferMemory) F(MapMemory) F(BeginCommandBuffer) F(EndCommandBuffer) F(CmdPipelineBarrier) F(CmdCopyBufferToImage) F(CmdBeginRenderPass) F(CmdEndRenderPass) F(CmdClearAttachments) F(CmdClearColorImage) F(CmdBeginRenderingKHR) F(CmdEndRenderingKHR)
		F(QueueSubmit) F(CreateFence) F(WaitForFences) F(ResetFences) F(CreateSemaphore) F(DeviceWaitIdle) F(CmdSetViewport) F(GetPhysicalDeviceSurfaceSupportKHR) F(GetPhysicalDeviceQueueFamilyProperties) F(DestroyDevice)
		F(CreateSampler) F(CreateDescriptorSetLayout) F(CreatePipelineLayout) F(CreateShaderModule) F(CreateComputePipelines) F(CreateDescriptorPool) F(AllocateDescriptorSets) F(UpdateDescriptorSets)
		F(CmdBindPipeline) F(CmdBindDescriptorSets) F(CmdDispatch)
#undef F
	} vk;

	uint32_t memory_type(VkPhysicalDevice gpu, uint32_t bits, VkMemoryPropertyFlags want)
	{
		VkPhysicalDeviceMemoryProperties p = {};
		vk.GetPhysicalDeviceMemoryProperties(gpu, &p);
		for (uint32_t i = 0; i < p.memoryTypeCount; ++i)
			if ((bits & (1u << i)) && (p.memoryTypes[i].propertyFlags & want) == want)
				return i;
		return 0;
	}
}

int main(int argc, char **argv)
{
	const int frames = argc > 1 ? std::atoi(argv[1]) : 600;
	bool dynamic = false, reversed = true, plugin = true, shot = false, msaa = false, fly = false, fsr = false, scene = false;
	for (int i = 2; i < argc; ++i)
	{
		if (!std::strcmp(argv[i], "dynamic")) dynamic = true;
		if (!std::strcmp(argv[i], "plain")) reversed = false;
		if (!std::strcmp(argv[i], "noplugin")) plugin = false;
		if (!std::strcmp(argv[i], "shot")) shot = true;
		if (!std::strcmp(argv[i], "fly")) fly = true;
		if (!std::strcmp(argv[i], "scene")) scene = true;
		if (!std::strcmp(argv[i], "look")) lookFactor = 8.0;
		if (!std::strcmp(argv[i], "outside")) SetEnvironmentVariableW(L"OPTISHADE_TEST_OUTSIDE", L"1");
		if (!std::strcmp(argv[i], "big")) { W = 2560; H = 1440; }
		if (!std::strcmp(argv[i], "msaa")) msaa = dynamic = true;
		if (!std::strcmp(argv[i], "fsr")) fsr = true; // an FSR-shaped upscale and sharpening step, as X-Plane's
	}

	IDXGIFactory1 *factory = nullptr; // keeps dxgi.dll in, as X-Plane does
	CreateDXGIFactory1(IID_PPV_ARGS(&factory));

	WNDCLASSW wc = {};
	wc.lpfnWndProc = DefWindowProcW;
	wc.hInstance = GetModuleHandleW(nullptr);
	wc.lpszClassName = L"OptiShadeXPlaneTest";
	RegisterClassW(&wc);
	RECT r = { 0, 0, LONG(W), LONG(H) };
	AdjustWindowRect(&r, WS_OVERLAPPEDWINDOW, FALSE);
	const HWND window = CreateWindowExW(0, wc.lpszClassName, L"OptiShade X-Plane test", WS_OVERLAPPEDWINDOW | WS_VISIBLE, 60, 60, r.right - r.left, r.bottom - r.top, nullptr, nullptr, wc.hInstance, nullptr);

	// The plugin, as X-Plane loads it.
	const HMODULE xplm = LoadLibraryW(L"XPLM_64.dll");
	auto fakeFrame = reinterpret_cast<void (*)(const float *, const float *, const float *, const float *, const float *)>(GetProcAddress(xplm, "FakeFrame"));
	auto fakeDrawn = reinterpret_cast<void (*)()>(GetProcAddress(xplm, "FakeDrawn"));
	HMODULE xpl = plugin ? LoadLibraryW(L"Resources\\plugins\\OptiShadeXPlane\\64\\win.xpl") : nullptr;
	if (xpl)
	{
		char name[256], signature[256], description[256];
		const int started = reinterpret_cast<int (*)(char *, char *, char *)>(GetProcAddress(xpl, "XPluginStart"))(name, signature, description);
		const int enabled = started ? reinterpret_cast<int (*)()>(GetProcAddress(xpl, "XPluginEnable"))() : 0;
		std::printf("plugin: %s, %s, started %d, enabled %d\n", name, signature, started, enabled);
	}
	else if (plugin)
		std::printf("plugin: not loaded\n");

	const HMODULE loader = LoadLibraryW(L"vulkan-1.dll");
	vk.GetInstanceProcAddr = reinterpret_cast<PFN_vkGetInstanceProcAddr>(GetProcAddress(loader, "vkGetInstanceProcAddr"));
	vk.CreateInstance = reinterpret_cast<PFN_vkCreateInstance>(vk.GetInstanceProcAddr(nullptr, "vkCreateInstance"));
	VkApplicationInfo app = { VK_STRUCTURE_TYPE_APPLICATION_INFO };
	app.apiVersion = VK_API_VERSION_1_3;
	const char *instanceExtensions[] = { "VK_KHR_surface", "VK_KHR_win32_surface" };
	VkInstanceCreateInfo ici = { VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO };
	ici.pApplicationInfo = &app;
	ici.enabledExtensionCount = 2;
	ici.ppEnabledExtensionNames = instanceExtensions;
	VkInstance instance = nullptr;
	check(vk.CreateInstance(&ici, nullptr, &instance), "CreateInstance");
#define I(name) vk.name = reinterpret_cast<PFN_vk##name>(vk.GetInstanceProcAddr(instance, "vk" #name));
	I(GetDeviceProcAddr) I(EnumeratePhysicalDevices) I(GetPhysicalDeviceProperties) I(CreateDevice) I(GetPhysicalDeviceMemoryProperties) I(CreateWin32SurfaceKHR) I(GetPhysicalDeviceSurfaceSupportKHR) I(GetPhysicalDeviceQueueFamilyProperties)
	// Some from the instance, as a loader library does first.
	I(CreateImage) I(CreateImageView)

	uint32_t count = 8;
	VkPhysicalDevice gpus[8] = {};
	vk.EnumeratePhysicalDevices(instance, &count, gpus);
	VkPhysicalDevice gpu = gpus[0];
	for (uint32_t i = 0; i < count; ++i)
	{
		VkPhysicalDeviceProperties p = {};
		vk.GetPhysicalDeviceProperties(gpus[i], &p);
		if (p.deviceType == VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU)
		{
			gpu = gpus[i];
			std::printf("gpu: %s\n", p.deviceName);
			break;
		}
	}
	VkSurfaceKHR surface = VK_NULL_HANDLE;
	VkWin32SurfaceCreateInfoKHR sci = { VK_STRUCTURE_TYPE_WIN32_SURFACE_CREATE_INFO_KHR };
	sci.hinstance = wc.hInstance;
	sci.hwnd = window;
	check(vk.CreateWin32SurfaceKHR(instance, &sci, nullptr, &surface), "CreateSurface");

	const float priority = 1.0f;
	VkDeviceQueueCreateInfo qci = { VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO };
	qci.queueCount = 1;
	qci.pQueuePriorities = &priority;
	const char *deviceExtensions[] = { "VK_KHR_swapchain", "VK_KHR_dynamic_rendering" };
	VkPhysicalDeviceVulkan13Features v13 = { VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_3_FEATURES };
	v13.dynamicRendering = VK_TRUE;
	VkDeviceCreateInfo dci = { VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO, &v13 };
	dci.queueCreateInfoCount = 1;
	dci.pQueueCreateInfos = &qci;
	dci.enabledExtensionCount = 2;
	dci.ppEnabledExtensionNames = deviceExtensions;
	VkDevice device = nullptr;
	check(vk.CreateDevice(gpu, &dci, nullptr, &device), "CreateDevice");
#define D(name) vk.name = reinterpret_cast<PFN_vk##name>(vk.GetDeviceProcAddr(device, "vk" #name)); if (!vk.name) std::printf("missing %s\n", #name);
	D(CreateSwapchainKHR) D(GetSwapchainImagesKHR) D(AcquireNextImageKHR) D(QueuePresentKHR) D(GetDeviceQueue) D(CreateCommandPool) D(AllocateCommandBuffers) D(GetImageMemoryRequirements) D(AllocateMemory) D(BindImageMemory)
	D(CreateRenderPass2) D(CreateFramebuffer) D(CreateBuffer) D(GetBufferMemoryRequirements) D(BindBufferMemory) D(MapMemory) D(BeginCommandBuffer) D(EndCommandBuffer) D(CmdPipelineBarrier)
	D(CmdSetViewport) D(CmdCopyBufferToImage) D(CmdBeginRenderPass) D(CmdEndRenderPass) D(CmdClearAttachments) D(CmdClearColorImage) D(CmdBeginRenderingKHR) D(CmdEndRenderingKHR) D(QueueSubmit) D(CreateFence) D(WaitForFences) D(ResetFences) D(CreateSemaphore) D(DeviceWaitIdle) D(DestroyDevice)
	D(CreateSampler) D(CreateDescriptorSetLayout) D(CreatePipelineLayout) D(CreateShaderModule) D(CreateComputePipelines) D(CreateDescriptorPool) D(AllocateDescriptorSets) D(UpdateDescriptorSets)
	D(CmdBindPipeline) D(CmdBindDescriptorSets) D(CmdDispatch)

	VkQueue queue = nullptr;
	vk.GetDeviceQueue(device, 0, 0, &queue);
	VkSwapchainCreateInfoKHR swap = { VK_STRUCTURE_TYPE_SWAPCHAIN_CREATE_INFO_KHR };
	swap.surface = surface;
	swap.minImageCount = 3;
	swap.imageFormat = VK_FORMAT_B8G8R8A8_UNORM;
	swap.imageColorSpace = VK_COLOR_SPACE_SRGB_NONLINEAR_KHR;
	swap.imageExtent = { W, H };
	swap.imageArrayLayers = 1;
	swap.imageUsage = VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT;
	swap.preTransform = VK_SURFACE_TRANSFORM_IDENTITY_BIT_KHR;
	swap.compositeAlpha = VK_COMPOSITE_ALPHA_OPAQUE_BIT_KHR;
	swap.presentMode = VK_PRESENT_MODE_FIFO_KHR;
	swap.clipped = VK_TRUE;
	VkSwapchainKHR swapchain = VK_NULL_HANDLE;
	check(vk.CreateSwapchainKHR(device, &swap, nullptr, &swapchain), "CreateSwapchain");
	uint32_t images = 8;
	VkImage backs[8] = {};
	vk.GetSwapchainImagesKHR(device, swapchain, &images, backs);

	// The depth, a shadow-map sized one that must not be taken for it, and the multisampled one.
	VkImage depths[3] = {};
	VkImageView depthViews[3] = {};
	for (int i = 0; i < 3; ++i)
	{
		VkImageCreateInfo info = { VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO };
		info.imageType = VK_IMAGE_TYPE_2D;
		info.format = i == 2 ? VK_FORMAT_D32_SFLOAT_S8_UINT : VK_FORMAT_D32_SFLOAT;
		info.extent = { i == 1 ? 2048u : W, i == 1 ? 2048u : H, 1 };
		info.mipLevels = info.arrayLayers = 1;
		info.samples = i == 2 ? VK_SAMPLE_COUNT_8_BIT : VK_SAMPLE_COUNT_1_BIT;
		info.usage = VK_IMAGE_USAGE_DEPTH_STENCIL_ATTACHMENT_BIT | VK_IMAGE_USAGE_SAMPLED_BIT | (i == 2 ? 0 : VK_IMAGE_USAGE_TRANSFER_DST_BIT);
		check(vk.CreateImage(device, &info, nullptr, &depths[i]), "CreateImage");
		VkMemoryRequirements need = {};
		vk.GetImageMemoryRequirements(device, depths[i], &need);
		VkMemoryAllocateInfo mai = { VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, nullptr, need.size, memory_type(gpu, need.memoryTypeBits, VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT) };
		VkDeviceMemory memory = VK_NULL_HANDLE;
		check(vk.AllocateMemory(device, &mai, nullptr, &memory), "AllocateMemory");
		check(vk.BindImageMemory(device, depths[i], memory, 0), "BindImageMemory");
		VkImageViewCreateInfo v = { VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO };
		v.image = depths[i];
		v.viewType = VK_IMAGE_VIEW_TYPE_2D;
		v.format = info.format;
		v.subresourceRange = { VK_IMAGE_ASPECT_DEPTH_BIT, 0, 1, 0, 1 };
		check(vk.CreateImageView(device, &v, nullptr, &depthViews[i]), "CreateImageView");
	}

	// Depth-only passes, plus the swap chain's picture.
	VkRenderPass renderPass = VK_NULL_HANDLE;
	VkFramebuffer framebuffers[2] = {};
	{
		VkAttachmentDescription2 a = { VK_STRUCTURE_TYPE_ATTACHMENT_DESCRIPTION_2 };
		a.format = VK_FORMAT_D32_SFLOAT;
		a.samples = VK_SAMPLE_COUNT_1_BIT;
		a.loadOp = VK_ATTACHMENT_LOAD_OP_LOAD;
		a.storeOp = VK_ATTACHMENT_STORE_OP_STORE;
		a.stencilLoadOp = VK_ATTACHMENT_LOAD_OP_DONT_CARE;
		a.stencilStoreOp = VK_ATTACHMENT_STORE_OP_DONT_CARE;
		a.initialLayout = VK_IMAGE_LAYOUT_DEPTH_STENCIL_ATTACHMENT_OPTIMAL;
		a.finalLayout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
		VkAttachmentReference2 ref = { VK_STRUCTURE_TYPE_ATTACHMENT_REFERENCE_2, nullptr, 0, VK_IMAGE_LAYOUT_DEPTH_STENCIL_ATTACHMENT_OPTIMAL, VK_IMAGE_ASPECT_DEPTH_BIT };
		VkSubpassDescription2 sub = { VK_STRUCTURE_TYPE_SUBPASS_DESCRIPTION_2 };
		sub.pipelineBindPoint = VK_PIPELINE_BIND_POINT_GRAPHICS;
		sub.pDepthStencilAttachment = &ref;
		VkRenderPassCreateInfo2 info = { VK_STRUCTURE_TYPE_RENDER_PASS_CREATE_INFO_2 };
		info.attachmentCount = 1;
		info.pAttachments = &a;
		info.subpassCount = 1;
		info.pSubpasses = &sub;
		check(vk.CreateRenderPass2(device, &info, nullptr, &renderPass), "CreateRenderPass2");
		for (int i = 0; i < 2; ++i)
		{
			VkFramebufferCreateInfo f = { VK_STRUCTURE_TYPE_FRAMEBUFFER_CREATE_INFO };
			f.renderPass = renderPass;
			f.attachmentCount = 1;
			f.pAttachments = &depthViews[i];
			f.width = i ? 2048 : W;
			f.height = i ? 2048 : H;
			f.layers = 1;
			check(vk.CreateFramebuffer(device, &f, nullptr, &framebuffers[i]), "CreateFramebuffer");
		}
	}

	VkBuffer buffer = VK_NULL_HANDLE;
	float *pixels = nullptr;
	{
		VkBufferCreateInfo info = { VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO };
		info.size = W * H * 8; // depth, then the picture
		info.usage = VK_BUFFER_USAGE_TRANSFER_SRC_BIT;
		check(vk.CreateBuffer(device, &info, nullptr, &buffer), "CreateBuffer");
		VkMemoryRequirements need = {};
		vk.GetBufferMemoryRequirements(device, buffer, &need);
		VkMemoryAllocateInfo mai = { VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, nullptr, need.size, memory_type(gpu, need.memoryTypeBits, VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT) };
		VkDeviceMemory memory = VK_NULL_HANDLE;
		check(vk.AllocateMemory(device, &mai, nullptr, &memory), "AllocateMemory");
		check(vk.BindBufferMemory(device, buffer, memory, 0), "BindBufferMemory");
		check(vk.MapMemory(device, memory, 0, VK_WHOLE_SIZE, 0, reinterpret_cast<void **>(&pixels)), "MapMemory");
	}

	// X-Plane's FSR steps, by shape: upscale from half size, then sharpen at full size, then a later pass (its 2D panels).
	struct FsrStep
	{
		VkImage image = VK_NULL_HANDLE;
		VkImageView view = VK_NULL_HANDLE, flat = VK_NULL_HANDLE;
	} fsrImages[4];
	VkPipeline fsrPipeline = VK_NULL_HANDLE;
	VkPipelineLayout fsrLayout = VK_NULL_HANDLE;
	VkDescriptorSet fsrSets[2] = {};
	if (fsr)
	{
		// 0: the scene at half size, 1: upscaled, 2: sharpened, 3: a small picture the later pass draws into.
		for (int i = 0; i < 4; ++i)
		{
			VkImageCreateInfo info = { VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO };
			info.imageType = VK_IMAGE_TYPE_2D;
			info.format = i == 3 ? VK_FORMAT_B8G8R8A8_UNORM : VK_FORMAT_R16G16B16A16_SFLOAT;
			info.extent = { i == 0 ? W / 2 : i == 3 ? 64u : W, i == 0 ? H / 2 : i == 3 ? 64u : H, 1 };
			info.mipLevels = info.arrayLayers = 1;
			info.samples = VK_SAMPLE_COUNT_1_BIT;
			info.usage = i == 0 ? VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT
			             : i == 1 ? VK_IMAGE_USAGE_STORAGE_BIT | VK_IMAGE_USAGE_SAMPLED_BIT
			             : i == 2 ? VK_IMAGE_USAGE_STORAGE_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT
			                      : VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT;
			check(vk.CreateImage(device, &info, nullptr, &fsrImages[i].image), "CreateImage fsr");
			VkMemoryRequirements need = {};
			vk.GetImageMemoryRequirements(device, fsrImages[i].image, &need);
			VkMemoryAllocateInfo mai = { VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, nullptr, need.size, memory_type(gpu, need.memoryTypeBits, VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT) };
			VkDeviceMemory memory = VK_NULL_HANDLE;
			check(vk.AllocateMemory(device, &mai, nullptr, &memory), "AllocateMemory fsr");
			check(vk.BindImageMemory(device, fsrImages[i].image, memory, 0), "BindImageMemory fsr");
			VkImageViewCreateInfo v = { VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO };
			v.image = fsrImages[i].image;
			v.viewType = i == 3 ? VK_IMAGE_VIEW_TYPE_2D : VK_IMAGE_VIEW_TYPE_2D_ARRAY;
			v.format = info.format;
			v.subresourceRange = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
			check(vk.CreateImageView(device, &v, nullptr, &fsrImages[i].view), "CreateImageView fsr");
		}
		VkSamplerCreateInfo sampler = { VK_STRUCTURE_TYPE_SAMPLER_CREATE_INFO };
		sampler.magFilter = sampler.minFilter = VK_FILTER_LINEAR;
		VkSampler linear = VK_NULL_HANDLE;
		check(vk.CreateSampler(device, &sampler, nullptr, &linear), "CreateSampler");
		VkBuffer constants = VK_NULL_HANDLE;
		{
			VkBufferCreateInfo info = { VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO };
			info.size = 80;
			info.usage = VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT;
			check(vk.CreateBuffer(device, &info, nullptr, &constants), "CreateBuffer fsr");
			VkMemoryRequirements need = {};
			vk.GetBufferMemoryRequirements(device, constants, &need);
			VkMemoryAllocateInfo mai = { VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, nullptr, need.size, memory_type(gpu, need.memoryTypeBits, VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT) };
			VkDeviceMemory memory = VK_NULL_HANDLE;
			check(vk.AllocateMemory(device, &mai, nullptr, &memory), "AllocateMemory fsr constants");
			check(vk.BindBufferMemory(device, constants, memory, 0), "BindBufferMemory fsr");
		}
		const VkDescriptorSetLayoutBinding bindings[4] = {
			{ 0, VK_DESCRIPTOR_TYPE_SAMPLER, 1, VK_SHADER_STAGE_COMPUTE_BIT, nullptr },
			{ 1, VK_DESCRIPTOR_TYPE_SAMPLED_IMAGE, 1, VK_SHADER_STAGE_COMPUTE_BIT, nullptr },
			{ 2, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE, 1, VK_SHADER_STAGE_COMPUTE_BIT, nullptr },
			{ 3, VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER, 1, VK_SHADER_STAGE_COMPUTE_BIT, nullptr },
		};
		VkDescriptorSetLayoutCreateInfo dsl = { VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO };
		dsl.bindingCount = 4;
		dsl.pBindings = bindings;
		VkDescriptorSetLayout setLayout = VK_NULL_HANDLE;
		check(vk.CreateDescriptorSetLayout(device, &dsl, nullptr, &setLayout), "CreateDescriptorSetLayout");
		VkPipelineLayoutCreateInfo pl = { VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO };
		pl.setLayoutCount = 1;
		pl.pSetLayouts = &setLayout;
		check(vk.CreatePipelineLayout(device, &pl, nullptr, &fsrLayout), "CreatePipelineLayout");
		VkShaderModuleCreateInfo smi = { VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO };
		smi.codeSize = sizeof(FSR_SHAPE_SPV);
		smi.pCode = FSR_SHAPE_SPV;
		VkShaderModule module = VK_NULL_HANDLE;
		check(vk.CreateShaderModule(device, &smi, nullptr, &module), "CreateShaderModule");
		VkComputePipelineCreateInfo cpi = { VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO };
		cpi.stage = { VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO, nullptr, 0, VK_SHADER_STAGE_COMPUTE_BIT, module, "main" };
		cpi.layout = fsrLayout;
		check(vk.CreateComputePipelines(device, VK_NULL_HANDLE, 1, &cpi, nullptr, &fsrPipeline), "CreateComputePipelines");
		const VkDescriptorPoolSize sizes[4] = { { VK_DESCRIPTOR_TYPE_SAMPLER, 2 }, { VK_DESCRIPTOR_TYPE_SAMPLED_IMAGE, 2 }, { VK_DESCRIPTOR_TYPE_STORAGE_IMAGE, 2 }, { VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER, 2 } };
		VkDescriptorPoolCreateInfo dp = { VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO };
		dp.maxSets = 2;
		dp.poolSizeCount = 4;
		dp.pPoolSizes = sizes;
		VkDescriptorPool descriptorPool = VK_NULL_HANDLE;
		check(vk.CreateDescriptorPool(device, &dp, nullptr, &descriptorPool), "CreateDescriptorPool");
		const VkDescriptorSetLayout both[2] = { setLayout, setLayout };
		VkDescriptorSetAllocateInfo dsa = { VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO, nullptr, descriptorPool, 2, both };
		check(vk.AllocateDescriptorSets(device, &dsa, fsrSets), "AllocateDescriptorSets");
		for (int set = 0; set < 2; ++set)
		{
			const VkDescriptorImageInfo samplerInfo = { linear, VK_NULL_HANDLE, VK_IMAGE_LAYOUT_UNDEFINED };
			const VkDescriptorImageInfo input = { VK_NULL_HANDLE, fsrImages[set].view, set ? VK_IMAGE_LAYOUT_GENERAL : VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL };
			const VkDescriptorImageInfo output = { VK_NULL_HANDLE, fsrImages[set + 1].view, VK_IMAGE_LAYOUT_GENERAL };
			const VkDescriptorBufferInfo block = { constants, 0, 80 };
			VkWriteDescriptorSet writes[4] = {};
			for (int w = 0; w < 4; ++w)
			{
				writes[w].sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
				writes[w].dstSet = fsrSets[set];
				writes[w].dstBinding = uint32_t(w);
				writes[w].descriptorCount = 1;
				writes[w].descriptorType = bindings[w].descriptorType;
			}
			writes[0].pImageInfo = &samplerInfo;
			writes[1].pImageInfo = &input;
			writes[2].pImageInfo = &output;
			writes[3].pBufferInfo = &block;
			vk.UpdateDescriptorSets(device, 4, writes, 0, nullptr);
		}
		std::printf("fsr: upscale %ux%u to %ux%u, then sharpen, then a later pass\n", W / 2, H / 2, W, H);
	}

	VkCommandPoolCreateInfo pci = { VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO, nullptr, VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT, 0 };
	VkCommandPool pool = VK_NULL_HANDLE;
	check(vk.CreateCommandPool(device, &pci, nullptr, &pool), "CreateCommandPool");
	VkCommandBufferAllocateInfo cai = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO, nullptr, pool, VK_COMMAND_BUFFER_LEVEL_PRIMARY, 1 };
	VkCommandBuffer commands = nullptr;
	check(vk.AllocateCommandBuffers(device, &cai, &commands), "AllocateCommandBuffers");
	VkFenceCreateInfo fci = { VK_STRUCTURE_TYPE_FENCE_CREATE_INFO };
	VkFence fence = VK_NULL_HANDLE;
	check(vk.CreateFence(device, &fci, nullptr, &fence), "CreateFence");
	VkSemaphoreCreateInfo seci = { VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO };
	VkSemaphore acquired = VK_NULL_HANDLE, done[8] = {};
	check(vk.CreateSemaphore(device, &seci, nullptr, &acquired), "CreateSemaphore");
	for (auto &s : done)
		check(vk.CreateSemaphore(device, &seci, nullptr, &s), "CreateSemaphore");

	const float f5 = 2.7906f, f0 = f5 * H / W;
	FILE *truth = nullptr;
	fopen_s(&truth, "truth.txt", "w");
	for (int frame = 0; frame < frames; ++frame)
	{
		MSG message;
		while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE))
			DispatchMessageW(&message);

		const View v = view_at(frame, fly), last = view_at(frame - 1, fly);
		float world[16] = {}, projection[16] = {};
		const Vec rowsOf[3] = { v.eye.right, v.eye.up, v.eye.back };
		for (int i = 0; i < 3; ++i)
		{
			world[i] = float(rowsOf[i].x);
			world[4 + i] = float(rowsOf[i].y);
			world[8 + i] = float(rowsOf[i].z);
			world[12 + i] = float(-dot(rowsOf[i], v.eye.place));
		}
		world[15] = 1.0f;
		projection[0] = f0;
		projection[5] = f5;
		projection[10] = -1.0f;
		projection[11] = -1.0f;
		projection[14] = -NEAR_PLANE;
		constexpr double DEGREES = 180.0 / 3.14159265358979323846;
		const double pitch = std::asin(-v.eye.back.y), heading = std::atan2(-v.eye.back.x, v.eye.back.z), roll = std::asin(-v.eye.right.y / std::cos(pitch));
		const float camera[7] = { float(v.eye.place.x), float(v.eye.place.y), float(v.eye.place.z), float(pitch * DEGREES), float(heading * DEGREES), float(roll * DEGREES), 1.0f };
		const float aircraft[6] = { float(v.aircraft.place.x), float(v.aircraft.place.y), float(v.aircraft.place.z), float(v.aircraftPitch * DEGREES), float(v.aircraftHeading * DEGREES), float(v.aircraftRoll * DEGREES) };
		const float head[6] = { float(v.head.x), float(v.head.y), float(v.head.z), float(v.headPitch * DEGREES), float(v.headHeading * DEGREES), 0.0f };
		if (fakeFrame)
			fakeFrame(world, projection, camera, aircraft, head);

		const auto ray = [&](double x, double y, double &length) {
			const double ex = (2.0 * x / W - 1.0) / f0, ey = (1.0 - 2.0 * y / H) / f5;
			Vec d = { v.eye.right.x * ex + v.eye.up.x * ey - v.eye.back.x, v.eye.right.y * ex + v.eye.up.y * ey - v.eye.back.y, v.eye.right.z * ex + v.eye.up.z * ey - v.eye.back.z };
			length = std::sqrt(dot(d, d));
			return Vec { d.x / length, d.y / length, d.z / length };
		};
		concurrency::parallel_for(0u, H, [&](uint32_t y) {
			for (uint32_t x = 0; x < W; x += 1)
			{
				double length = 0.0;
				bool own = false;
				const double t = hit(v, ray(x + 0.5, y + 0.5, length), own);
				const double distance = t / length; // along the camera's direction
				const double value = t <= 0.0 || distance > 20000.0 ? 0.0 : NEAR_PLANE / distance;
				pixels[y * W + x] = float(reversed ? value : 1.0 - value);
				if (!scene)
					continue;
				// Lines and small marks: on the aircraft where they are on it, on the ground and the spheres in the world.
				const Vec d = ray(x + 0.5, y + 0.5, length);
				double r = 0.45, g = 0.6, b = 0.8;
				if (t > 0.0)
				{
					Vec p = { v.eye.place.x + d.x * t, v.eye.place.y + d.y * t, v.eye.place.z + d.z * t };
					if (own)
						p = v.aircraft.to(p);
					const double cell = own ? 0.05 : 4.0, u = p.x / cell, w = (own ? p.y + p.z : p.z) / cell;
					const double iu = std::floor(u), iw = std::floor(w), fu = u - iu, fw = w - iw;
					const unsigned mark = static_cast<unsigned>(static_cast<int>(iu) * 73856093 ^ static_cast<int>(iw) * 19349663) >> 3;
					const bool line = fu < 0.06 || fw < 0.06, dot = std::hypot(fu - 0.5, fw - 0.5) < 0.12 + 0.05 * (mark % 4);
					r = g = b = own ? 0.12 : 0.55;
					if (line)
						r = g = b = own ? 0.4 : 0.8;
					else if (dot)
						r = mark & 1 ? 0.9 : 0.2, g = mark & 2 ? 0.9 : 0.3, b = mark & 4 ? 0.9 : 0.2;
				}
				const auto byte = [](double value) { return static_cast<uint32_t>(value * 255.0); };
				reinterpret_cast<uint32_t *>(pixels)[W * H + y * W + x] = byte(b) | byte(g) << 8 | byte(r) << 16 | 0xff000000u;
			}
		});
		// The real motion, from where each of nine points is to where it was.
		if (truth)
		{
			std::fprintf(truth, "%d", frame);
			for (int gy = 0; gy < 3; ++gy)
				for (int gx = 0; gx < 3; ++gx)
				{
					const double x = uint32_t((gx + 0.5) * W / 3) + 0.5, y = uint32_t((gy + 0.5) * H / 3) + 0.5;
					double length = 0.0;
					bool own = false;
					const Vec d = ray(x, y, length);
					double t = hit(v, d, own);
					const bool sky = t <= 0.0;
					if (sky)
						t = 1e7;
					Vec p = { v.eye.place.x + d.x * t, v.eye.place.y + d.y * t, v.eye.place.z + d.z * t };
					if (own)
						p = last.aircraft.from(v.aircraft.to(p));
					const Vec q = last.eye.to(p);
					std::fprintf(truth, " %.2f,%.2f", ((f0 * q.x / -q.z) + 1.0) * 0.5 * W - x, (1.0 - (f5 * q.y / -q.z)) * 0.5 * H - y);
				}
			std::fprintf(truth, "\n");
		}
		if (fakeDrawn)
			fakeDrawn();

		uint32_t index = 0;
		check(vk.AcquireNextImageKHR(device, swapchain, UINT64_MAX, acquired, VK_NULL_HANDLE, &index), "Acquire");
		VkCommandBufferBeginInfo begin = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, nullptr, VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT };
		vk.BeginCommandBuffer(commands, &begin);
		const auto barrier = [&](VkImage image, VkImageAspectFlags aspect, VkImageLayout from, VkImageLayout to) {
			VkImageMemoryBarrier b = { VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER };
			b.srcAccessMask = VK_ACCESS_MEMORY_WRITE_BIT;
			b.dstAccessMask = VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT;
			b.oldLayout = from;
			b.newLayout = to;
			b.srcQueueFamilyIndex = b.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
			b.image = image;
			b.subresourceRange = { aspect, 0, 1, 0, 1 };
			vk.CmdPipelineBarrier(commands, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT, 0, 0, nullptr, 0, nullptr, 1, &b);
		};
		barrier(depths[0], VK_IMAGE_ASPECT_DEPTH_BIT, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
		VkBufferImageCopy region = {};
		region.imageSubresource = { VK_IMAGE_ASPECT_DEPTH_BIT, 0, 0, 1 };
		region.imageExtent = { W, H, 1 };
		vk.CmdCopyBufferToImage(commands, buffer, depths[0], VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &region);
		barrier(depths[0], VK_IMAGE_ASPECT_DEPTH_BIT, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_DEPTH_STENCIL_ATTACHMENT_OPTIMAL);
		barrier(depths[1], VK_IMAGE_ASPECT_DEPTH_BIT, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_DEPTH_STENCIL_ATTACHMENT_OPTIMAL);
		for (int i = 1; i >= (msaa ? 1 : 0); --i)
		{
			const VkExtent2D extent = { i ? 2048u : W, i ? 2048u : H };
			if (dynamic)
			{
				VkRenderingAttachmentInfo a = { VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO };
				a.imageView = depthViews[i];
				a.imageLayout = VK_IMAGE_LAYOUT_DEPTH_STENCIL_ATTACHMENT_OPTIMAL;
				a.loadOp = VK_ATTACHMENT_LOAD_OP_LOAD;
				a.storeOp = VK_ATTACHMENT_STORE_OP_STORE;
				VkRenderingInfo info = { VK_STRUCTURE_TYPE_RENDERING_INFO };
				info.renderArea.extent = extent;
				info.layerCount = 1;
				info.pDepthAttachment = &a;
				vk.CmdBeginRenderingKHR(commands, &info);
				// As X-Plane does: the viewport set inside the scene pass (stage 3 shifts it).
				const VkViewport viewport = { 0.0f, 0.0f, float(extent.width), float(extent.height), 0.0f, 1.0f };
				vk.CmdSetViewport(commands, 0, 1, &viewport);
				vk.CmdEndRenderingKHR(commands);
			}
			else
			{
				VkRenderPassBeginInfo info = { VK_STRUCTURE_TYPE_RENDER_PASS_BEGIN_INFO };
				info.renderPass = renderPass;
				info.framebuffer = framebuffers[i];
				info.renderArea.extent = extent;
				vk.CmdBeginRenderPass(commands, &info, VK_SUBPASS_CONTENTS_INLINE);
				vk.CmdEndRenderPass(commands);
			}
		}
		if (msaa)
		{
			const VkImageAspectFlags both = VK_IMAGE_ASPECT_DEPTH_BIT | VK_IMAGE_ASPECT_STENCIL_BIT;
			barrier(depths[2], both, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_DEPTH_STENCIL_ATTACHMENT_OPTIMAL);
			for (int pass = 0; pass < 3; ++pass)
			{
				VkRenderingAttachmentInfo a = { VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO };
				a.imageView = depthViews[2];
				a.imageLayout = pass == 2 ? VK_IMAGE_LAYOUT_DEPTH_READ_ONLY_STENCIL_ATTACHMENT_OPTIMAL : VK_IMAGE_LAYOUT_DEPTH_STENCIL_ATTACHMENT_OPTIMAL;
				a.loadOp = pass ? VK_ATTACHMENT_LOAD_OP_LOAD : VK_ATTACHMENT_LOAD_OP_CLEAR;
				a.storeOp = VK_ATTACHMENT_STORE_OP_STORE;
				a.clearValue.depthStencil.depth = reversed ? 0.0f : 1.0f;
				VkRenderingInfo info = { VK_STRUCTURE_TYPE_RENDERING_INFO };
				info.renderArea.extent = { W, H };
				info.layerCount = 1;
				info.pDepthAttachment = &a;
				if (pass == 2)
					barrier(depths[2], both, VK_IMAGE_LAYOUT_DEPTH_STENCIL_ATTACHMENT_OPTIMAL, VK_IMAGE_LAYOUT_DEPTH_READ_ONLY_STENCIL_ATTACHMENT_OPTIMAL);
				vk.CmdBeginRenderingKHR(commands, &info);
				if (pass == 1)
					for (uint32_t y = 0; y < H; y += 2)
						for (uint32_t x = 0; x < W; x += 8)
						{
							VkClearAttachment clear = { VK_IMAGE_ASPECT_DEPTH_BIT, 0, {} };
							clear.clearValue.depthStencil.depth = pixels[(y + (y & 1)) * W + x + 4];
							const VkClearRect rect = { { { static_cast<int32_t>(x), static_cast<int32_t>(y) }, { 8, 2 } }, 0, 1 };
							vk.CmdClearAttachments(commands, 1, &clear, 1, &rect);
						}
				vk.CmdEndRenderingKHR(commands);
			}
		}
		if (fsr)
		{
			barrier(fsrImages[0].image, VK_IMAGE_ASPECT_COLOR_BIT, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
			const VkClearColorValue scene = { { 0.3f, 0.5f, 0.7f, 1.0f } };
			const VkImageSubresourceRange colour = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
			vk.CmdClearColorImage(commands, fsrImages[0].image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, &scene, 1, &colour);
			barrier(fsrImages[0].image, VK_IMAGE_ASPECT_COLOR_BIT, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
			barrier(fsrImages[1].image, VK_IMAGE_ASPECT_COLOR_BIT, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_GENERAL);
			barrier(fsrImages[2].image, VK_IMAGE_ASPECT_COLOR_BIT, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_GENERAL);
			vk.CmdBindPipeline(commands, VK_PIPELINE_BIND_POINT_COMPUTE, fsrPipeline);
			for (int set = 0; set < 2; ++set)
			{
				vk.CmdBindDescriptorSets(commands, VK_PIPELINE_BIND_POINT_COMPUTE, fsrLayout, 0, 1, &fsrSets[set], 0, nullptr);
				vk.CmdDispatch(commands, (W + 15) / 16, (H + 15) / 16, 1);
				barrier(fsrImages[1].image, VK_IMAGE_ASPECT_COLOR_BIT, VK_IMAGE_LAYOUT_GENERAL, VK_IMAGE_LAYOUT_GENERAL);
			}
			// A later pass in the same command buffer, as X-Plane draws its panels after FSR.
			barrier(fsrImages[3].image, VK_IMAGE_ASPECT_COLOR_BIT, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
			VkRenderingAttachmentInfo a = { VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO };
			a.imageView = fsrImages[3].view;
			a.imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL;
			a.loadOp = VK_ATTACHMENT_LOAD_OP_CLEAR;
			a.storeOp = VK_ATTACHMENT_STORE_OP_STORE;
			VkRenderingInfo info = { VK_STRUCTURE_TYPE_RENDERING_INFO };
			info.renderArea.extent = { 64, 64 };
			info.layerCount = 1;
			info.colorAttachmentCount = 1;
			info.pColorAttachments = &a;
			vk.CmdBeginRenderingKHR(commands, &info);
			vk.CmdEndRenderingKHR(commands);
		}
		barrier(backs[index], VK_IMAGE_ASPECT_COLOR_BIT, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
		VkClearColorValue grey = { { 0.2f + 0.1f * float(std::sin(frame * 0.05)), 0.3f, 0.4f, 1.0f } };
		const VkImageSubresourceRange all = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
		vk.CmdClearColorImage(commands, backs[index], VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, &grey, 1, &all);
		if (scene)
		{
			VkBufferImageCopy copy = {};
			copy.bufferOffset = VkDeviceSize(W) * H * 4;
			copy.imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 };
			copy.imageExtent = { W, H, 1 };
			vk.CmdCopyBufferToImage(commands, buffer, backs[index], VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &copy);
		}
		barrier(backs[index], VK_IMAGE_ASPECT_COLOR_BIT, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_PRESENT_SRC_KHR);
		check(vk.EndCommandBuffer(commands), "EndCommandBuffer");
		const VkPipelineStageFlags stage = VK_PIPELINE_STAGE_ALL_COMMANDS_BIT;
		VkSubmitInfo submit = { VK_STRUCTURE_TYPE_SUBMIT_INFO };
		submit.waitSemaphoreCount = 1;
		submit.pWaitSemaphores = &acquired;
		submit.pWaitDstStageMask = &stage;
		submit.commandBufferCount = 1;
		submit.pCommandBuffers = &commands;
		submit.signalSemaphoreCount = 1;
		submit.pSignalSemaphores = &done[index];
		check(vk.QueueSubmit(queue, 1, &submit, fence), "QueueSubmit");
		check(vk.WaitForFences(device, 1, &fence, VK_TRUE, UINT64_MAX), "WaitForFences");
		vk.ResetFences(device, 1, &fence);
		VkPresentInfoKHR present = { VK_STRUCTURE_TYPE_PRESENT_INFO_KHR };
		present.waitSemaphoreCount = 1;
		present.pWaitSemaphores = &done[index];
		present.swapchainCount = 1;
		present.pSwapchains = &swapchain;
		present.pImageIndices = &index;
		check(vk.QueuePresentKHR(queue, &present), "Present");
		if (shot && frame == frames - 5)
			save_screen(window, "screen.bmp");
	}
	vk.DeviceWaitIdle(device);
	if (xpl)
	{
		reinterpret_cast<void (*)()>(GetProcAddress(xpl, "XPluginDisable"))();
		reinterpret_cast<void (*)()>(GetProcAddress(xpl, "XPluginStop"))();
	}
	if (truth)
		std::fclose(truth);
	std::printf("done, %d failures\n", failures);
	std::fflush(stdout);
	TerminateProcess(GetCurrentProcess(), failures ? 1 : 0);
	return 0;
}
