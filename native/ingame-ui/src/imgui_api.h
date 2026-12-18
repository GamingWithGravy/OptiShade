// Every file that draws UI includes this: the UI library's declarations, and in
// the effects runtime add-on its header, which forwards each UI call to the
// runtime's own copy. The Fusion Engine build (OPTISHADE_FUSION_HOST) compiles
// against Fusion Engine's UI library and shares its context instead.
#pragma once

#include <Windows.h>
#include <imgui.h>
#ifndef OPTISHADE_FUSION_HOST
#include <reshade.hpp>
#endif
