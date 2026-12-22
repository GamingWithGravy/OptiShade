// Developer only: when frame generation follows the pilot's head in X-Plane's cockpit (patch 0132). No graphics card used.
#include "misc/optishade_xplane_camera.h"

#include <cstdio>

using namespace OptiShadeXPlaneCamera;

static int checks = 0, failed = 0;
static void check(bool ok, const char* what)
{
    ++checks;
    if (!ok)
    {
        ++failed;
        std::printf("FAIL %s\n", what);
    }
}

static Pose Facing(double pitch, double heading, double roll = 0.0)
{
    Pose p {};
    const double place[3] = { 0.3, 1.2, -2.0 };
    for (auto& part : p.part)
        part = Looking(place, pitch, heading, roll);
    p.projection[0] = 1.2f; // 3840 x 2160
    p.projection[5] = 1.2f * 3840.0f / 2160.0f;
    return p;
}

static double Turn(const Pose& a, const Pose& b) { return TurnPixels(a, b, Whole, 3840, 2160); }

int main()
{
    const double radian = 3.14159265358979323846 / 180.0;
    check(Turn(Facing(0, 0), Facing(0, 0)) < 1e-6, "a still head doesn't turn");
    const double across = std::tan(1.0 * radian) * 1.2 * 1920.0;
    check(std::abs(Turn(Facing(0, 40), Facing(0, 41)) - across) < 0.01, "one degree across, in pixels");
    check(std::abs(Turn(Facing(0, 41), Facing(0, 40)) - across) < 0.01, "and back");
    check(std::abs(Turn(Facing(5, 0), Facing(6, 0)) - across) < 0.01, "one degree up: the same, the pixels are square");
    check(Turn(Facing(0, 0), Facing(0, 170)) > 1e6, "turned to behind is a very large turn");

    TurnFollow follow;
    check(!follow.Take(0.0) && !follow.Take(3.9), "small movements keep the estimate");
    check(follow.Take(4.0) && follow.Take(2.5) && follow.Take(60.0), "a turn is followed until it is nearly over");
    check(!follow.Take(1.9) && !follow.Take(3.0), "then the estimate again, without going back and forth");
    check(!follow.Take(std::nan("")), "a broken camera is no turn");
    follow.Take(10.0);
    check(!follow.Take(std::nan("")), "nor does it keep one going");
    std::printf("%d checks, %d failed\n", checks, failed);
    return failed ? 1 : 0;
}
