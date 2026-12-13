from PIL import Image, ImageDraw, ImageFont, ImageFilter
import sys
S=1024; ART=Image.open('/home/user/proyavka/pc-app/icon.png').convert('RGBA')
F=lambda px: ImageFont.truetype('/usr/share/fonts/opentype/inter/InterDisplay-Black.otf', px)
def rr(sz, r): m=Image.new('L', sz, 0); ImageDraw.Draw(m).rounded_rectangle([0,0,sz[0]-1,sz[1]-1], r, fill=255); return m
def page_mask(x0,y0,x1,y1,fold,r):
    m=Image.new('L',(S,S),0); d=ImageDraw.Draw(m)
    d.rounded_rectangle([x0,y0,x1,y1], r, fill=255)
    d.polygon([(x1-fold,y0-2),(x1+2,y0-2),(x1+2,y0+fold)], fill=0)
    return m
def shadow(mask, off=10, blur=18, a=90):
    s=Image.new('RGBA',(S,S),(0,0,0,0)); sh=mask.point(lambda v: v*a//255)
    s.putalpha(sh.filter(ImageFilter.GaussianBlur(blur))); out=Image.new('RGBA',(S,S),(0,0,0,0)); out.paste(s,(0,off),s); return out
def label(img, text, box, fill, color):
    d=ImageDraw.Draw(img); x0,y0,x1,y1=box; d.rounded_rectangle(box, (y1-y0)//4, fill=fill)
    px=int((y1-y0)*0.78); f=F(px)
    while d.textlength(text,font=f) > (x1-x0)*0.86: px-=4; f=F(px)
    d.text(((x0+x1)/2,(y0+y1)/2), text, font=f, fill=color, anchor='mm')
def variant(v, text='PSD'):
    img=Image.new('RGBA',(S,S),(0,0,0,0))
    x0,y0,x1,y1,fold,r=150,40,874,984,190,48
    pm=page_mask(x0,y0,x1,y1,fold,r); img.alpha_composite(shadow(pm))
    if v=='A': # светлый лист, плитка с лапкой, розовая плашка типа
        pg=Image.new('RGBA',(S,S),(246,244,248,255)); img.paste(pg,(0,0),pm)
        tile=ART.resize((520,520), Image.LANCZOS); tm=rr((520,520),110); img.paste(tile,(252,190),tm)
        label(img, text, (200,760,824,930), (232,96,150,255), (255,255,255,255))
    if v=='B': # тёмный лист как фон Проявки, лапка, янтарный тип
        pg=Image.new('RGBA',(S,S),(30,31,40,255)); img.paste(pg,(0,0),pm)
        tile=ART.resize((560,560), Image.LANCZOS); tm=rr((560,560),120); img.paste(tile,(232,170),tm)
        d=ImageDraw.Draw(img); f=F(190); d.text((512,860), text, font=f, fill=(240,180,106,255), anchor='mm')
    if v=='C': # вся картинка лапки на листе, плашка типа снизу
        art=ART.resize((S,S), Image.LANCZOS); img.paste(art,(0,0),pm)
        band=Image.new('RGBA',(S,S),(0,0,0,0)); ImageDraw.Draw(band).rectangle([0,770,S,S], fill=(18,19,26,235))
        bm=Image.new('L',(S,S),0); bm.paste(pm.crop((0,0,S,S))); band.putalpha(Image.composite(band.getchannel('A'), Image.new('L',(S,S),0), pm))
        img.alpha_composite(band); d=ImageDraw.Draw(img); d.text((512,878), text, font=F(170), fill=(255,255,255,255), anchor='mm')
    if v!='A':
        edge=pm.filter(ImageFilter.MaxFilter(1)); inner=pm.filter(ImageFilter.MinFilter(9)); ring=Image.eval(Image.merge('L',[edge]).point(lambda x:x), lambda x:x)
        from PIL import ImageChops; ring=ImageChops.subtract(pm, inner); ol=Image.new('RGBA',(S,S),(120,122,140,255)); img.paste(ol,(0,0),ring)
    # загнутый уголок
    d=ImageDraw.Draw(img); fc=(214,208,222,255) if v=='A' else (70,72,88,255)
    d.polygon([(x1-fold,y0),(x1-fold,y0+fold-30),(x1-fold+30,y0+fold),(x1,y0+fold)], fill=fc)
    return img
for v in 'ABC':
    im=variant(v); im.save(f'icons/{v}-1024.png')
# лист сравнения: 256, 48, 32, 16 на светлом и тёмном фоне Проводника
sheet=Image.new('RGBA',(3*560,2*330),(255,255,255,255)); dd=ImageDraw.Draw(sheet)
for i,v in enumerate('ABC'):
    im=Image.open(f'icons/{v}-1024.png')
    for row,bg in enumerate([(255,255,255,255),(32,32,32,255)]):
        X=i*560; Y=row*330; dd.rectangle([X,Y,X+559,Y+329], fill=bg)
        x=X+20
        for s in (256,48,32,16):
            t=im.resize((s,s), Image.LANCZOS); sheet.alpha_composite(t,(x, Y+30+(256-s)//2)); x+=s+20
        dd.text((X+20,Y+300), 'Вариант '+v, font=ImageFont.truetype('/usr/share/fonts/opentype/inter/Inter-Bold.otf',22), fill=(120,120,120,255))
sheet.convert('RGB').save('icons/sheet.png')

# --- маленькие размеры рисуются отдельно, чтобы «PSD» читалось и на 16 px
STY={'A':((246,244,248),(232,96,150),(255,255,255)), 'B':((30,31,40),(30,31,40),(240,180,106)), 'C':((18,19,26),(18,19,26),(255,255,255))}
def small(v, s, text='PSD'):
    K=8; W=s*K; img=Image.new('RGBA',(W,W),(0,0,0,0)); d=ImageDraw.Draw(img)
    page,band,tc=STY[v]; x0=int(W*0.06); x1=W-x0-1
    d.rounded_rectangle([x0,0,x1,W-1], int(W*0.08), fill=page+(255,), outline=(150,150,165,255) if v!='A' else (190,186,200,255), width=K)
    art=ART.crop((180,180,470,470)).resize((x1-x0-2*K, int(W*0.52)), Image.LANCZOS)  # подушечка лапки крупно
    am=rr(art.size, int(W*0.05)); img.paste(art,(x0+K,K),am)
    img=img.resize((s,s), Image.LANCZOS)
    # тип — прямо в нужном размере, без размытия
    d=ImageDraw.Draw(img); bh=max(6,int(s*0.42)); by=s-bh
    d.rectangle([int(s*0.06),by,s-int(s*0.06)-1,s-1], fill=band+(255,))
    px=bh+2; f=F(px)
    while d.textlength(text,font=f) > s*0.86 and px>5: px-=1; f=F(px)
    d.text((s/2, by+bh/2), text, font=f, fill=tc+(255,), anchor='mm')
    return img
def build(v):
    big=Image.open(f'icons/{v}-1024.png'); out={}
    for s in (256,128,64,48): out[s]=big.resize((s,s), Image.LANCZOS)
    for s in (32,24,20,16): out[s]=small(v,s)
    return out
sheet=Image.new('RGBA',(3*560,2*330),(255,255,255,255)); dd=ImageDraw.Draw(sheet)
for i,v in enumerate('ABC'):
    ic=build(v)
    for row,bg in enumerate([(255,255,255,255),(32,32,32,255)]):
        X=i*560; Y=row*330; dd.rectangle([X,Y,X+559,Y+329], fill=bg); x=X+20
        sheet.alpha_composite(ic[256].resize((200,200),Image.LANCZOS),(x,Y+20)); x+=215
        for s in (48,32,16):
            sheet.alpha_composite(ic[s],(x,Y+40)); 
            z=ic[s].resize((s*3 if s<48 else s*2,)*2, Image.NEAREST); sheet.alpha_composite(z,(x,Y+100)); x+=max(z.size[0],s)+14
        dd.text((X+20,Y+295), 'Вариант '+v+'   (справа: 48, 32, 16 px и они же крупно)', font=ImageFont.truetype('/usr/share/fonts/opentype/inter/Inter-Bold.otf',18), fill=(130,130,130,255))
    ic[256].save(f'icons/{v}.ico', sizes=[(s,s) for s in (256,128,64,48,32,24,20,16)], append_images=[ic[s] for s in (128,64,48,32,24,20,16)])
sheet.convert('RGB').save('icons/sheet2.png')
