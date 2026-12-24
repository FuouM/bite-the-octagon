"""Rebuild the Street take from the project's matched frames.

Writes projects/octagon/video/assets/takes/take-st.webm. Afterwards run
`bun run pve assets refresh take-st -p octagon` and `bun run site:data -- octagon --keep-audio`.
"""
from pathlib import Path
import subprocess as sp

root = Path(__file__).resolve().parents[1]
assets = root / 'projects/octagon/video/assets'
source = assets / 'sheets/st%d.jpg'
# Frames 0..2 and 43 are from other shots. Hold the nearest clean exposure
# at both ends so that the original 44 indices stay valid.
filters = ('trim=start_frame=3:end_frame=43,setpts=PTS-STARTPTS,'
           'tpad=start_mode=clone:start=3:stop_mode=clone:stop=1,setpts=N/30/TB,'
           'crop=620:348:10:6,scale=1248:702:flags=lanczos:in_range=full:out_range=tv,'
           'setsar=1,format=yuv420p,hqdn3d=1.25:1.6:2.2:2.4,unsharp=7:7:0.85')
# The colour matrix is named (BT.601): the footage pack of pve reads a file of this size without one as BT.709.
sp.run(['ffmpeg','-v','error','-y','-threads','2','-filter_threads','1','-framerate','30',
        '-i',source,'-vf',filters,'-vsync','0','-frames:v','44','-c:v','libvpx-vp9','-threads','3',
        '-deadline','realtime','-cpu-used','4','-auto-alt-ref','0','-g','12',
        '-b:v','0','-crf','16','-colorspace','bt470bg',assets/'takes/take-st.webm'],check=True)
