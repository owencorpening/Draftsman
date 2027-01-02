#!/usr/bin/env bash
# Cuts the "one article, two AI apps" demo from two screen recordings: the
# demo article placed by one app, then by another. Adds a title card, a label
# before each clip, a label in the corner while it plays, and an end card;
# speeds each clip up so it plays in about CLIP_SECONDS; drops the sound.
#
#   bash scripts/render-agents-demo.sh A.webm B.webm [out-dir]
#
# Settings, as environment variables:
#   A_NAME, B_NAME   the apps' names on screen (Claude Code, Gemini CLI)
#   A_IN, A_OUT      where to cut clip A, in seconds (default: all of it)
#   B_IN, B_OUT      the same for clip B
#   END_TITLE        the end card's big line (default "Same tools. Same review.")
#   CLIP_SECONDS     how long each clip plays after speeding up (default 20)
#   SQUARE_CROP      for the square cut only, the part of each recording to
#                    keep, as ffmpeg's crop w:h:x:y (for example the terminal's
#                    left half of a 3840x2160 screen: 1920:2160:0:0)
#   THREADS          how many threads ffmpeg uses for each clip and card; fewer
#                    use less memory (default 0: ffmpeg decides)
#
# Writes out-dir/agents-demo.mp4 (1920x1080) and out-dir/agents-demo-square.mp4
# (1080x1080, for LinkedIn), both H.264 at 30 frames a second, no sound.
# `--self-test` renders two made-up clips and checks the result.

set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
font="$repo/test/fixtures/fonts/DejaVuSans.ttf"
for tool in ffmpeg ffprobe; do
  command -v "$tool" >/dev/null || { echo "$tool isn't installed." >&2; exit 2; }
done

# OAT design system colours: ink background,
# limestone text, brass light for emphasis on dark.
BG='0x1E2226'
FG='0xF4F1EA'
ACCENT='0xD9A93A'
FPS=30

duration() { ffprobe -v error -show_entries format=duration -of csv=p=0 "$1"; }

# Writes text safe for drawtext's text= option to a file and echoes the path.
textfile() {
  local f
  f="$(mktemp "$work/text-XXXXXX")"
  printf '%s' "$1" >"$f"
  echo "$f"
}

# card <out> <seconds> <big line> <small line> <w> <h>
card() {
  local out="$1" secs="$2" big small w="$5" h="$6" size
  # A twelfth of the height, or less where the frame is narrow, so the longest line fits.
  size=$((h / 12 < w / 17 ? h / 12 : w / 17))
  big="$(textfile "$3")"
  small="$(textfile "$4")"
  ffmpeg -v error -y -f lavfi -i "color=c=$BG:s=${w}x${h}:r=$FPS:d=$secs" \
    -vf "drawtext=fontfile=$font:textfile=$big:fontcolor=$FG:fontsize=$size:x=(w-text_w)/2:y=h/2-text_h-20,\
drawtext=fontfile=$font:textfile=$small:fontcolor=$ACCENT:fontsize=$size/2:x=(w-text_w)/2:y=h/2+30" \
    -c:v libx264 -pix_fmt yuv420p -threads "${THREADS:-0}" -r "$FPS" "$out"
}

# clip <out> <in-file> <name> <in> <out-time> <w> <h>
clip() {
  local out="$1" src="$2" name="$3" t_in="$4" t_out="$5" w="$6" h="$7" len speed label
  len="$(awk -v a="$t_in" -v b="$t_out" 'BEGIN { print b - a }')"
  speed="$(awk -v l="$len" -v t="${CLIP_SECONDS:-20}" 'BEGIN { s = l / t; if (s < 1) s = 1; printf "%.3f", s }')"
  if [[ "$speed" == "1.000" ]]; then label="$(textfile "$name")"; else label="$(textfile "$name  ·  $(awk -v s="$speed" 'BEGIN { t = sprintf(s < 9.95 ? "%.1f" : "%.0f", s); sub(/\.0$/, "", t); print t }')× speed")"; fi
  local crop=''
  if [[ "$w" == "$h" && -n "${SQUARE_CROP:-}" ]]; then crop="crop=$SQUARE_CROP,"; fi
  # Crop (square only), scale to fit, pad to the frame, speed up, then the name in the top left.
  ffmpeg -v error -y -threads "${THREADS:-0}" -ss "$t_in" -to "$t_out" -i "$src" -an \
    -vf "${crop}scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=$BG,setpts=PTS/$speed,fps=$FPS,\
drawtext=fontfile=$font:textfile=$label:fontcolor=$FG:fontsize=h/30:box=1:boxcolor=$BG@0.85:boxborderw=14:x=24:y=24" \
    -c:v libx264 -pix_fmt yuv420p -threads "${THREADS:-0}" -r "$FPS" "$out"
}

# render <A> <B> <out-file> <w> <h>
render() {
  local a="$1" b="$2" out="$3" w="$4" h="$5" a_name="${A_NAME:-Claude Code}" b_name="${B_NAME:-Gemini CLI}"
  local a_out="${A_OUT:-$(duration "$a")}" b_out="${B_OUT:-$(duration "$b")}"
  card "$work/1.mp4" 3 'One article. Two AI apps.' 'Draftsman works in the AI app you use' "$w" "$h"
  card "$work/2.mp4" 1.5 "$a_name" 'places the demo article' "$w" "$h"
  clip "$work/3.mp4" "$a" "$a_name" "${A_IN:-0}" "$a_out" "$w" "$h"
  card "$work/4.mp4" 1.5 "$b_name" 'places the same article' "$w" "$h"
  clip "$work/5.mp4" "$b" "$b_name" "${B_IN:-0}" "$b_out" "$w" "$h"
  card "$work/6.mp4" 4 "${END_TITLE:-Same tools. Same review.}" 'github.com/owencorpening/Draftsman' "$w" "$h"
  printf "file '%s'\n" "$work"/{1,2,3,4,5,6}.mp4 >"$work/list.txt"
  ffmpeg -v error -y -f concat -safe 0 -i "$work/list.txt" -c copy -movflags +faststart "$out"
}

self_test() {
  local secs
  dir="$(mktemp -d)"
  trap 'rm -rf "$dir"' EXIT
  # Two made-up recordings unlike each other: 1080p at 60 fps with sound,
  # and 720p at 30 fps. Small, with few threads, because this runs beside the
  # other tests: at 4K with a thread per core it took over 1 GB of memory.
  ffmpeg -v error -y -f lavfi -i "testsrc2=s=1920x1080:r=60:d=12" -f lavfi -i "sine=d=12" -c:v libvpx-vp9 -deadline realtime -cpu-used 8 -b:v 1M -c:a libopus "$dir/a.webm"
  ffmpeg -v error -y -f lavfi -i "testsrc=s=1280x720:r=30:d=6" -c:v libvpx-vp9 -deadline realtime -cpu-used 8 -b:v 1M "$dir/b.webm"
  THREADS=2 CLIP_SECONDS=4 A_IN=2 A_OUT=10 "$0" "$dir/a.webm" "$dir/b.webm" "$dir/out" >/dev/null
  for f in agents-demo.mp4:1920x1080 agents-demo-square.mp4:1080x1080; do
    local file="$dir/out/${f%%:*}" size="${f##*:}" got
    got="$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,width,height,r_frame_rate -of csv=p=0 "$file")"
    [[ "$got" == "h264,${size/x/,},30/1" ]] || { echo "self-test: $file is $got, expected h264 $size 30/1" >&2; exit 1; }
    [[ -z "$(ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 "$file")" ]] || { echo "self-test: $file has sound" >&2; exit 1; }
    # Cards 3 + 1.5 + 1.5 + 4 = 10 s, clip A 8 s at 2x = 4 s, clip B 6 s at 1.5x = 4 s.
    secs="$(duration "$file")"
    awk -v s="$secs" 'BEGIN { exit !(s > 17.5 && s < 18.5) }' || { echo "self-test: $file is $secs s, expected about 18" >&2; exit 1; }
  done
  echo "self-test passed"
}

if [[ "${1:-}" == "--self-test" ]]; then self_test; exit 0; fi
if [[ $# -lt 2 ]]; then
  sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
fi
a="$(realpath "$1")"
b="$(realpath "$2")"
out_dir="${3:-$(dirname "$a")/out}"
mkdir -p "$out_dir"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

render "$a" "$b" "$out_dir/agents-demo.mp4" 1920 1080
render "$a" "$b" "$out_dir/agents-demo-square.mp4" 1080 1080
for f in "$out_dir"/agents-demo.mp4 "$out_dir"/agents-demo-square.mp4; do
  printf '%s  %.1f s\n' "$f" "$(duration "$f")"
done
