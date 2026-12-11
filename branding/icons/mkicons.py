import json, math, sys
f=lambda v: ('%.1f'%v).rstrip('0').rstrip('.')
def rr(x,y,w,h,r):
    return f"M{f(x+r)},{f(y)}H{f(x+w-r)}A{r},{r} 0 0 1 {f(x+w)},{f(y+r)}V{f(y+h-r)}A{r},{r} 0 0 1 {f(x+w-r)},{f(y+h)}H{f(x+r)}A{r},{r} 0 0 1 {f(x)},{f(y+h-r)}V{f(y+r)}A{r},{r} 0 0 1 {f(x+r)},{f(y)}Z"
def P(d,c,**kw):
    extra=''.join(f' {k.replace("_","-")}="{v}"' for k,v in kw.items())
    return f'<path class="{c}" d="{d}"{extra}/>'
def C(cx,cy,r,c,**kw):
    extra=''.join(f' {k.replace("_","-")}="{v}"' for k,v in kw.items())
    return f'<circle class="{c}" cx="{f(cx)}" cy="{f(cy)}" r="{f(r)}"{extra}/>'
def S(d,c,w,cap='round',join='round'):  # stroked line
    return f'<path class="{c}" d="{d}" stroke-width="{w}" stroke-linecap="{cap}" stroke-linejoin="{join}"/>'
def pt(cx,cy,r,deg): a=math.radians(deg); return cx+r*math.cos(a), cy+r*math.sin(a)
def arc(cx,cy,r,a0,a1):  # clockwise from a0 to a1 (degrees)
    x0,y0=pt(cx,cy,r,a0); x1,y1=pt(cx,cy,r,a1)
    large=1 if (a1-a0)%360>180 else 0
    return f"M{f(x0)},{f(y0)}A{r},{r} 0 {large} 1 {f(x1)},{f(y1)}"
def head(x,y,deg,size=44):  # filled arrowhead pointing along deg
    a=math.radians(deg)
    tip=(x+size*.55*math.cos(a), y+size*.55*math.sin(a))
    l=(x+size*.6*math.cos(a+2.2), y+size*.6*math.sin(a+2.2))
    r=(x+size*.6*math.cos(a-2.2), y+size*.6*math.sin(a-2.2))
    return f"M{f(tip[0])},{f(tip[1])}L{f(l[0])},{f(l[1])}L{f(r[0])},{f(r[1])}Z"
def gear_poly(cx,cy,n,ro,ri,tip,base,rot=-90):
    pts=[]
    for i in range(n):
        c=rot+i*360/n
        for ang,rad in ((c-base,ri),(c-tip,ro),(c+tip,ro),(c+base,ri)):
            pts.append(pt(cx,cy,rad,ang))
    return 'M'+'L'.join(f(x)+','+f(y) for x,y in pts)+'Z'

I={}
# ---- the three the user picked (now in colour)
pts=[pt(128,136,96 if i%2==0 else 50,-97+i*36) for i in range(10)]
star='M'+'L'.join(f(x)+','+f(y) for x,y in pts)+'Z'
I['star']=P(star,'fs-y',stroke_width=34,stroke_linejoin='round')+P("M96,104c6-14 18-22 26-20",'s-yl',fill='none',stroke_width=12,stroke_linecap='round')
I['home']=(P("M176,40H204V100L176,76Z",'f-r')+P("M128,66L210,136V226H46V136Z",'f-bl')
           +P("M106,226V178a12,12 0 0 1 12,-12h20a12,12 0 0 1 12,12V226Z",'f-y')
           +S("M22,122L128,30L234,122",'s-r',24,'round','miter'))
I['settings']=S(gear_poly(128,128,10,112,88,9.5,13.5),'s-s',16)+C(128,128,34,'s-t',stroke_width=16)
# ---- everything else
I['clock']=C(128,128,108,'f-p')+C(128,128,80,'f-w')+S("M128,76V128L164,150",'s-p',20)+C(128,128,12,'f-o')
I['files']=P(rr(92,20,128,164,20),'f-t')+P(rr(36,72,128,164,20),'f-g')+''.join(P(rr(60,y,w,16,8),'f-w') for y,w in ((112,80),(144,80),(176,52)))
I['monitor']=P(rr(16,32,224,156,22),'f-s')+P(rr(36,52,184,116,8),'f-bl')+P("M60,72L148,72L60,144Z",'f-sky',opacity='.35')+P(rr(112,186,32,26,0),'f-s')+P(rr(68,208,120,22,11),'f-s')
I['search']=S("M166,166L222,222",'s-o',34)+C(110,110,76,'f-sky')+C(110,110,76,'s-s',stroke_width=22)+P("M70,104a42,42 0 0 1 34,-34",'s-w',fill='none',stroke_width=12,stroke_linecap='round')
I['copy']=P(rr(88,24,144,144,26),'f-sky')+P(rr(24,88,144,144,26),'f-bl')
eye="M16,128C56,52 200,52 240,128C200,204 56,204 16,128Z"
I['eye']=P(eye,'f-w')+C(128,128,46,'f-bl')+C(128,128,20,'f-d')+C(144,112,10,'f-w')
I['eyeOff']=P(eye,'f-s')+C(128,128,46,'f-w')+C(128,128,20,'f-d')+S("M40,40L216,216",'s-r',24)
I['refresh']=S(arc(128,128,84,-40,260),'s-g',24)+P(head(*pt(128,128,84,262),352,58),'f-g')
I['restart']=S(arc(128,128,84,-40,260),'s-o',24)+P(head(*pt(128,128,84,262),352,58),'f-o')
I['arrow']=S("M36,128H204",'s-bl',28)+S("M140,64L204,128L140,192",'s-bl',28)
I['lock']=S("M80,116V88a48,48 0 0 1 96,0V116",'s-s',24)+P(rr(40,108,176,128,28),'f-y')+C(128,160,18,'f-d')+P(rr(120,168,16,36,8),'f-d')
I['shield']=P("M128,40C112,22 72,16 34,30V122C34,190 78,226 128,246C178,226 222,190 222,122V30C184,16 144,22 128,40Z",'f-g')+S("M84,130L116,162L176,102",'s-w',28,'butt','miter')
I['activity']=S("M16,140H68L96,62L148,198L176,128H212",'s-pk',24)+C(226,128,16,'f-pk')
I['windows']=''.join(P(rr(x,y,98,98,10),'f-bl') for x,y in ((24,24),(134,24),(24,134),(134,134)))
spk="M36,96H80L136,48V208L80,160H36Z"
I['speaker']=P(spk,'fs-s',stroke_width=14,stroke_linejoin='round')+S("M172,100a40,40 0 0 1 0,56",'s-bl',20)+S("M200,72a80,80 0 0 1 0,112",'s-bl',20)
I['mute']=P(spk,'fs-s',stroke_width=14,stroke_linejoin='round')+S("M176,100L228,152M228,100L176,152",'s-r',22)
I['camera']=P(rr(84,40,88,40,12),'f-pk')+P(rr(16,64,224,156,28),'f-pk')+C(128,142,56,'f-w')+C(128,142,36,'f-d')+C(140,130,10,'f-w')+C(204,96,10,'f-y')
I['maximize']=''.join(S(d,'s-t',26) for d in ("M36,96V36H96","M160,36H220V96","M220,160V220H160","M96,220H36V160"))
I['power']=S(arc(128,136,88,-55,235),'s-r',26)+S("M128,24V120",'s-r',26)
I['mouse']=P(rr(60,20,136,216,68),'f-s')+S("M60,112H196",'s-d',10,'butt')+S("M128,20V112",'s-d',10,'butt')+P(rr(116,48,24,40,12),'f-bl')
I['clipboard']=P(rr(36,36,184,204,24),'f-o')+P(rr(60,68,136,148,10),'f-w')+''.join(P(rr(84,y,w,14,7),'f-s') for y,w in ((104,88),(134,88),(164,56)))+P(rr(88,16,80,44,14),'f-s')
I['edit']=('<g transform="rotate(45 128 128)">'+P(rr(100,44,56,136,6),'f-y')+P("M100,180H156L128,236Z",'f-tan')+P("M117,214H139L128,236Z",'f-d')+P(rr(100,12,56,40,12),'f-pk')+'</g>')
I['trash']=(P(rr(32,44,192,28,14),'f-r')+S("M100,50V40a12,12 0 0 1 12,-12h32a12,12 0 0 1 12,12V50",'s-r',16)
            +P("M52,84H204L190,220a18,18 0 0 1 -18,16H84a18,18 0 0 1 -18,-16Z",'f-r')+''.join(P(rr(x,112,16,92,8),'f-w') for x in (88,120,152)))
I['check']=C(128,128,112,'f-g')+S("M76,132L112,168L184,92",'s-w',28)
I['alert']=P("M128,32L232,214H24Z",'fs-y',stroke_width=30,stroke_linejoin='round')+P(rr(116,92,24,76,12),'f-d')+C(128,196,14,'f-d')
I['download']=S("M28,160V196a28,28 0 0 0 28,28H200a28,28 0 0 0 28,-28V160",'s-s',24)+S("M128,28V148",'s-g',26)+S("M76,100L128,152L180,100",'s-g',26)
I['upload']=S("M28,160V196a28,28 0 0 0 28,28H200a28,28 0 0 0 28,-28V160",'s-s',24)+S("M128,152V32",'s-bl',26)+S("M76,84L128,32L180,84",'s-bl',26)
I['chat']=P(rr(20,32,216,160,44)+"M64,180L52,232L120,188Z",'f-p')+''.join(C(x,112,16,'f-w') for x in (80,128,176))
I['send']=P("M236,20L20,112L104,148Z",'fs-bl',stroke_width=12,stroke_linejoin='round')+P("M104,148L236,20L140,236Z",'fs-sky',stroke_width=12,stroke_linejoin='round')
I['x']=S("M60,60L196,196M196,60L60,196",'s-s',30)
I['actual']=P(rr(20,44,216,168,26),'f-t')+P(rr(40,64,176,128,12),'f-d')+P(rr(76,92,20,72,6),'f-t')+C(128,108,10,'f-t')+C(128,148,10,'f-t')+P(rr(160,92,20,72,6),'f-t')
I['external']=S("M112,44H68a28,28 0 0 0 -28,28V188a28,28 0 0 0 28,28H184a28,28 0 0 0 28,-28V144",'s-s',22)+S("M140,36H220V116M216,40L124,132",'s-bl',24)
I['arrowIn']=S("M204,52L76,180",'s-g',28)+S("M68,92V188H164",'s-g',28)
I['arrowOut']=S("M52,204L180,76",'s-bl',28)+S("M92,68H188V164",'s-bl',28)
I['folder']=P("M20,72a24,24 0 0 1 24,-24H100L124,72H212a24,24 0 0 1 24,24V196a24,24 0 0 1 -24,24H44a24,24 0 0 1 -24,-24Z",'f-o')+P("M20,108H236V196a24,24 0 0 1 -24,24H44a24,24 0 0 1 -24,-24Z",'f-y')
def wrench(s=1,dx=0,dy=0,cls='s-s'):
    g=lambda x,y:(dx+128+(x-128)*s, dy+128+(y-128)*s)
    cx,cy=g(176,80); hx,hy=g(64,192)
    return S(arc(cx,cy,40*s,15,255),cls,34*s)+S(f"M{f(cx-26*s)},{f(cy+26*s)}L{f(hx)},{f(hy)}",cls,40*s)
I['wrench']=wrench()
I['tools']=S("M52,52L150,150",'s-s',16)+S("M164,164L210,210",'s-o',46)+wrench(.86,6,6)
I['terminal']=P(rr(16,32,224,192,26),'f-t')+P(rr(16,32,224,40,0)[0:0]+"M16,72V58a26,26 0 0 1 26,-26H214a26,26 0 0 1 26,26V72Z",'f-d',opacity='.25')+S("M60,112L100,144L60,176",'s-w',22)+S("M124,180H188",'s-w',22)
I['services']=P(gear_poly(100,148,8,82,62,11,17),'f-s')+C(100,148,24,'f-w')+P(gear_poly(184,72,8,52,38,11,17,-70),'f-t')+C(184,72,14,'f-w')
I['disk']=P(rr(16,72,224,112,28),'f-s')+P(rr(48,120,96,16,8),'f-d')+C(196,128,16,'f-g')
I['cpu']=''.join(S(d,'s-p',16) for d in ("M96,20V52M128,20V52M160,20V52","M96,204V236M128,204V236M160,204V236","M20,96H52M20,128H52M20,160H52","M204,96H236M204,128H236M204,160H236"))+P(rr(48,48,160,160,30),'f-p')+P(rr(88,88,80,80,16),'f-pl')
keys=''.join(P(rr(x,y,26,22,6),'f-w') for y in (84,118) for x in (40,76,112,148,184))
I['keyboard']=P(rr(16,56,224,148,26),'f-s')+keys+P(rr(76,154,104,22,8),'f-w')+P(rr(40,154,26,22,6),'f-bl')+P(rr(190,154,26,22,6),'f-bl')
json.dump(I,sys.stdout,ensure_ascii=False,separators=(',',':'))
