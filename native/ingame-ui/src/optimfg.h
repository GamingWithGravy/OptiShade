// OptiMFG link: reads the frame generation runtime's live status file and
// writes its control file. Both sit beside the game EXE; their names come
// from OptiShade.ini, written by the installer.
#pragma once

#include "settings.h"
#include <chrono>
#include <string>

namespace optishade
{
	enum class MfgMode { follow, fixed, dynamic };

	struct MfgStatus
	{
		bool installed = false;         // frame generation is part of this install (OptiMFG, or the RTX 20/30 package)
		bool compat = false;            // ...the community package for RTX 20 and 30 instead of OptiMFG
		unsigned int compatFrames = 0;  // the most frames it offers for each game frame (from the next game start)
		bool reporting = false;         // the runtime has written a status file
		bool fresh = false;             // ...within the last few seconds
		long long ageMs = -1;

		// What the runtime reports it is doing.
		std::string appliedMode;        // follow, fixed, dynamic
		unsigned int appliedMultiplier = 0;
		bool frameGenerationOn = false;
		bool gameFrameGenerationOn = false;

		// Limits the runtime reports for this game and GPU.
		unsigned int safeMaximum = 0;
		bool dynamicKnown = false;
		bool dynamicSupported = false;

		double gameFps = 0.0;
		double displayedFps = 0.0;

		// What OptiShade last asked for.
		MfgMode requestedMode = MfgMode::follow;
		unsigned int requestedMultiplier = 2;
		unsigned int dynamicTarget = 0;
	};

	class MfgLink
	{
	public:
		void init(const Settings &settings);
		// Re-reads the files at most twice a second.
		const MfgStatus &status();
		// Writes a new request; the runtime applies it live.
		bool request(MfgMode mode, unsigned int multiplier, unsigned int dynamicTarget);
		const std::string &last_error() const { return _error; }

	private:
		void read();
		bool compat_installed() const; // RTX 20/30: the community package is OptiMFG's engine here

		std::filesystem::path _controlPath;
		std::filesystem::path _statusPath;
		std::filesystem::path _compatIni; // Plugins\\dlssg_sm86.ini: the RTX 20/30 package's settings
		std::filesystem::path _unlocker;  // Plugins\\OptiMFG.asi: OptiMFG's RTX 40/50 engine
		MfgStatus _status;
		std::string _error;
		std::chrono::steady_clock::time_point _lastRead{};
	};
}
