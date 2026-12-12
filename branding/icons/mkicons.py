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
# ---- 1.0: help-desk tools
heart="M128,226C62,182 22,146 22,94a54,54 0 0 1 106,-22a54,54 0 0 1 106,22C234,146 194,182 128,226Z"
I['pulse']=P(heart,'f-r')+S("M40,128H90L108,96L134,164L152,124H216",'s-w',16)
I['bolt']=P("M150,18L54,144H122L104,238L204,104H136Z",'fs-y',stroke_width=14,stroke_linejoin='round')+P("M140,40L82,128",'s-yl',fill='none',stroke_width=10,stroke_linecap='round')
mic=P(rr(86,14,84,144,42),'f-bl')+P(rr(104,34,16,60,8),'f-sky',opacity='.6')
stand=S("M52,118a76,76 0 0 0 152,0",'s-s',18)+S("M128,196V232",'s-s',18)+S("M88,236H168",'s-s',18)
I['mic']=mic+stand
I['micOff']=P(rr(86,14,84,144,42),'f-s')+stand+S("M40,40L216,216",'s-r',24)
handset="M44,150c42,-44 126,-44 168,0l-6,36a10,10 0 0 1 -12,8l-38,-10a10,10 0 0 1 -7,-10v-24c-20,-8 -42,-8 -62,0v24a10,10 0 0 1 -7,10l-38,10a10,10 0 0 1 -12,-8Z"
I['phone']='<g transform="translate(128 132) rotate(-32) scale(1.42) translate(-128 -147)">'+P(handset,'f-g')+'</g>'
I['phoneDown']='<g transform="translate(128 140) scale(1.38) translate(-128 -147)">'+P(handset,'f-r')+'</g>'
I['pen']=('<g transform="rotate(45 128 128)">'+P(rr(100,40,56,128,12),'f-r')+P(rr(100,40,56,34,12),'f-pk')+P(rr(100,150,56,22,4),'f-w')
          +P("M106,172H150L136,214H120Z",'f-s')+P("M120,214H136L128,236Z",'f-r')+'</g>')
I['more']=''.join(C(x,128,24,'f-s') for x in (52,128,204))
I['broom']=(S("M206,26L138,118",'s-o',22)+P("M112,104L170,144L140,236L24,166Z",'f-y')+P("M112,104L170,144L158,162L98,122Z",'f-o')
            +''.join(S(d,'s-o',8) for d in ("M84,150L60,196","M110,166L94,214","M136,180L128,226")))
I['globe']=C(128,128,104,'f-bl')+P("M128,24C84,60 84,196 128,232C172,196 172,60 128,24Z",'s-sky',fill='none',stroke_width=12)+S("M30,96H226M30,160H226",'s-sky',12)+S("M128,24V232",'s-sky',12)
I['printer']=(P(rr(70,20,116,70,10),'f-w')+P(rr(20,78,216,104,26),'f-s')+P(rr(70,148,116,88,10),'f-w')
              +''.join(P(rr(90,y,76,12,6),'f-s') for y in (172,198))+C(198,112,11,'f-g'))
I['restore']=('<g transform="translate(256,0) scale(-1,1)">'+S(arc(128,128,88,-40,260),'s-t',24)+P(head(*pt(128,128,88,262),352,58),'f-t')+'</g>'
              +S("M128,86V130L156,148",'s-s',18))
I['package']=(P("M128,22L230,72V186L128,236L26,186V72Z",'f-o')+P("M128,22L230,72L128,122L26,72Z",'f-y')+P("M128,122V236L26,186V72Z",'f-o',opacity='.0')
              +S("M76,46L178,96V134",'s-yl',16)+S("M128,122V236",'s-d',6,'butt'))
I['network']=''.join(S(arc(128,206,r,-135,-45),'s-bl',24) for r in (156,104,54))+C(128,206,20,'f-bl')
I['battery']=P(rr(16,70,200,116,26),'f-s')+P(rr(214,104,26,48,10),'f-s')+P(rr(36,90,110,76,14),'f-g')
I['memory']=(P(rr(14,64,228,104,14),'f-g')+''.join(P(rr(x,84,34,48,6),'f-d') for x in (34,82,130,178))
             +P(rr(14,168,228,26,6),'f-y')+''.join(P(rr(x,176,8,18,2),'f-o') for x in range(34,230,18)))
I['gauge']=S(arc(128,150,92,180,360),'s-s',24)+S(arc(128,150,92,300,360),'s-g',24)+S("M128,150L178,96",'s-r',18)+C(128,150,20,'f-s')
doc="M64,18H154L210,74V218a20,20 0 0 1 -20,20H64a20,20 0 0 1 -20,-20V38a20,20 0 0 1 20,-20Z"
fold="M154,18V54a20,20 0 0 0 20,20H210Z"
I['file']=P(doc,'f-s')+P(fold,'f-w',opacity='.6')
I['doc']=P(doc,'f-w')+P(fold,'f-s')+''.join(P(rr(74,y,w,14,7),'f-bl') for y,w in ((112,108),(140,108),(168,72)))
I['image']=P(rr(18,38,220,180,26),'f-sky')+P("M18,180L88,112L148,172L182,140L238,190V192a26,26 0 0 1 -26,26H44a26,26 0 0 1 -26,-26Z",'f-g')+C(176,88,22,'f-y')
I['app']=P(rr(24,24,208,208,44),'f-p')+P(rr(24,24,208,52,0)[0:0]+"M24,84V68a44,44 0 0 1 44,-44H188a44,44 0 0 1 44,44V84Z",'f-pl')+''.join(C(x,54,9,'f-p') for x in (60,88))+S("M100,124L136,154L100,184",'s-w',18)+S("M146,188H178",'s-w',18)
I['archive']=P(doc,'f-y')+P(fold,'f-o')+''.join(P(rr(108,y,22,14,4),'f-o') for y in (40,70,100,130))+P(rr(102,152,34,46,10),'f-d')
I['video']=P(rr(18,46,220,164,30),'f-pk')+P("M108,94L170,128L108,162Z",'fs-w',stroke_width=12,stroke_linejoin='round')
I['music']=S("M92,186V58L208,34V160",'s-p',20)+C(70,190,34,'f-p')+C(186,164,34,'f-p')
I['note']=P("M36,28H220V172L164,228H36Z",'f-y')+P("M164,228V172H220Z",'f-o')+''.join(P(rr(64,y,w,14,7),'f-o') for y,w in ((70,128),(102,128),(134,84)))
I['sun']=C(128,128,52,'f-y')+''.join(S(f"M{f(pt(128,128,80,a)[0])},{f(pt(128,128,80,a)[1])}L{f(pt(128,128,110,a)[0])},{f(pt(128,128,110,a)[1])}",'s-y',20) for a in range(0,360,45))
I['moon']=P("M178,190A92,92 0 0 1 104,32A96,96 0 1 0 224,152A92,92 0 0 1 178,190Z",'f-p')+C(184,62,10,'f-yl')+C(214,98,7,'f-yl')
I['rocket']=('<g transform="rotate(45 128 128)">'+P("M128,12C164,44 176,96 170,164H86C80,96 92,44 128,12Z",'f-w')+C(128,92,22,'f-bl')
             +P("M86,128L52,176L88,170Z",'f-r')+P("M170,128L204,176L168,170Z",'f-r')+P("M98,164H158L146,190H110Z",'f-s')
             +P("M112,190H144L128,240Z",'f-o')+P("M120,190H136L128,218Z",'f-y')+'</g>')
I['report']=(P(rr(36,18,184,222,24),'f-bl')+P(rr(56,44,144,174,10),'f-w')
             +P(rr(76,150,24,44,4),'f-g')+P(rr(116,118,24,76,4),'f-y')+P(rr(156,92,24,102,4),'f-o')+P(rr(76,64,72,14,7),'f-s'))
I['ping']=C(128,128,108,'s-r',stroke_width=14,fill='none')+C(128,128,66,'s-r',stroke_width=14,fill='none')+C(128,128,26,'f-r')
I['up']=S("M128,220V56",'s-bl',28)+S("M62,118L128,52L194,118",'s-bl',28)
I['newFolder']=I['folder']+C(190,184,52,'f-g')+S("M190,160V208M166,184H214",'s-w',16)
I['user']=C(128,82,52,'f-bl')+P("M28,236a100,96 0 0 1 200,0Z",'f-sky')
I['stop']=P(rr(44,44,168,168,30),'f-r')
I['play']=P("M76,40L212,128L76,216Z",'fs-g',stroke_width=26,stroke_linejoin='round')
I['sparkle']=P("M128,16C138,90 166,118 240,128C166,138 138,166 128,240C118,166 90,138 16,128C90,118 118,90 128,16Z",'f-y')+P("M204,24C207,44 212,49 232,52C212,55 207,60 204,80C201,60 196,55 176,52C196,49 201,44 204,24Z",'f-yl')
I['grid']=''.join(P(rr(x,y,92,92,22),c) for (x,y),c in zip(((28,28),(136,28),(28,136),(136,136)),('f-bl','f-p','f-t','f-o')))
I['undo']=S("M72,96H164a52,52 0 0 1 0,104H96",'s-bl',26)+P(head(64,96,180,70),'f-bl')
json.dump(I,sys.stdout,ensure_ascii=False,separators=(',',':'))
