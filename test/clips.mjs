// Clips whose frames carry their own number as a barcode: 16 blocks along the top, the lowest bit first.
import { execFileSync } from 'node:child_process'

export const KINDS = {
  '30.mp4': ['30'], 'ntsc.mp4': ['30000/1001'], '60.mp4': ['60'],
  'uneven.mp4': ['30', "select='not(eq(mod(n\\,7)\\,3)+between(mod(n\\,100)\\,50\\,58))',"],
  'wobbly.mp4': ['30', "settb=1/90000,setpts='PTS+1100*sin(N*1.7)',", '-video_track_timescale', '90000', '-enc_time_base:v', '1/90000'],
  'film.mkv': ['24000/1001'], 'late.ts': ['25', '', '-output_ts_offset', '7'],
}
export function clip(file, kind, seconds = 4) {
  const [rate, filter = '', ...codec] = KINDS[kind], code = "geq=lum='if(lt(Y\\,H/8)\\,255*mod(floor(N/pow(2\\,floor(X*16/W)))\\,2)\\,90)':cb=128:cr=128"
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=s=320x180:r=${rate}:d=${seconds}`, '-f', 'lavfi', '-i', `aevalsrc='if(lt(mod(t,1),0.05),0.3*sin(5529*t),0)':d=${seconds}`,
    '-vf', `${filter}${code}`, '-fps_mode', 'passthrough', '-g', '250', ...codec, file])
  return file
}
/** The number in a picture file. With a place, that part of the picture: width:height:x:y. */
export function numberIn(file, place = 'iw:ih/16:0:0') {
  const line = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-vf', `crop=${place},scale=16:1:flags=area,format=gray`, '-f', 'rawvideo', '-'])
  return [...line].reduce((sum, value, bit) => sum + (value > 128 ? 2 ** bit : 0), 0)
}
