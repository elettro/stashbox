import io, struct, sys
from PIL import Image, ImageDraw
out=sys.argv[1]
src=Image.open('mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png').convert('RGBA')
# rounded-corner version of the real app icon (transparent corners)
m=Image.new('L',(4096,4096),0); ImageDraw.Draw(m).rounded_rectangle([0,0,4095,4095],900,fill=255)
art=src.copy(); art.putalpha(m.resize((1024,1024),Image.LANCZOS))
glyph=Image.open('/tmp/fav/glyph-full.png')
def save(im,s,name): r=im.resize((s,s),Image.LANCZOS); r.save(f'{out}/{name}',optimize=True); return r
i16=save(glyph,16,'favicon-16.png'); i32=save(glyph,32,'favicon-32.png'); i48=save(art,48,'favicon-48.png')
save(src,180,'apple-touch-icon.png')  # opaque; iOS rounds corners itself
save(art,192,'icon-192.png'); save(art,512,'icon-512.png')
# ICO with embedded PNGs
imgs=[]
for im in (i16,i32,i48):
    b=io.BytesIO(); im.save(b,'PNG'); imgs.append((im.size[0],b.getvalue()))
hdr=struct.pack('<HHH',0,1,len(imgs)); off=6+16*len(imgs); ents=b''; data=b''
for s,d in imgs:
    ents+=struct.pack('<BBBBHHII',s%256,s%256,0,0,1,32,len(d),off+len(data)); data+=d
open(f'{out}/favicon.ico','wb').write(hdr+ents+data)
