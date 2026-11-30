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
    for pixels, sample_rate, colors in ((width, fps, 160), (384, 15, 128), (320, 12, 96)):
        filters = [
            f"[{i}:v]fps={sample_rate},scale={pixels}:-2:flags=lanczos,hqdn3d=2:2:5:5,setsar=1,setpts=PTS-STARTPTS[v{i}]"
            for i in range(len(paths))
        ]
        sequence = "".join(f"[v{i}]" for i in range(len(paths)))
        filters.extend((
            f"{sequence}concat=n={len(paths)}:v=1:a=0,split[frames][sample]",
            f"[sample]palettegen=max_colors={colors}[palette]",
            "[frames][palette]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle[out]",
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
