// Developer-only: a plain Vulkan window for checking Fusion Engine without a game.
// Fusion Engine sits beside it as winmm.dll, as in a real install. It scrolls a pattern through a
// swap chain for a set number of frames and exits. Never shipped.
//
//   OptiShadeFusionTestVk.exe <frames> [resize|-] [screen.bmp]   (resize: the swap chain is made again half way)
//
// OPTISHADE_TEST_SIZE=<width>x<height>, OPTISHADE_TEST_VSYNC=0, OPTISHADE_TEST_VULKAN=<minor version, default 3>
// OPTISHADE_TEST_SRGB=1: an sRGB picture, as X-Plane 12 uses.
// OPTISHADE_TEST_LOAD=<full-screen draws a frame while heavy>, OPTISHADE_TEST_HEAVY=<seconds>, then as long light, and so on.
// OPTISHADE_TEST_CPU=<milliseconds>: a frame takes the rest of the PC at least this long, as in a game the card doesn't hold up.
// OPTISHADE_TEST_STOP=<frame>: the swap chain is destroyed there and made again without the old one.
// OPTISHADE_TEST_DLSS=1: the picture goes through the window's own DLSS (same size), as Red Dead Redemption 2's does in
// Vulkan: the way there to the game's own upscaler and the neural model after it.
// With OPTISHADE_TEST_NR_DIRECT=1 (read by Fusion Engine) the model starts as on a card NVIDIA's driver refuses.
#define VK_USE_PLATFORM_WIN32_KHR
#define VK_NO_PROTOTYPES
#include <Windows.h>
#include <mmsystem.h>
#include <dxgi1_2.h>
#include <dbghelp.h>
#include <vulkan/vulkan.h>
#include <nvsdk_ngx.h>
#include <nvsdk_ngx_vk.h>
#include <nvsdk_ngx_helpers_vk.h>
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#pragma comment(lib, "user32.lib")
#pragma comment(lib, "gdi32.lib")
#pragma comment(lib, "winmm.lib")
#pragma comment(lib, "dxgi.lib")
#pragma comment(lib, "dbghelp.lib")

namespace
{
	uint32_t WIDTH = 1280, HEIGHT = 800;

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

	// A crash leaves crash.dmp in the working folder.
	LONG WINAPI save_dump(EXCEPTION_POINTERS *error)
	{
		HANDLE file = CreateFileW(L"crash.dmp", GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, 0, nullptr);
		MINIDUMP_EXCEPTION_INFORMATION info = { GetCurrentThreadId(), error, FALSE };
		MiniDumpWriteDump(GetCurrentProcess(), GetCurrentProcessId(), file, static_cast<MINIDUMP_TYPE>(MiniDumpNormal | MiniDumpWithIndirectlyReferencedMemory), &info, nullptr, nullptr);
		CloseHandle(file);
		return EXCEPTION_EXECUTE_HANDLER;
	}

	int number(const char *name, int fallback)
	{
		char text[16] = {};
		return GetEnvironmentVariableA(name, text, sizeof(text)) ? std::atoi(text) : fallback;
	}

	[[noreturn]] void fail(const char *what, VkResult result)
	{
		std::fprintf(stderr, "%s failed (%d)\n", what, static_cast<int>(result));
		std::exit(2);
	}

	void ok(VkResult result, const char *what)
	{
		if (result != VK_SUCCESS)
			fail(what, result);
	}
}

#define VK_INSTANCE(name) const auto name = reinterpret_cast<PFN_##name>(vkGetInstanceProcAddr(instance, #name))
#define VK_DEVICE(name) const auto name = reinterpret_cast<PFN_##name>(vkGetDeviceProcAddr(device, #name))

int main(int argc, char **argv)
{
	// OPTISHADE_TEST_LOAD=<dll>: loaded first, as an overlay is (Steam's: GameOverlayRenderer64.dll)
	wchar_t overlay[MAX_PATH] = {};
	if (GetEnvironmentVariableW(L"OPTISHADE_TEST_LOAD", overlay, MAX_PATH))
		std::printf("overlay %s\n", LoadLibraryW(overlay) ? "loaded" : "not loaded");
	timeBeginPeriod(1);
	std::setvbuf(stdout, nullptr, _IONBF, 0); // the last line before a crash is seen
	SetUnhandledExceptionFilter(save_dump);
	// Loaded at start, as X-Plane 12 does (Fusion Engine can be this file too).
	IDXGIFactory1 *factory = nullptr;
	CreateDXGIFactory1(IID_PPV_ARGS(&factory));
	const int frameLimit = argc > 1 ? std::atoi(argv[1]) : 600;
	char size[32] = {};
	unsigned int w = 0, h = 0;
	if (GetEnvironmentVariableA("OPTISHADE_TEST_SIZE", size, sizeof(size)) && sscanf_s(size, "%ux%u", &w, &h) == 2)
	{
		WIDTH = w;
		HEIGHT = h;
	}
	SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

	WNDCLASSW wc = {};
	wc.lpfnWndProc = window_proc;
	wc.hInstance = GetModuleHandleW(nullptr);
	wc.lpszClassName = L"OptiShadeFusionTestVk";
	wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
	RegisterClassW(&wc);
	RECT rect = { 0, 0, static_cast<LONG>(WIDTH), static_cast<LONG>(HEIGHT) };
	// A picture as large as the screen gets a window without a frame, as games use.
	const bool full = static_cast<int>(WIDTH) >= GetSystemMetrics(SM_CXSCREEN);
	const DWORD style = full ? WS_POPUP : WS_OVERLAPPEDWINDOW;
	AdjustWindowRect(&rect, style, FALSE);
	HWND window = CreateWindowW(wc.lpszClassName, L"OptiShade Fusion Engine test (Vulkan)", style | WS_VISIBLE, full ? 0 : CW_USEDEFAULT,
		full ? 0 : CW_USEDEFAULT, rect.right - rect.left, rect.bottom - rect.top, nullptr, nullptr, wc.hInstance, nullptr);

	const HMODULE loader = LoadLibraryW(L"vulkan-1.dll");
	const auto vkGetInstanceProcAddr = reinterpret_cast<PFN_vkGetInstanceProcAddr>(loader ? GetProcAddress(loader, "vkGetInstanceProcAddr") : nullptr);
	if (!vkGetInstanceProcAddr)
		return 2;
	VkInstance instance = VK_NULL_HANDLE;
	VK_INSTANCE(vkCreateInstance);
	VkApplicationInfo app = { VK_STRUCTURE_TYPE_APPLICATION_INFO };
	app.pApplicationName = "OptiShade Fusion Engine test";
	app.apiVersion = VK_MAKE_API_VERSION(0, 1, static_cast<uint32_t>(number("OPTISHADE_TEST_VULKAN", 3)), 0);
	const char *instanceExtensions[] = { VK_KHR_SURFACE_EXTENSION_NAME, VK_KHR_WIN32_SURFACE_EXTENSION_NAME };
	VkInstanceCreateInfo instanceInfo = { VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO };
	instanceInfo.pApplicationInfo = &app;
	instanceInfo.enabledExtensionCount = 2;
	instanceInfo.ppEnabledExtensionNames = instanceExtensions;
	ok(vkCreateInstance(&instanceInfo, nullptr, &instance), "vkCreateInstance");

	VK_INSTANCE(vkGetDeviceProcAddr);
	VK_INSTANCE(vkEnumeratePhysicalDevices);
	VK_INSTANCE(vkGetPhysicalDeviceProperties);
	VK_INSTANCE(vkGetPhysicalDeviceQueueFamilyProperties);
	VK_INSTANCE(vkGetPhysicalDeviceMemoryProperties);
	VK_INSTANCE(vkGetPhysicalDeviceSurfaceCapabilitiesKHR);
	VK_INSTANCE(vkCreateWin32SurfaceKHR);
	VK_INSTANCE(vkDestroySurfaceKHR);
	VK_INSTANCE(vkCreateDevice);
	VK_INSTANCE(vkDestroyInstance);

	VkWin32SurfaceCreateInfoKHR surfaceInfo = { VK_STRUCTURE_TYPE_WIN32_SURFACE_CREATE_INFO_KHR };
	surfaceInfo.hinstance = wc.hInstance;
	surfaceInfo.hwnd = window;
	VkSurfaceKHR surface = VK_NULL_HANDLE;
	ok(vkCreateWin32SurfaceKHR(instance, &surfaceInfo, nullptr, &surface), "vkCreateWin32SurfaceKHR");

	// The NVIDIA card when there is one: the integrated GPU may be listed first.
	uint32_t count = 0;
	vkEnumeratePhysicalDevices(instance, &count, nullptr);
	std::vector<VkPhysicalDevice> gpus(count);
	vkEnumeratePhysicalDevices(instance, &count, gpus.data());
	if (gpus.empty())
		return 2;
	VkPhysicalDevice gpu = gpus[0];
	for (VkPhysicalDevice candidate : gpus)
	{
		VkPhysicalDeviceProperties properties = {};
		vkGetPhysicalDeviceProperties(candidate, &properties);
		if (properties.vendorID == 0x10DE)
			gpu = candidate;
	}
	uint32_t families = 0;
	vkGetPhysicalDeviceQueueFamilyProperties(gpu, &families, nullptr);
	std::vector<VkQueueFamilyProperties> familyList(families);
	vkGetPhysicalDeviceQueueFamilyProperties(gpu, &families, familyList.data());
	uint32_t family = 0;
	while (family < families && !(familyList[family].queueFlags & VK_QUEUE_GRAPHICS_BIT))
		++family;

	const float priority = 1.0f;
	VkDeviceQueueCreateInfo queueInfo = { VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO };
	queueInfo.queueFamilyIndex = family;
	queueInfo.queueCount = 1;
	queueInfo.pQueuePriorities = &priority;
	const char *deviceExtensions[] = { VK_KHR_SWAPCHAIN_EXTENSION_NAME };
	VkDeviceCreateInfo deviceInfo = { VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO };
	deviceInfo.queueCreateInfoCount = 1;
	deviceInfo.pQueueCreateInfos = &queueInfo;
	deviceInfo.enabledExtensionCount = 1;
	deviceInfo.ppEnabledExtensionNames = deviceExtensions;
	VkDevice device = VK_NULL_HANDLE;
	ok(vkCreateDevice(gpu, &deviceInfo, nullptr, &device), "vkCreateDevice");

	VK_DEVICE(vkGetDeviceQueue);
	VK_DEVICE(vkCreateSwapchainKHR);
	VK_DEVICE(vkDestroySwapchainKHR);
	VK_DEVICE(vkGetSwapchainImagesKHR);
	VK_DEVICE(vkAcquireNextImageKHR);
	VK_DEVICE(vkQueuePresentKHR);
	VK_DEVICE(vkQueueSubmit);
	VK_DEVICE(vkCreateSemaphore);
	VK_DEVICE(vkDestroySemaphore);
	VK_DEVICE(vkCreateFence);
	VK_DEVICE(vkWaitForFences);
	VK_DEVICE(vkResetFences);
	VK_DEVICE(vkCreateCommandPool);
	VK_DEVICE(vkAllocateCommandBuffers);
	VK_DEVICE(vkBeginCommandBuffer);
	VK_DEVICE(vkEndCommandBuffer);
	VK_DEVICE(vkCmdPipelineBarrier);
	VK_DEVICE(vkCmdCopyBufferToImage);
	VK_DEVICE(vkCmdBlitImage);
	VK_DEVICE(vkCreateImage);
	VK_DEVICE(vkGetImageMemoryRequirements);
	VK_DEVICE(vkBindImageMemory);
	VK_DEVICE(vkCreateBuffer);
	VK_DEVICE(vkGetBufferMemoryRequirements);
	VK_DEVICE(vkAllocateMemory);
	VK_DEVICE(vkBindBufferMemory);
	VK_DEVICE(vkMapMemory);
	VK_DEVICE(vkDeviceWaitIdle);
	VK_DEVICE(vkDestroyDevice);
	VkQueue queue = VK_NULL_HANDLE;
	vkGetDeviceQueue(device, family, 0, &queue);

	// OPTISHADE_TEST_IMAGES=<n>; OPTISHADE_TEST_REMAKE=<frame>:<images>:<present mode>:<1 with the old swap chain, 0 after
	// destroying it, 2 with the old one that is destroyed some frames later>, as X-Plane 12 does when its settings load
	uint32_t wantedImages = static_cast<uint32_t>(number("OPTISHADE_TEST_IMAGES", 3));
	VkPresentModeKHR presentMode = number("OPTISHADE_TEST_VSYNC", 1) ? VK_PRESENT_MODE_FIFO_KHR : VK_PRESENT_MODE_IMMEDIATE_KHR;
	VkSwapchainKHR chain = VK_NULL_HANDLE;
	std::vector<VkImage> images;
	std::vector<VkSemaphore> rendered;
	VkExtent2D extent = {};
	VkSwapchainKHR later = VK_NULL_HANDLE;
	int laterFrames = 0;
	const auto make_chain = [&](bool useOld) {
		VkSurfaceCapabilitiesKHR caps = {};
		ok(vkGetPhysicalDeviceSurfaceCapabilitiesKHR(gpu, surface, &caps), "surface capabilities");
		VkSwapchainCreateInfoKHR info = { VK_STRUCTURE_TYPE_SWAPCHAIN_CREATE_INFO_KHR };
		info.surface = surface;
		info.minImageCount = std::max(wantedImages, caps.minImageCount);
		info.imageFormat = number("OPTISHADE_TEST_SRGB", 0) ? VK_FORMAT_B8G8R8A8_SRGB : VK_FORMAT_B8G8R8A8_UNORM;
		info.imageColorSpace = VK_COLOR_SPACE_SRGB_NONLINEAR_KHR;
		info.imageExtent = caps.currentExtent;
		info.imageArrayLayers = 1;
		info.imageUsage = VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
		info.preTransform = caps.currentTransform;
		info.compositeAlpha = VK_COMPOSITE_ALPHA_OPAQUE_BIT_KHR;
		info.presentMode = presentMode;
		info.clipped = VK_TRUE;
		info.oldSwapchain = useOld ? chain : VK_NULL_HANDLE;
		VkSwapchainKHR old = info.oldSwapchain;
		vkDeviceWaitIdle(device);
		ok(vkCreateSwapchainKHR(device, &info, nullptr, &chain), "vkCreateSwapchainKHR");
		if (old && laterFrames > 0)
			later = old;
		else if (old)
			vkDestroySwapchainKHR(device, old, nullptr);
		extent = info.imageExtent;
		uint32_t n = 0;
		vkGetSwapchainImagesKHR(device, chain, &n, nullptr);
		images.resize(n);
		vkGetSwapchainImagesKHR(device, chain, &n, images.data());
		for (VkSemaphore semaphore : rendered)
			vkDestroySemaphore(device, semaphore, nullptr);
		rendered.assign(n, VK_NULL_HANDLE);
		VkSemaphoreCreateInfo semaphoreInfo = { VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO };
		for (VkSemaphore &semaphore : rendered)
			vkCreateSemaphore(device, &semaphoreInfo, nullptr, &semaphore);
		std::printf("swap chain %ux%u, %u images\n", extent.width, extent.height, n);
	};
	make_chain(false);

	// A wide pattern, copied from a different column each frame: the whole picture scrolls.
	constexpr uint32_t EXTRA = 512;
	const uint32_t rowPixels = extent.width + EXTRA;
	VkBufferCreateInfo bufferInfo = { VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO };
	bufferInfo.size = static_cast<VkDeviceSize>(rowPixels) * (extent.height + 1) * 4;
	bufferInfo.usage = VK_BUFFER_USAGE_TRANSFER_SRC_BIT;
	VkBuffer buffer = VK_NULL_HANDLE;
	ok(vkCreateBuffer(device, &bufferInfo, nullptr, &buffer), "vkCreateBuffer");
	VkMemoryRequirements needs = {};
	vkGetBufferMemoryRequirements(device, buffer, &needs);
	VkPhysicalDeviceMemoryProperties memories = {};
	vkGetPhysicalDeviceMemoryProperties(gpu, &memories);
	VkMemoryAllocateInfo allocate = { VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO };
	allocate.allocationSize = needs.size;
	constexpr VkMemoryPropertyFlags WANTED = VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;
	for (uint32_t i = memories.memoryTypeCount; i-- > 0;)
		if ((needs.memoryTypeBits & (1u << i)) && (memories.memoryTypes[i].propertyFlags & WANTED) == WANTED)
			allocate.memoryTypeIndex = i;
	VkDeviceMemory memory = VK_NULL_HANDLE;
	ok(vkAllocateMemory(device, &allocate, nullptr, &memory), "vkAllocateMemory");
	vkBindBufferMemory(device, buffer, memory, 0);
	uint32_t *pixels = nullptr;
	ok(vkMapMemory(device, memory, 0, VK_WHOLE_SIZE, 0, reinterpret_cast<void **>(&pixels)), "vkMapMemory");
	std::vector<uint32_t> row(rowPixels);
	for (uint32_t y = 0; y <= extent.height; ++y)
	{
		for (uint32_t x = 0; x < rowPixels; ++x)
		{
			const bool light = ((x / 64) + (y / 64)) % 2 == 0;
			const uint32_t r = light ? 150 + (x % 64) : 40 + (y % 64), g = light ? 120 : 70 + (x % 32), b = light ? 60 : 110;
			row[x] = 0xFF000000u | (r << 16) | (g << 8) | b;
			// One thin line every 512 pixels: where it is shows which frame this is.
			if (x % 512 < 4)
				row[x] = 0xFFFFFFFFu;
		}
		std::memcpy(pixels + static_cast<size_t>(y) * rowPixels, row.data(), rowPixels * sizeof(uint32_t));
	}

	constexpr uint32_t FRAMES = 2;
	VkCommandPool pool = VK_NULL_HANDLE;
	VkCommandPoolCreateInfo poolInfo = { VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO };
	poolInfo.flags = VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT;
	poolInfo.queueFamilyIndex = family;
	vkCreateCommandPool(device, &poolInfo, nullptr, &pool);
	VkCommandBuffer commands[FRAMES] = {};
	VkCommandBufferAllocateInfo commandInfo = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO };
	commandInfo.commandPool = pool;
	commandInfo.commandBufferCount = FRAMES;
	vkAllocateCommandBuffers(device, &commandInfo, commands);
	VkSemaphore acquired[FRAMES] = {};
	VkFence fences[FRAMES] = {};
	for (uint32_t i = 0; i < FRAMES; ++i)
	{
		VkSemaphoreCreateInfo semaphoreInfo = { VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO };
		vkCreateSemaphore(device, &semaphoreInfo, nullptr, &acquired[i]);
		VkFenceCreateInfo fenceInfo = { VK_STRUCTURE_TYPE_FENCE_CREATE_INFO };
		fenceInfo.flags = VK_FENCE_CREATE_SIGNALED_BIT;
		vkCreateFence(device, &fenceInfo, nullptr, &fences[i]);
	}

	SetWindowPos(window, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
	SetForegroundWindow(window);
	const int stopAt = number("OPTISHADE_TEST_STOP", 0);
	const int load = number("OPTISHADE_TEST_LOAD", 0), heavyFor = number("OPTISHADE_TEST_HEAVY", 30);
	const DWORD cpuFor = static_cast<DWORD>(number("OPTISHADE_TEST_CPU", 0));
	DWORD cpuFrom = timeGetTime();
	VkImage loads[2] = {};
	for (VkImage &image : loads)
	{
		if (load == 0)
			break;
		VkImageCreateInfo info = { VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO };
		info.imageType = VK_IMAGE_TYPE_2D;
		info.format = VK_FORMAT_R16G16B16A16_SFLOAT;
		info.extent = { 3840, 2160, 1 };
		info.mipLevels = info.arrayLayers = 1;
		info.samples = VK_SAMPLE_COUNT_1_BIT;
		info.usage = VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
		ok(vkCreateImage(device, &info, nullptr, &image), "vkCreateImage");
		VkMemoryRequirements need = {};
		vkGetImageMemoryRequirements(device, image, &need);
		VkMemoryAllocateInfo allocate = { VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO };
		allocate.allocationSize = need.size;
		VkPhysicalDeviceMemoryProperties types = {};
		vkGetPhysicalDeviceMemoryProperties(gpu, &types);
		for (uint32_t i = 0; i < types.memoryTypeCount; ++i)
			if ((need.memoryTypeBits & (1u << i)) && (types.memoryTypes[i].propertyFlags & VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT))
			{
				allocate.memoryTypeIndex = i;
				break;
			}
		VkDeviceMemory memory = VK_NULL_HANDLE;
		ok(vkAllocateMemory(device, &allocate, nullptr, &memory), "vkAllocateMemory");
		ok(vkBindImageMemory(device, image, memory, 0), "vkBindImageMemory");
	}
	// The window's own DLSS: colour, depth, motion in, output out.
	struct Picture
	{
		VkImage image = VK_NULL_HANDLE;
		VkImageView view = VK_NULL_HANDLE;
		VkFormat format = VK_FORMAT_UNDEFINED;
		VkImageLayout layout = VK_IMAGE_LAYOUT_UNDEFINED;
	};
	Picture pictures[4]; // colour, depth, motion, output
	NVSDK_NGX_Handle *dlss = nullptr;
	NVSDK_NGX_Parameter *dlssSet = nullptr;
	const HMODULE ngx = number("OPTISHADE_TEST_DLSS", 0) ? LoadLibraryW(L"nvngx.dll") : nullptr;
	const auto ngxCall = [&](const char *name) { return reinterpret_cast<void *>(GetProcAddress(ngx, name)); };
	const auto evaluateDlss = ngx ? reinterpret_cast<decltype(&NVSDK_NGX_VULKAN_EvaluateFeature)>(ngxCall("NVSDK_NGX_VULKAN_EvaluateFeature")) : nullptr;
	int dlssFailures = 0;
	VK_DEVICE(vkCreateImageView);
	VK_DEVICE(vkCmdClearColorImage);
	const uint32_t dlssWidth = extent.width, dlssHeight = extent.height;
	if (ngx)
	{
		const VkFormat formats[4] = { VK_FORMAT_B8G8R8A8_UNORM, VK_FORMAT_R32_SFLOAT, VK_FORMAT_R16G16_SFLOAT, VK_FORMAT_R16G16B16A16_SFLOAT };
		for (int i = 0; i < 4; ++i)
		{
			VkImageCreateInfo info = { VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO };
			info.imageType = VK_IMAGE_TYPE_2D;
			info.format = pictures[i].format = formats[i];
			info.extent = { dlssWidth, dlssHeight, 1 };
			info.mipLevels = info.arrayLayers = 1;
			info.samples = VK_SAMPLE_COUNT_1_BIT;
			info.usage = VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT | VK_IMAGE_USAGE_SAMPLED_BIT | (i == 3 ? VK_IMAGE_USAGE_STORAGE_BIT : 0);
			ok(vkCreateImage(device, &info, nullptr, &pictures[i].image), "vkCreateImage (DLSS)");
			VkMemoryRequirements need = {};
			vkGetImageMemoryRequirements(device, pictures[i].image, &need);
			VkMemoryAllocateInfo own = { VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO };
			own.allocationSize = need.size;
			for (uint32_t type = memories.memoryTypeCount; type-- > 0;)
				if ((need.memoryTypeBits & (1u << type)) && (memories.memoryTypes[type].propertyFlags & VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT))
					own.memoryTypeIndex = type;
			VkDeviceMemory held = VK_NULL_HANDLE;
			ok(vkAllocateMemory(device, &own, nullptr, &held), "vkAllocateMemory (DLSS)");
			ok(vkBindImageMemory(device, pictures[i].image, held, 0), "vkBindImageMemory (DLSS)");
			VkImageViewCreateInfo view = { VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO };
			view.image = pictures[i].image;
			view.viewType = VK_IMAGE_VIEW_TYPE_2D;
			view.format = formats[i];
			view.subresourceRange = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
			ok(vkCreateImageView(device, &view, nullptr, &pictures[i].view), "vkCreateImageView (DLSS)");
		}
		wchar_t folder[MAX_PATH] = {};
		GetCurrentDirectoryW(MAX_PATH, folder);
		const std::wstring library = std::wstring(folder) + L"\\OptiShade\\NVIDIA";
		const wchar_t *libraries[] = { library.c_str() };
		NVSDK_NGX_FeatureCommonInfo common = {};
		common.PathListInfo.Path = libraries;
		common.PathListInfo.Length = 1;
		using Open = NVSDK_NGX_Result (*)(unsigned long long, const wchar_t *, VkInstance, VkPhysicalDevice, VkDevice, PFN_vkGetInstanceProcAddr, PFN_vkGetDeviceProcAddr, NVSDK_NGX_Version, const NVSDK_NGX_FeatureCommonInfo *);
		std::printf("NGX open %x\n", static_cast<unsigned>(reinterpret_cast<Open>(ngxCall("NVSDK_NGX_VULKAN_Init_Ext2"))(231313132, folder, instance, gpu, device, vkGetInstanceProcAddr, vkGetDeviceProcAddr, NVSDK_NGX_Version_API, &common)));
		std::printf("NGX parameters %x\n", static_cast<unsigned>(reinterpret_cast<decltype(&NVSDK_NGX_VULKAN_GetCapabilityParameters)>(ngxCall("NVSDK_NGX_VULKAN_GetCapabilityParameters"))(&dlssSet)));
		std::fflush(stdout);
	}
	const auto toLayout = [&](VkCommandBuffer list, Picture &picture, VkImageLayout layout) {
		VkImageMemoryBarrier change = { VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER };
		change.image = picture.image;
		change.subresourceRange = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
		change.srcQueueFamilyIndex = change.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
		change.oldLayout = picture.layout;
		change.newLayout = picture.layout = layout;
		change.srcAccessMask = VK_ACCESS_MEMORY_WRITE_BIT;
		change.dstAccessMask = VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT;
		vkCmdPipelineBarrier(list, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT, 0, 0, nullptr, 0, nullptr, 1, &change);
	};
	const ULONGLONG started = GetTickCount64();
	const uint32_t maxWidth = extent.width, maxHeight = extent.height;
	int frame = 0;
	int remakeAt = 0, remakeImages = 3, remakeMode = 1, remakeOld = 1;
	char remake[32] = {};
	if (GetEnvironmentVariableA("OPTISHADE_TEST_REMAKE", remake, sizeof(remake)))
		sscanf_s(remake, "%d:%d:%d:%d", &remakeAt, &remakeImages, &remakeMode, &remakeOld);
	MSG msg = {};
	const ULONGLONG start = GetTickCount64();
	while (msg.message != WM_QUIT)
	{
		for (; cpuFor != 0 && timeGetTime() - cpuFrom < cpuFor;)
			Sleep(1);
		cpuFrom = timeGetTime();
		while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE))
		{
			TranslateMessage(&msg);
			DispatchMessageW(&msg);
		}
		if (msg.message == WM_QUIT)
			break;
		if (frame == frameLimit / 2 && argc > 2 && std::strcmp(argv[2], "resize") == 0)
		{
			SetWindowPos(window, nullptr, 0, 0, rect.right - rect.left - 160, rect.bottom - rect.top - 100, SWP_NOMOVE | SWP_NOZORDER);
			make_chain(true);
		}
		if (frame == remakeAt && remakeAt > 0)
		{
			wantedImages = static_cast<uint32_t>(remakeImages);
			presentMode = static_cast<VkPresentModeKHR>(remakeMode);
			laterFrames = remakeOld == 2 ? 20 : 0;
			if (remakeOld == 0)
			{
				vkDeviceWaitIdle(device);
				vkDestroySwapchainKHR(device, chain, nullptr);
				chain = VK_NULL_HANDLE;
			}
			make_chain(remakeOld != 0);
		}
		if (later && --laterFrames == 0)
		{
			vkDestroySwapchainKHR(device, later, nullptr);
			later = VK_NULL_HANDLE;
		}
		if (stopAt > 0 && frame == stopAt)
		{
			vkDeviceWaitIdle(device);
			vkDestroySwapchainKHR(device, chain, nullptr);
			chain = VK_NULL_HANDLE;
			make_chain(false);
		}
		const uint32_t slot = static_cast<uint32_t>(frame) % FRAMES;
		vkWaitForFences(device, 1, &fences[slot], VK_TRUE, UINT64_MAX);
		uint32_t index = 0;
		VkResult result = vkAcquireNextImageKHR(device, chain, 2'000'000'000ull, acquired[slot], VK_NULL_HANDLE, &index);
		if (result != VK_SUCCESS && result != VK_SUBOPTIMAL_KHR)
			fail("vkAcquireNextImageKHR", result);
		vkResetFences(device, 1, &fences[slot]);

		VkCommandBuffer list = commands[slot];
		VkCommandBufferBeginInfo begin = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO };
		vkBeginCommandBuffer(list, &begin);
		if (load > 0)
		{
			const bool heavy = ((GetTickCount64() - started) / 1000 / static_cast<ULONGLONG>(heavyFor)) % 2 == 0;
			for (int i = 0; i < (heavy ? load : 1); ++i)
			{
				VkImageMemoryBarrier both[2] = {};
				for (int j = 0; j < 2; ++j)
				{
					both[j].sType = VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER;
					both[j].image = loads[(i + j) % 2];
					both[j].subresourceRange = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
					both[j].srcQueueFamilyIndex = both[j].dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
					both[j].oldLayout = i == 0 ? VK_IMAGE_LAYOUT_UNDEFINED : j == 0 ? VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL : VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL;
					both[j].newLayout = j == 0 ? VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL : VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;
					both[j].srcAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
					both[j].dstAccessMask = VK_ACCESS_TRANSFER_READ_BIT | VK_ACCESS_TRANSFER_WRITE_BIT;
				}
				vkCmdPipelineBarrier(list, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT, 0, 0, nullptr, 0, nullptr, 2, both);
				VkImageBlit blit = {};
				blit.srcSubresource = blit.dstSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 };
				blit.srcOffsets[1] = { 3839, 2159, 1 };
				blit.dstOffsets[1] = { 3840, 2160, 1 };
				vkCmdBlitImage(list, loads[i % 2], VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, loads[(i + 1) % 2], VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &blit, VK_FILTER_LINEAR);
			}
		}
		VkImageMemoryBarrier barrier = { VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER };
		barrier.image = images[index];
		barrier.subresourceRange = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
		barrier.srcQueueFamilyIndex = barrier.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
		barrier.newLayout = VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;
		barrier.dstAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
		vkCmdPipelineBarrier(list, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT, 0, 0, nullptr, 0, nullptr, 1, &barrier);
		VkBufferImageCopy copy = {};
		copy.bufferOffset = static_cast<VkDeviceSize>(static_cast<uint32_t>(frame * 8) % EXTRA) * 4;
		copy.bufferRowLength = rowPixels;
		copy.imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 };
		copy.imageExtent = { std::min(extent.width, maxWidth), std::min(extent.height, maxHeight), 1 };
		vkCmdCopyBufferToImage(list, buffer, images[index], VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &copy);
		if (dlssSet != nullptr && extent.width == dlssWidth && extent.height == dlssHeight)
		{
			for (int i = 0; i < 3; ++i)
				toLayout(list, pictures[i], VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
			vkCmdCopyBufferToImage(list, buffer, pictures[0].image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &copy);
			const VkImageSubresourceRange whole = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
			const VkClearColorValue deep = { { 0.1f, 0, 0, 0 } }, moved = { { 8, 0, 0, 0 } }; // the pattern goes 8 to the left
			vkCmdClearColorImage(list, pictures[1].image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, &deep, 1, &whole);
			vkCmdClearColorImage(list, pictures[2].image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, &moved, 1, &whole);
			for (int i = 0; i < 3; ++i)
				toLayout(list, pictures[i], VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
			toLayout(list, pictures[3], VK_IMAGE_LAYOUT_GENERAL);
			NVSDK_NGX_Resource_VK given[4];
			for (int i = 0; i < 4; ++i)
				given[i] = NVSDK_NGX_Create_ImageView_Resource_VK(pictures[i].view, pictures[i].image, whole, pictures[i].format, dlssWidth, dlssHeight, i == 3);
			dlssSet->Set(NVSDK_NGX_Parameter_Width, dlssWidth);
			dlssSet->Set(NVSDK_NGX_Parameter_Height, dlssHeight);
			dlssSet->Set(NVSDK_NGX_Parameter_OutWidth, dlssWidth);
			dlssSet->Set(NVSDK_NGX_Parameter_OutHeight, dlssHeight);
			if (dlss == nullptr)
			{
				dlssSet->Set(NVSDK_NGX_Parameter_CreationNodeMask, 1u);
				dlssSet->Set(NVSDK_NGX_Parameter_VisibilityNodeMask, 1u);
				dlssSet->Set(NVSDK_NGX_Parameter_PerfQualityValue, static_cast<int>(NVSDK_NGX_PerfQuality_Value_DLAA));
				dlssSet->Set(NVSDK_NGX_Parameter_DLSS_Feature_Create_Flags, static_cast<int>(NVSDK_NGX_DLSS_Feature_Flags_DepthInverted));
				std::printf("DLSS create %x\n", static_cast<unsigned>(reinterpret_cast<decltype(&NVSDK_NGX_VULKAN_CreateFeature1)>(ngxCall("NVSDK_NGX_VULKAN_CreateFeature1"))(device, list, NVSDK_NGX_Feature_SuperSampling, dlssSet, &dlss)));
				std::fflush(stdout);
			}
			else
			{
				dlssSet->Set(NVSDK_NGX_Parameter_Color, static_cast<void *>(&given[0]));
				dlssSet->Set(NVSDK_NGX_Parameter_Depth, static_cast<void *>(&given[1]));
				dlssSet->Set(NVSDK_NGX_Parameter_MotionVectors, static_cast<void *>(&given[2]));
				dlssSet->Set(NVSDK_NGX_Parameter_Output, static_cast<void *>(&given[3]));
				dlssSet->Set(NVSDK_NGX_Parameter_Jitter_Offset_X, 0.f);
				dlssSet->Set(NVSDK_NGX_Parameter_Jitter_Offset_Y, 0.f);
				dlssSet->Set(NVSDK_NGX_Parameter_MV_Scale_X, 1.f);
				dlssSet->Set(NVSDK_NGX_Parameter_MV_Scale_Y, 1.f);
				dlssSet->Set(NVSDK_NGX_Parameter_Reset, frame < 2 ? 1 : 0);
				dlssSet->Set(NVSDK_NGX_Parameter_DLSS_Render_Subrect_Dimensions_Width, dlssWidth);
				dlssSet->Set(NVSDK_NGX_Parameter_DLSS_Render_Subrect_Dimensions_Height, dlssHeight);
				const auto done = evaluateDlss(list, dlss, dlssSet, nullptr);
				if (NVSDK_NGX_FAILED(done) && dlssFailures++ == 0)
					std::printf("DLSS evaluate %x at frame %d\n", static_cast<unsigned>(done), frame);
				toLayout(list, pictures[3], VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
				VkImageBlit shown = {};
				shown.srcSubresource = shown.dstSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 };
				shown.srcOffsets[1] = shown.dstOffsets[1] = { static_cast<int32_t>(dlssWidth), static_cast<int32_t>(dlssHeight), 1 };
				vkCmdBlitImage(list, pictures[3].image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, images[index], VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &shown, VK_FILTER_NEAREST);
			}
		}
		barrier.oldLayout = VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;
		barrier.newLayout = VK_IMAGE_LAYOUT_PRESENT_SRC_KHR;
		barrier.srcAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
		barrier.dstAccessMask = 0;
		vkCmdPipelineBarrier(list, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_BOTTOM_OF_PIPE_BIT, 0, 0, nullptr, 0, nullptr, 1, &barrier);
		vkEndCommandBuffer(list);

		const VkPipelineStageFlags stage = VK_PIPELINE_STAGE_TRANSFER_BIT;
		VkSubmitInfo submit = { VK_STRUCTURE_TYPE_SUBMIT_INFO };
		submit.waitSemaphoreCount = 1;
		submit.pWaitSemaphores = &acquired[slot];
		submit.pWaitDstStageMask = &stage;
		submit.commandBufferCount = 1;
		submit.pCommandBuffers = &list;
		submit.signalSemaphoreCount = 1;
		submit.pSignalSemaphores = &rendered[index];
		ok(vkQueueSubmit(queue, 1, &submit, fences[slot]), "vkQueueSubmit");

		VkPresentInfoKHR present = { VK_STRUCTURE_TYPE_PRESENT_INFO_KHR };
		present.waitSemaphoreCount = 1;
		present.pWaitSemaphores = &rendered[index];
		present.swapchainCount = 1;
		present.pSwapchains = &chain;
		present.pImageIndices = &index;
		result = vkQueuePresentKHR(queue, &present);
		if (result == VK_SUBOPTIMAL_KHR || result == VK_ERROR_OUT_OF_DATE_KHR)
			make_chain(true);
		else if (result != VK_SUCCESS)
		{
			std::printf("frame %d: ", frame);
			std::fflush(stdout);
			fail("vkQueuePresentKHR", result);
		}
		if (++frame == frameLimit - 5 && argc > 3)
			save_screen(window, argv[3]);
		if (frame == frameLimit)
		{
			std::printf("%d frames in %.1f s\n", frame, static_cast<double>(GetTickCount64() - start) / 1000.0);
			break;
		}
	}
	vkDeviceWaitIdle(device);
	if (ngx)
	{
		std::printf("%d DLSS failures\n", dlssFailures);
		if (dlss != nullptr)
			std::printf("DLSS release %x\n", static_cast<unsigned>(reinterpret_cast<decltype(&NVSDK_NGX_VULKAN_ReleaseFeature)>(ngxCall("NVSDK_NGX_VULKAN_ReleaseFeature"))(dlss)));
		std::printf("NGX close %x\n", static_cast<unsigned>(reinterpret_cast<NVSDK_NGX_Result (*)(VkDevice)>(ngxCall("NVSDK_NGX_VULKAN_Shutdown1"))(device)));
		std::fflush(stdout);
	}
	vkDestroySwapchainKHR(device, chain, nullptr);
	vkDestroySurfaceKHR(instance, surface, nullptr);
	vkDestroyDevice(device, nullptr);
	vkDestroyInstance(instance, nullptr);
	DestroyWindow(window);
	std::printf("closed cleanly\n");
	return frame >= frameLimit ? 0 : 1;
}
