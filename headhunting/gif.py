"""Encode a finite Discord attachment, leaving its last frame on screen."""
import subprocess


GIF_FPS = 20
ATTACHMENT_LIMIT = 8 * 1024 * 1024


def encode_gif(paths, output, width, *, fps=GIF_FPS, hold=0):
    inputs = []
    for path in paths:
        inputs.extend(("-i", str(path)))

    # Longer voice lines and richly colored operators compress to different sizes.
    # Keep the full animation and reduce its dimensions only if the upload is too large.
    if hold:
        profiles = [(width, fps, 256, 3, hold), (384, 15, 192, 3, hold), (320, 12, 128, 4, hold)]
    else:
        profiles = [(width, fps, 160, 5, 0), (384, 15, 128, 5, 0)]
    profiles.append((320, 12, 96, 5, 0))
    for pixels, sample_rate, colors, bayer_scale, palette_hold in profiles:
        filters = [
            f"[{i}:v]fps={sample_rate},scale={pixels}:-2:flags=lanczos,hqdn3d=2:2:5:5,setsar=1,setpts=PTS-STARTPTS[v{i}]"
            for i in range(len(paths))
        ]
        sequence = "".join(f"[v{i}]" for i in range(len(paths)))
        # The final GIF delay adds no frames to palettegen. Sample the held lineup
        # for its display time so the long reveal doesn't crowd out the glow colors.
        hold_sample = f"tpad=stop_mode=clone:stop_duration={palette_hold}," if palette_hold else ""
        filters.extend((
            f"{sequence}concat=n={len(paths)}:v=1:a=0,split[frames][sample]",
            f"[sample]{hold_sample}palettegen=max_colors={colors}[palette]",
            f"[frames][palette]paletteuse=dither=bayer:bayer_scale={bayer_scale}:diff_mode=rectangle[out]",
        ))
        subprocess.run([
            "ffmpeg", "-nostdin", "-loglevel", "error", "-y", *inputs,
            "-filter_complex_threads", "1", "-filter_complex", ";".join(filters),
            "-map", "[out]", "-an", "-loop", "-1", "-final_delay",
            str(round(100 / sample_rate) + 100 * hold), str(output),
        ], check=True)
        if output.stat().st_size <= ATTACHMENT_LIMIT:
            return
    raise ValueError("Recruitment GIF exceeds the attachment limit")
