// Joystick, throttle and controller buttons as OptiShade shortcuts. The buttons' state is asked for once a frame,
// through Windows' own joystick functions, only while a shortcut uses a button or one is being picked. No hooks and
// nothing kept: only whether each button is down now.
#pragma once

#include <string>

namespace optishade::joystick
{
	// A shortcut's key code for a button: FIRST + device * 32 + button (devices 0-15, buttons 0-31).
	constexpr unsigned int FIRST = 0x10000;
	constexpr unsigned int LAST = FIRST + 16 * 32 - 1;
	inline bool is_button(unsigned int code) { return code >= FIRST && code <= LAST; }

	// Once a frame. wanted: a shortcut uses a button, or one is being picked.
	void poll(bool wanted);
	bool down(unsigned int code);
	bool pressed(unsigned int code); // went down this frame
	unsigned int first_pressed();    // 0: none
	// "Joystick 2, button 5", in the player's language.
	std::string label(unsigned int code);
}
