# Test shot: S07 charge, rhino FORGE only (first job tonight, 60 minutes at most)

Version C: depth guide film + one reference picture lit like the approved stills (S07_first.png) -> 29 frames, 480x832, 16 fps.

Run with ComfyUI's own python, from this folder:

    python run.py --depth depth_rhino --ref ref.png --out robotfight/vace_test_C

run.py uploads the pictures itself, queues one job and prints the time. workflow_api_plain.json is the same job in ComfyUI's API format, for reading or for another launcher (it expects the uploaded robot_*.png names).
Optional --first and --last pin finished pictures; only for pictures that match the depth film's pose. S07_first/S07_last don't, so leave them out here.

Settings: 6 steps (3 on the high model, 3 on the low), cfg 1, euler/simple, shift 5, both LoRAs at 1.0, control strength 0.85 then 0.5, seed 11.
Afterwards: POST /free {"unload_models": true, "free_memory": true}. Please report the seconds per step, the total time, and put the mp4 here.

Not run on the PC yet. The same method works in the cloud.

## Models (all Apache-2.0, already on joe's PC, checksums matched)
| Folder in ComfyUI/models | File | From |
|---|---|---|
| diffusion_models | wan2.2_fun_vace_high_noise_14B_fp8_scaled.safetensors, wan2.2_fun_vace_low_noise_14B_fp8_scaled.safetensors (17.3 GB each) | https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged, original https://huggingface.co/alibaba-pai/Wan2.2-VACE-Fun-A14B |
| loras | wan22_seko2_high.safetensors, wan22_seko2_low.safetensors (1.2 GB each) | https://huggingface.co/lightx2v/Wan2.2-Lightning (T2V-A14B 4steps Seko-V2.0) |
| vae | wan_2.1_vae.safetensors | https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged |
| text_encoders | umt5_xxl_fp8_e4m3fn_scaled.safetensors | already used by the studio |

No add-on for ComfyUI is needed. The two Q4_K_M .gguf files in models/unet are unused spares.
