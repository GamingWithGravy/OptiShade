// OptiShade: looks in HDR. Image effects are made for SDR pictures, so on a game's HDR output (HDR10: PQ code values
// and BT.2020 colours; scRGB: linear 16-bit values where 1.0 is 80 nits) they shift colours and brightness. OptiShade's menu runs "OptiShade HDR10 in" first and "OptiShade
// HDR10 out" last: in between, the effects see an SDR-like picture (BT.709, sRGB encoded, the paper white near 0.8 and
// highlights folded into the top of the range), and the out step puts it back the exact reverse way. On SDR outputs
// both steps are empty and cost nothing (and on HLG, which games hardly use).
//
// Colours outside BT.709 are brought inside it on the way in (effects can't hold them).

#include "ReShade.fxh"

uniform float PaperWhite <
	ui_type = "slider";
	ui_label = "Paper white (nits)";
	ui_tooltip = "How bright white is in the game's HDR picture. Match the game's HDR brightness setting.";
	ui_min = 80.0; ui_max = 500.0; ui_step = 1.0;
> = 203.0;

uniform float Peak <
	ui_type = "slider";
	ui_label = "Peak brightness (nits)";
	ui_tooltip = "The brightest the game's HDR picture goes. Match your display's peak or the game's HDR peak setting.";
	ui_min = 400.0; ui_max = 4000.0; ui_step = 10.0;
> = 1000.0;

#if BUFFER_COLOR_SPACE == 2 || BUFFER_COLOR_SPACE == 3

// SMPTE ST 2084
static const float PQ_M1 = 0.1593017578125;
static const float PQ_M2 = 78.84375;
static const float PQ_C1 = 0.8359375;
static const float PQ_C2 = 18.8515625;
static const float PQ_C3 = 18.6875;

float3 PqToNits(float3 n)
{
	const float3 p = pow(saturate(n), 1.0 / PQ_M2);
	return 10000.0 * pow(max(p - PQ_C1, 0.0) / max(PQ_C2 - PQ_C3 * p, 1e-6), 1.0 / PQ_M1);
}

float3 NitsToPq(float3 nits)
{
	const float3 y = pow(saturate(nits / 10000.0), PQ_M1);
	return pow((PQ_C1 + PQ_C2 * y) / (1.0 + PQ_C3 * y), PQ_M2);
}

// ITU-R BT.2087: between BT.2020 and BT.709 primaries, both with D65 white.
static const float3x3 BT2020_TO_BT709 = float3x3(
	 1.6604910, -0.5876411, -0.0728499,
	-0.1245505,  1.1328999, -0.0083494,
	-0.0181508, -0.1005789,  1.1187297);
static const float3x3 BT709_TO_BT2020 = float3x3(
	0.6274040, 0.3292820, 0.0433136,
	0.0690970, 0.9195400, 0.0113612,
	0.0163916, 0.0880132, 0.8955950);

// Below the knee the picture is kept as it is (relative to the paper white); above it, up to the peak, it is folded into
// what is left of the range, and unfolded the same way afterwards.
static const float KNEE = 0.75;

float PeakRatio() { return max(Peak / max(PaperWhite, 1.0), KNEE + 0.25); }

float3 Fold(float3 x)
{
	const float span = PeakRatio() - KNEE;
	const float3 t = min(max(x - KNEE, 0.0), span);
	const float3 folded = KNEE + (1.0 - KNEE) * t * (1.0 + span) / (span * (1.0 + t));
	return x <= KNEE ? x : folded;
}

float3 Unfold(float3 y)
{
	const float span = PeakRatio() - KNEE;
	const float3 r = saturate((y - KNEE) / (1.0 - KNEE));
	const float3 t = r * span / max(1.0 + span - r * span, 1e-6);
	return y <= KNEE ? y : KNEE + t;
}

float3 LinearToSrgb(float3 c)
{
	c = saturate(c);
	return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1.0 / 2.4) - 0.055;
}

float3 SrgbToLinear(float3 c)
{
	c = saturate(c);
	return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4);
}

// The game's picture in nits, BT.709 colours.
float3 ToNits(float3 c)
{
#if BUFFER_COLOR_SPACE == 3
	return max(mul(BT2020_TO_BT709, PqToNits(c)), 0.0);
#else
	return max(c * 80.0, 0.0);
#endif
}

float3 FromNits(float3 nits)
{
#if BUFFER_COLOR_SPACE == 3
	return NitsToPq(max(mul(BT709_TO_BT2020, nits), 0.0));
#else
	return nits / 80.0;
#endif
}

float4 PS_In(float4 position : SV_Position, float2 uv : TEXCOORD) : SV_Target
{
	const float4 code = tex2D(ReShade::BackBuffer, uv);
	return float4(LinearToSrgb(Fold(ToNits(code.rgb) / max(PaperWhite, 1.0))), code.a);
}

float4 PS_Out(float4 position : SV_Position, float2 uv : TEXCOORD) : SV_Target
{
	const float4 sdr = tex2D(ReShade::BackBuffer, uv);
	return float4(FromNits(Unfold(SrgbToLinear(sdr.rgb)) * max(PaperWhite, 1.0)), sdr.a);
}

technique OptiShade_HDR10_In < ui_label = "OptiShade HDR10 in"; ui_tooltip = "Runs first: the game's HDR picture made SDR-like for the look."; >
{
	pass { VertexShader = PostProcessVS; PixelShader = PS_In; }
}

technique OptiShade_HDR10_Out < ui_label = "OptiShade HDR10 out"; ui_tooltip = "Runs last: the picture back to HDR."; >
{
	pass { VertexShader = PostProcessVS; PixelShader = PS_Out; }
}

#else

// SDR: nothing to do.
technique OptiShade_HDR10_In < ui_label = "OptiShade HDR10 in"; ui_tooltip = "Only used when the game shows HDR."; > {}
technique OptiShade_HDR10_Out < ui_label = "OptiShade HDR10 out"; ui_tooltip = "Only used when the game shows HDR."; > {}

#endif
