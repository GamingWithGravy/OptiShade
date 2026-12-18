// OptiShade test effect for the developer test host. Not shipped.
// Gives the Look Editor one of each control type to draw.

uniform float Brightness <
	ui_type = "slider"; ui_min = 0.5; ui_max = 1.5;
	ui_label = "Brightness"; ui_category = "Tone";
	ui_tooltip = "Overall image brightness.";
> = 1.0;

uniform float Contrast <
	ui_type = "drag"; ui_min = 0.5; ui_max = 1.5; ui_step = 0.01;
	ui_label = "Contrast"; ui_category = "Tone";
> = 1.05;

uniform float3 Tint <
	ui_type = "color";
	ui_label = "Tint"; ui_category = "Colour";
> = float3(1.0, 0.97, 0.94);

uniform int Mood <
	ui_type = "combo"; ui_items = "Natural\0Warm\0Cool\0";
	ui_label = "Mood"; ui_category = "Colour";
> = 1;

uniform bool Vignette <
	ui_label = "Vignette"; ui_category = "Lens";
> = true;

texture BackBufferTex : COLOR;
sampler BackBuffer { Texture = BackBufferTex; };

void FullscreenVS(in uint id : SV_VertexID, out float4 position : SV_Position, out float2 uv : TEXCOORD)
{
	uv.x = (id == 2) ? 2.0 : 0.0;
	uv.y = (id == 1) ? 2.0 : 0.0;
	position = float4(uv * float2(2.0, -2.0) + float2(-1.0, 1.0), 0.0, 1.0);
}

float4 LookPS(float4 position : SV_Position, float2 uv : TEXCOORD) : SV_Target
{
	float3 color = tex2D(BackBuffer, uv).rgb;
	color = (color - 0.5) * Contrast + 0.5;
	color *= Brightness * Tint;
	if (Mood == 1) color *= float3(1.06, 1.0, 0.92);
	if (Mood == 2) color *= float3(0.92, 1.0, 1.06);
	if (Vignette)
	{
		const float2 offset = uv - 0.5;
		color *= 1.0 - 0.6 * dot(offset, offset);
	}
	return float4(saturate(color), 1.0);
}

float4 SoftenPS(float4 position : SV_Position, float2 uv : TEXCOORD) : SV_Target
{
	return tex2D(BackBuffer, uv);
}

technique OptiShadeTestLook < ui_label = "OptiShade Test Look"; >
{
	pass { VertexShader = FullscreenVS; PixelShader = LookPS; }
}

technique OptiShadeTestSoften < ui_label = "OptiShade Test Soften"; >
{
	pass { VertexShader = FullscreenVS; PixelShader = SoftenPS; }
}
