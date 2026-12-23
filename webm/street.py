"""Rebuild the Street take from the project's matched frames."""
from pathlib import Path
import json
import subprocess as sp

root = Path(__file__).resolve().parents[1]
stage = root / 'webm/clips/live/stage'
source = root / 'projects/octagon/video/assets/st%d.jpg'
plan = json.loads((stage / 'perform.json').read_text())
clip = plan['st']
# Frames 0..2 and 43 are from other shots. Hold the nearest clean exposure
# at both ends so that the original 44 indices stay valid.
filters = ('trim=start_frame=3:end_frame=43,setpts=PTS-STARTPTS,'
           'tpad=start_mode=clone:start=3:stop_mode=clone:stop=1,setpts=N/30/TB,'
           'crop=620:348:10:6,scale=1248:702:flags=lanczos:in_range=full:out_range=tv,'
           'setsar=1,format=yuv420p,hqdn3d=1.25:1.6:2.2:2.4,unsharp=7:7:0.85')
clip.update(file='live/stage/street.webm', width=1248, height=702, planar=True,
            mobile=dict(file='live/stage/mobile/street.webm', width=768, height=432))
for v in (clip,clip['mobile']):
    vf = filters if v is clip else filters+',scale=768:432:flags=lanczos,unsharp=5:5:0.35'
    sp.run(['ffmpeg','-v','error','-y','-threads','2','-filter_threads','1','-framerate','30',
            '-i',source,'-vf',vf,'-vsync','0','-frames:v','44','-c:v','libvpx-vp9','-threads','3',
            '-deadline','realtime','-cpu-used','4','-auto-alt-ref','0','-g','12',
            '-b:v','0','-crf','16',root/'webm/clips'/v['file']],check=True)
(stage/'perform.json').write_text(json.dumps(plan,separators=(',',':')))
