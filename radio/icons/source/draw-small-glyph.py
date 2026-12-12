from PIL import Image, ImageDraw
S=1024
G=(0,166,62);Y=(255,206,0);R=(230,30,30)
def make(arm=True,grooves=True):
    im=Image.new('RGBA',(S,S),(0,0,0,0)); d=ImageDraw.Draw(im)
    d.rounded_rectangle([0,0,S-1,S-1],200,fill=(8,8,8,255))
    # rasta rim: 3 concentric rounded rects (green outer-left feel simplified)
    cx,cy=470,512; rd=430
    d.ellipse([cx-rd,cy-rd,cx+rd,cy+rd],fill=(20,20,20,255))
    if grooves:
        for k in range(rd-30,250,-34):
            d.ellipse([cx-k,cy-k,cx+k,cy+k],outline=(55,55,55,255),width=6)
    lr=250
    lab=Image.new('RGBA',(S,S),(0,0,0,0)); ld=ImageDraw.Draw(lab)
    ld.rectangle([0,0,S,cy-lr/3],fill=G); ld.rectangle([0,cy-lr/3,S,cy+lr/3],fill=Y); ld.rectangle([0,cy+lr/3,S,S],fill=R)
    m=Image.new('L',(S,S),0); ImageDraw.Draw(m).ellipse([cx-lr,cy-lr,cx+lr,cy+lr],fill=255)
    im.paste(lab,(0,0),m)
    d.ellipse([cx-70,cy-70,cx+70,cy+70],fill=(8,8,8,255))
    if arm:
        d.line([(880,140),(900,560),(760,720)],fill=(220,220,220,255),width=46,joint='curve')
        d.ellipse([835,95,925,185],fill=(235,235,235,255))
        d.rounded_rectangle([700,660,800,770],20,fill=(240,240,240,255))
    return im
make().save('glyph-full.png'); make(arm=False,grooves=False).save('glyph-min.png')
