/**
 * 一键导出离线单文件 HTML 引擎（APP_SPEC §10.3）
 * 将当前题目 JSON、Base64 原图、暖纸质样式、KaTeX 核心脚本与纯净离线交互引擎
 * 打包为单个完全自包含 .html 文件：无需 API Key、无需联网、双击 file:// 或部署 GitHub Pages 即可永久交互复习。
 */
import { db } from './db.js';
import { blobToDataURL } from './image-utils.js';
import { downloadBlob } from './download.js';

const CSS_FILES = [
  'src/styles/tokens.css',
  'assets/css/base.css',
  'assets/css/layout.css',
  'assets/css/engine-calc.css',
  'assets/css/engine-choice.css',
  'assets/css/visual.css',
  'assets/css/print.css',
];

async function fetchTextSafe(url) {
  try {
    const res = await fetch(url);
    return res.ok ? await res.text() : '';
  } catch {
    return '';
  }
}

function safeJsonEmbed(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

function sanitizeFileName(name) {
  return String(name || '物理讲义').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
}

/**
 * 去除 katex.min.css 中的 @font-face 相对路径引用，避免离线 file:// 打开时浏览器报字体 404 错误；
 * 保留全部布局与分数/根号/上下标排版规则。
 */
function stripRelativeFontFaces(css) {
  return css.replace(/@font-face\s*\{[^}]*\}/g, '');
}

function buildOfflineRuntimeScript() {
  return `
(function(){
  var payload = JSON.parse(document.getElementById('bojian-payload').textContent);
  var D = payload.data;
  var IMG = payload.imageDataUrl || null;
  var DOMAIN_CFG = {
    mechanics: { label:'力学综合', tabs:[['locate','原文定位'],['object','查物体与状态'],['geometry','标几何'],['contact','看接触']], wb:[['object','对象与状态'],['geometry','几何关系'],['contact','接触与受力']] },
    em_field: { label:'带电粒子电磁场', tabs:[['locate','原文定位'],['object','查粒子与状态'],['geometry','标场区'],['contact','看边界']], wb:[['object','粒子与状态'],['geometry','场区分布'],['contact','边界与约束']] },
    em_induction: { label:'电磁感应', tabs:[['locate','原文定位'],['object','查杆框与状态'],['geometry','标场区'],['contact','看回路']], wb:[['object','杆框与状态'],['geometry','场区与导轨'],['contact','回路与安培力']] },
    math_conic: { label:'解析几何', tabs:[['sketch','画草图'],['object','找变量'],['geometry','标条件'],['contact','看边界']], wb:[['object','曲线与变量'],['geometry','几何关系'],['contact','定义域与临界']] },
    math_func: { label:'函数与导数', tabs:[['sketch','画草图'],['object','找变量'],['geometry','标性质'],['contact','看边界']], wb:[['object','函数与参数'],['geometry','单调与极值'],['contact','定义域与临界']] },
    math_solid: { label:'立体几何', tabs:[['sketch','画草图'],['object','找点面'],['geometry','标位置'],['contact','看截面']], wb:[['object','几何体与动点'],['geometry','线面关系'],['contact','截面与范围']] },
    math_trig_vec: { label:'三角与向量', tabs:[['sketch','画草图'],['object','找变量'],['geometry','标角边'],['contact','看范围']], wb:[['object','角与向量'],['geometry','几何图形'],['contact','取值边界']] },
    math_visual: { label:'数形结合', tabs:[['locate','原文定位'],['object','查对象与参数'],['geometry','标几何'],['contact','看约束']], wb:[['object','对象与参数'],['geometry','几何位置'],['contact','边界与范围']] }
  };
  var dcfg = DOMAIN_CFG[D.meta.domain] || DOMAIN_CFG.mechanics;
  function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function stripIdx(t){ if(!t) return ''; return String(t).replace(/^\s*([(\uff08\s*\d+\s*[)\uff09])\s*/,'').replace(/^\s*(\d+)\s*([.\u3001)\uff09])(?!\d)\s*/,'').trim(); }
  function tex(s, disp){
    var c = String(s||'').trim(); if(!c) return '';
    if(window.katex){ try{ return window.katex.renderToString(c,{displayMode:!!disp,throwOnError:false,strict:'ignore'}); }catch(e){} }
    return '<code class="tex-fallback">'+esc(c)+'</code>';
  }
  function rich(str){
    var src = String(str||''), slots=[], masked='', i=0, n=src.length;
    while(i<n){
      if(src[i]==='\\\\' && src[i+1]==='$'){ masked+='$'; i+=2; continue; }
      if(src[i]==='$'){
        var disp = src[i+1]==='$', dl = disp?2:1, st = i+dl, end=-1, j=st;
        while(j<n){ if(src[j]==='\\\\'){j+=2;continue;} if(disp?(src[j]==='$'&&src[j+1]==='$'):src[j]==='$'){end=j;break;} j++; }
        if(end>st){ slots.push(tex(src.slice(st,end),disp)); masked+='\\uE000'+(slots.length-1)+'\\uE001'; i=end+dl; continue; }
      }
      masked+=src[i++];
    }
    var h = esc(masked).replace(/\\*\\*([\\s\\S]+?)\\*\\*/g,'<strong>$1</strong>').replace(/\\n/g,'<br>');
    return h.replace(/\\uE000(\\d+)\\uE001/g,function(_,k){return slots[+k]||'';});
  }
  function el(tag, cls, html){ var e=document.createElement(tag); if(cls) e.className=cls; if(html!=null) e.innerHTML=html; return e; }

  // ---------- 离线 Canvas 动图引擎（覆盖示范与核心物理模板） ----------
  function getPal(dom){
    if(dom==='em_field'||dom==='em_induction') return {axis:'#9A978C',ink:'#1E2E26',ink2:'#5E6862',pine:'#2B6E5B',crit:'#C88A2B',c1:'#B87A28',c2:'#3F6A8A',c3:'#B5493A',aux:'#3B424A',tint:'rgba(63,106,138,0.07)'};
    return {axis:'#9A978C',ink:'#1E2E26',ink2:'#5E6862',pine:'#2B6E5B',crit:'#C88A2B',c1:'#A65233',c2:'#386B8C',c3:'#4A7D58',aux:'#7A828A',tint:'rgba(56,107,140,0.06)'};
  }
  function arrow(ctx,x1,y1,x2,y2,col,lw,hd){
    var dx=x2-x1,dy=y2-y1; if(Math.hypot(dx,dy)<1) return; var a=Math.atan2(dy,dx);
    ctx.save(); ctx.strokeStyle=col; ctx.fillStyle=col; ctx.lineWidth=lw||2;
    ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x2,y2); ctx.lineTo(x2-(hd||8)*Math.cos(a-0.42),y2-(hd||8)*Math.sin(a-0.42)); ctx.lineTo(x2-(hd||8)*Math.cos(a+0.42),y2-(hd||8)*Math.sin(a+0.42)); ctx.closePath(); ctx.fill(); ctx.restore();
  }
  function dot(ctx,x,y,r,f,s){ ctx.save(); ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fillStyle=f; ctx.fill(); if(s){ctx.strokeStyle=s;ctx.lineWidth=1.5;ctx.stroke();} ctx.restore(); }
  function renderParametric(vis, domain){
    var wrap = el('div','vis');
    wrap.appendChild(el('div','vis-head','<span class="vis-type is-dyn"><i></i>交互动图（离线自包含）</span>'));
    var stage = el('div','vis-stage'); var canvas = document.createElement('canvas'); stage.appendChild(canvas); wrap.appendChild(stage);
    var sl = vis.slider || {label:'参数',min:0,max:100,step:1,initial:0,unit:'',keyframes:[]};
    var val = Number(sl.initial ?? sl.min), playing = false, raf = null, lastTs = 0;
    var pal = getPal(domain);

    function drawFrame(v){
      var dpr = Math.min(window.devicePixelRatio||1,2), w = Math.max(280, Math.round((stage.getBoundingClientRect().width)||520)), h = 280;
      canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr); canvas.style.height = h+'px';
      var ctx = canvas.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0); ctx.fillStyle='#FCFBF8'; ctx.fillRect(0,0,w,h);
      var tpl = vis.template, p = vis.params||{};
      if(tpl === 'magnetic_dynamic_circle'){
        var rB = p.r||1, th = Math.max(1,Math.min(179,Number(v)||30)), rad = th*Math.PI/180;
        var sx = Math.min((w-44)/(4*rB), (h-44)/(3.2*rB)), ox = w*0.36, oy = h*0.72;
        var toX=function(x){return ox+x*sx;}, toY=function(y){return oy-y*sx;};
        ctx.fillStyle=pal.tint; ctx.fillRect(0,0,w,oy);
        arrow(ctx,14,oy,w-14,oy,pal.axis,1.3,7); arrow(ctx,ox,h-12,ox,14,pal.axis,1.3,7);
        ctx.strokeStyle='rgba(43,110,91,0.35)'; ctx.lineWidth=5; ctx.beginPath(); ctx.moveTo(toX(0),oy); ctx.lineTo(toX(2*rB),oy); ctx.stroke();
        function drawArc(deg, col, lw, dash){
          var tr=deg*Math.PI/180, cx=rB*Math.sin(tr), cy=-rB*Math.cos(tr), sa=Math.atan2(-cy,-cx);
          ctx.save(); ctx.strokeStyle=col; ctx.lineWidth=lw; if(dash) ctx.setLineDash([5,4]);
          ctx.beginPath(); for(var k=0;k<=80;k++){ var phi=sa-(2*tr)*(k/80); var px=toX(cx+rB*Math.cos(phi)), py=toY(cy+rB*Math.sin(phi)); if(k===0) ctx.moveTo(px,py); else ctx.lineTo(px,py); } ctx.stroke(); ctx.restore();
          return {cx:cx,cy:cy,landX:2*cx};
        }
        if(p.showDualAt!=null && Math.abs(180-th-th)>3) drawArc(180-th,'rgba(63,106,138,0.5)',1.8,true);
        var info = drawArc(th, pal.c3, 2.5, false);
        arrow(ctx,ox,oy,ox+42*Math.cos(rad),oy-42*Math.sin(rad),pal.pine,2.2,8);
        dot(ctx,ox,oy,4.5,pal.ink,'#fff'); dot(ctx,toX(info.landX),oy,5.5,pal.c3,'#fff'); dot(ctx,toX(info.cx),toY(info.cy),3.8,pal.c2,'#fff');
        ctx.fillStyle=pal.c3; ctx.font='700 12px system-ui,sans-serif'; ctx.fillText('θ='+th.toFixed(0)+'°  x='+(info.landX/rB).toFixed(2)+'r', w-140, 24);
      } else if(tpl === 'block_board_slide'){
        var m=p.m||1, M=p.M||3, mu1=p.mu1||0.3, v0=p.v0||4, L=p.L||2, g=p.g||10;
        var am=-mu1*g, aM=mu1*m*g/M, tc=v0/(aM-am), vc=aM*tc, t=Math.max(0,Number(v)||0);
        var vm=t<=tc?v0+am*t:vc, vM=t<=tc?aM*t:vc;
        var xm=t<=tc?v0*t+0.5*am*t*t:(v0*tc+0.5*am*tc*tc+vc*(t-tc));
        var xM=t<=tc?0.5*aM*t*t:(0.5*aM*tc*tc+vc*(t-tc)), rel=Math.min(xm-xM,L);
        var gy=h-52, sc=(w-64)/Math.max(4.4,L+2.4), px=function(x){return 34+x*sc;};
        ctx.strokeStyle=pal.aux; ctx.lineWidth=1.8; ctx.beginPath(); ctx.moveTo(16,gy); ctx.lineTo(w-16,gy); ctx.stroke();
        var bx=px(xM), bw=Math.max(70,L*sc), by=gy-22;
        ctx.fillStyle='#E6EEF2'; ctx.strokeStyle=pal.c2; ctx.lineWidth=2; ctx.fillRect(bx,by,bw,22); ctx.strokeRect(bx,by,bw,22);
        var mx=bx+rel*sc-(rel>=L?28:0), my=by-26;
        ctx.fillStyle='#F6E5DE'; ctx.strokeStyle=pal.c1; ctx.fillRect(mx,my,28,26); ctx.strokeRect(mx,my,28,26);
        if(vm>0.05) arrow(ctx,mx+14,my-10,mx+14+vm*14,my-10,pal.c1,2,7);
        if(vM>0.05) arrow(ctx,bx+bw-10,gy+14,bx+bw-10+vM*14,gy+14,pal.c2,2,7);
        ctx.fillStyle=pal.ink; ctx.font='700 12px system-ui,sans-serif'; ctx.fillText('t='+t.toFixed(2)+'s  vm='+vm.toFixed(2)+'  vM='+vM.toFixed(2)+'  Δx='+rel.toFixed(2)+'m', 18, 24);
      } else {
        ctx.fillStyle=pal.ink2; ctx.font='600 13px system-ui,sans-serif';
        ctx.fillText('参数 '+sl.label+' = '+Number(v).toFixed(2)+(sl.unit||''), 24, h/2);
      }
    }

    var ctl = el('div','vctl');
    var playBtn = el('button','vctl-play','▶'); playBtn.type='button';
    var out = el('output','',val+(sl.unit||''));
    var range = document.createElement('input'); range.type='range'; range.min=sl.min; range.max=sl.max; range.step=sl.step||1; range.value=val;
    var sub = el('div','vsub'); var subMain = el('div','vsub-main'); sub.appendChild(subMain);

    function sync(nv){
      val = Math.max(sl.min, Math.min(sl.max, Number(nv)));
      range.value = val;
      var pct = sl.max>sl.min ? ((val-sl.min)/(sl.max-sl.min))*100 : 0;
      range.style.setProperty('--p', pct+'%');
      out.textContent = (sl.step<1?val.toFixed(2):Math.round(val)) + (sl.unit||'');
      drawFrame(val);
      var cap = '';
      (vis.captions||[]).forEach(function(c){ if(c.range && val>=c.range[0]-1e-6 && val<=c.range[1]+1e-6 && !cap) cap=c.text; });
      subMain.innerHTML = rich(cap || (sl.label+' = '+out.textContent));
    }
    function stop(){ playing=false; playBtn.textContent='▶'; if(raf){cancelAnimationFrame(raf);raf=null;} }
    function tick(ts){
      if(!playing) return; if(!lastTs) lastTs=ts; var dt=Math.min(0.1,(ts-lastTs)/1000); lastTs=ts;
      var next = val + ((sl.max-sl.min)/5.5)*dt; if(next>=sl.max) next=sl.min; sync(next);
      if(playing) raf=requestAnimationFrame(tick);
    }
    playBtn.onclick = function(){ if(playing) stop(); else { playing=true; lastTs=0; playBtn.textContent='❚❚'; raf=requestAnimationFrame(tick); } };
    range.oninput = function(){ stop(); sync(parseFloat(range.value)); };

    var slWrap = el('div','vctl-slider');
    var lbl = el('div','vctl-label'); lbl.appendChild(el('span','',esc(sl.label||'参数'))); lbl.appendChild(out);
    slWrap.appendChild(lbl); slWrap.appendChild(range);
    ctl.appendChild(playBtn); ctl.appendChild(slWrap);
    if((sl.keyframes||[]).length){
      var kw = el('div','vctl-keys','<span class="vctl-keys-label">定格：</span>');
      sl.keyframes.forEach(function(kf){
        var kb = el('button','vctl-key',kf+(sl.unit||'')); kb.type='button';
        kb.onclick = function(){ stop(); sync(kf); }; kw.appendChild(kb);
      });
      ctl.appendChild(kw);
    }
    wrap.appendChild(ctl); wrap.appendChild(sub);
    if(vis.caption) wrap.appendChild(el('div','vis-caption','<b>读图要点</b><span>'+rich(vis.caption)+'</span>'));
    requestAnimationFrame(function(){ sync(val); });
    window.addEventListener('resize', function(){ drawFrame(val); });
    return wrap;
  }

  function renderVis(v, dom){
    if(!v) return null;
    if(v.type==='svg' && v.svg){
      var w=el('div','vis');
      w.appendChild(el('div','vis-head','<span class="vis-type"><i></i>静态矢量图</span>'));
      w.appendChild(el('div','vis-svg',v.svg));
      if(v.caption) w.appendChild(el('div','vis-caption','<b>读图要点</b><span>'+rich(v.caption)+'</span>'));
      return w;
    }
    if(v.type==='parametric') return renderParametric(v, dom);
    return null;
  }

  // ---------- 渲染原题卡 ----------
  var pCard = el('details','card problem-card'); pCard.open = true;
  pCard.innerHTML = '<summary class="pc-head"><span class="pc-head-title">原题与语义切句</span></summary>';
  var pBody = el('div','pc-body');
  if(IMG){ pBody.appendChild(el('div','pc-figure','<img src="'+IMG+'" alt="原题图"/>')); }
  else if(D.problem.figure && D.problem.figure.svg){ pBody.appendChild(el('div','pc-figure',D.problem.figure.svg)); }
  var sentHtml = (D.problem.sentences||[]).map(function(s){ return '<span class="sent" data-sid="'+esc(s.id)+'"><sup class="sent-id">'+esc(s.id)+'</sup>'+rich(stripIdx(s.text))+'</span>'; }).join('');
  pBody.appendChild(el('div','pc-text',sentHtml));
  if((D.problem.subQuestions||[]).length){
    pBody.appendChild(el('div','pc-subq',D.problem.subQuestions.map(function(q,i){return '<div><b>('+(i+1)+')</b><span>'+rich(stripIdx(q.text))+'</span></div>';}).join('')));
  }
  if((D.problem.options||[]).length){
    pBody.appendChild(el('div','pc-opts',D.problem.options.map(function(o){return '<div><b>'+esc(o.key)+'.</b><span>'+rich(o.text)+'</span></div>';}).join('')));
  }
  pCard.appendChild(pBody);

  var leftBlocks = [pCard], rightBlocks = [];

  if(D.meta.type === 'calculation' && D.calculation){
    var C = D.calculation;
    // 白板
    var wb = el('section','card whiteboard');
    var wbSlots = {};
    var wbColsHtml = dcfg.wb.map(function(col){
      var tags=[]; (C.audit||[]).forEach(function(st){(st.questions||[]).forEach(function(q){ if(q.whiteboardTag && q.whiteboardTag.column===col[0]) tags.push({id:q.id,label:q.whiteboardTag.label}); });});
      return '<div class="wb-col"><div class="wb-col-title"><i></i>'+esc(col[1])+'</div><div class="wb-slots">'+(tags.map(function(t){return '<div class="wb-slot" data-wbid="'+esc(t.id)+'">&nbsp;</div>';}).join('')||'<div class="wb-slot"></div>')+'</div></div>';
    }).join('');
    wb.innerHTML = '<div class="wb-head"><h3 class="wb-title">我的审题白板</h3><button type="button" class="link-btn" id="wb-toggle">隐藏已标</button></div><div class="wb-cols">'+wbColsHtml+'</div>';
    wb.querySelector('#wb-toggle').onclick = function(){ wb.classList.toggle('hide-lit'); this.textContent = wb.classList.contains('hide-lit')?'显示已标':'隐藏已标'; };
    leftBlocks.push(wb);

    // 审题训练
    var auditSec = el('section','card block-card');
    auditSec.innerHTML = '<div class="block-head"><h2 class="block-title"><span class="block-no">一</span>审题训练</h2></div>';
    var aBody = el('div','block-body');
    (C.audit||[]).forEach(function(st, si){
      (st.questions||[]).forEach(function(q){
        var qc = el('div','q-card');
        qc.innerHTML = '<div class="q-stem"><span class="q-no">'+(si+1)+'.</span><span>'+rich(q.stem)+'</span></div><div style="height:8px"></div>';
        var ow = el('div','q-opts'), fb = el('div');
        var list = q.kind==='sentence_pick'
          ? (D.problem.sentences||[]).map(function(s){ var o=(q.options||[]).find(function(x){return x.key===s.id;})||{}; return {key:s.id,text:s.text,correct:(q.answerSentenceIds||[]).indexOf(s.id)>=0,errorType:o.errorType,correction:o.correction}; })
          : (q.options||[]);
        list.forEach(function(opt){
          var b = el('button','q-opt','<span class="k">'+esc(opt.key)+'</span><span class="t">'+rich(opt.text)+'</span>'); b.type='button';
          b.onclick = function(){
            if(opt.correct){
              b.classList.add('is-right');
              ow.querySelectorAll('button').forEach(function(x){x.disabled=true;});
              fb.innerHTML = '<div class="solved-note"><span class="tag-word">✓ 已攻克</span><span>'+(q.implicit?rich('「'+q.implicit.word+'」→ '+q.implicit.physics):'判断正确')+'</span></div>';
              var slot = wb.querySelector('[data-wbid="'+q.id+'"]');
              if(slot && q.whiteboardTag){ slot.innerHTML = rich(q.whiteboardTag.label); slot.classList.add('is-lit'); }
            } else {
              b.classList.add('is-wrong');
              var cor = opt.correction||{};
              fb.innerHTML = '<div class="correction"><div class="correction-head"><span class="err-type">'+esc(opt.errorType||'审题失误')+'</span></div><ol>'+(cor.diagnosis?'<li><b>错因</b><span>'+rich(cor.diagnosis)+'</span></li>':'')+(cor.principle?'<li><b>依据</b><span>'+rich(cor.principle)+'</span></li>':'')+(cor.action?'<li><b>切入</b><span>'+rich(cor.action)+'</span></li>':'')+'</ol></div>';
            }
          };
          ow.appendChild(b);
        });
        qc.appendChild(ow); qc.appendChild(fb); aBody.appendChild(qc);
      });
    });
    auditSec.appendChild(aBody); rightBlocks.push(auditSec);

    // 分模块建模
    var modSec = el('section','card block-card');
    modSec.innerHTML = '<div class="block-head"><h2 class="block-title"><span class="block-no">二</span>分模块建模</h2></div>';
    var mBody = el('div','block-body');
    (C.modules||[]).forEach(function(m, i){
      var mc = el('div','q-card'); mc.style.marginBottom='12px';
      mc.appendChild(el('h3','d-step-title','<span class="no">'+(i+1)+'</span><span>'+esc(m.title)+'</span>'));
      var mv = renderVis(m.visual, D.meta.domain); if(mv) mc.appendChild(mv);
      if(m.conclusion) mc.appendChild(el('div','mod-conclusion','<b>过程结论</b><span>'+rich(m.conclusion)+'</span>'));
      mBody.appendChild(mc);
    });
    modSec.appendChild(mBody); rightBlocks.push(modSec);

    // 解题推演
    var dSec = el('section','card block-card');
    dSec.innerHTML = '<div class="block-head"><h2 class="block-title"><span class="block-no">三</span>解题推演</h2></div>';
    var dBody = el('div','block-body');
    var deriv = el('div','deriv');
    var bar = el('div','deriv-bar');
    var seg = el('div','seg');
    var stepCards = [];
    [['1','骨架'],['2','关键转化'],['3','全部推演']].forEach(function(lv){
      var b = el('button','',lv[1]); b.type='button'; b.setAttribute('aria-pressed', lv[0]==='3'?'true':'false');
      b.onclick = function(){
        seg.querySelectorAll('button').forEach(function(x){x.setAttribute('aria-pressed','false');});
        b.setAttribute('aria-pressed','true');
        stepCards.forEach(function(sc){sc.dataset.level=lv[0];});
      };
      seg.appendChild(b);
    });
    var sw = el('label','switch','<input type="checkbox" checked/><span class="switch-track"></span><span>公式批注</span>');
    sw.querySelector('input').onchange = function(){ deriv.classList.toggle('annot-off', !this.checked); };
    bar.appendChild(seg); bar.appendChild(sw); deriv.appendChild(bar);

    (C.derivation.steps||[]).forEach(function(st, idx){
      var sc = el('article','d-step'); sc.dataset.level='3';
      sc.innerHTML = '<div class="d-step-head"><h3 class="d-step-title"><span class="no">'+(idx+1)+'</span><span>'+esc(st.title)+'</span></h3></div><div class="d-skeleton">'+rich(st.skeleton)+'</div>';
      var det = el('div','d-detail'); det.dataset.min='2';
      (st.equations||[]).forEach(function(eq){
        var eqBox = el('div','eq'); eqBox.dataset.min = eq.level==='full'?'3':'2';
        if(eq.header){
          var hp=[eq.header.object,eq.header.process,eq.header.reference].filter(Boolean).join(' · ');
          if(hp) eqBox.appendChild(el('div','eq-head',esc(hp)));
        }
        if(eq.kind==='law' && (eq.terms||[]).length){
          var tHtml = eq.terms.map(function(t){ var isOp=t.op||!t.note; return '<div class="eq-tex">'+tex(t.tex,false)+'</div><div class="eq-note'+(isOp?' is-op':'')+'">'+esc(isOp?'\\u00A0':t.note)+'</div>'; }).join('');
          eqBox.appendChild(el('div','eq-scroll','<div class="eq-terms">'+tHtml+'</div>'));
        } else {
          eqBox.appendChild(el('div','eq-plain',tex(eq.tex||'',true)));
        }
        det.appendChild(eqBox);
      });
      (st.criticalChecks||[]).forEach(function(cc){
        var cb = el('div','crit','<div class="crit-title">临界检验卡</div><dl class="crit-flow"><dt>检验项</dt><dd>'+rich(cc.item)+'</dd><dt>判据推导</dt><dd>'+rich(cc.derivation)+'</dd><dt>结论</dt><dd class="concl">'+rich(cc.conclusion)+'</dd></dl>');
        cb.dataset.min='2'; det.appendChild(cb);
      });
      sc.appendChild(det);
      if(st.result){ var r=el('div','d-result','<b>本问结论</b><span>'+rich(st.result)+'</span>'); r.dataset.min='3'; sc.appendChild(r); }
      stepCards.push(sc); deriv.appendChild(sc);
    });
    if(C.derivation.aiPerspective && (C.derivation.aiPerspective.points||[]).length){
      deriv.appendChild(el('div','ai-card','<div class="ai-title">✦ '+esc(C.derivation.aiPerspective.title||'AI 巧妙视角')+'</div><ol class="ai-points">'+C.derivation.aiPerspective.points.map(function(p){return '<li>'+rich(p)+'</li>';}).join('')+'</ol>'));
    }
    dBody.appendChild(deriv); dSec.appendChild(dBody); rightBlocks.push(dSec);
  } else if(D.choice){
    var CH = D.choice;
    var s1 = el('section','card card-pad','<h2 class="sec-title"><span class="zh">一</span>情境解读</h2><div class="sec-body scene-text">'+rich(CH.scene||'')+'</div>');
    var s2 = el('section','card card-pad','<h2 class="sec-title"><span class="zh">二</span>审题指导</h2><div class="sec-body guide-list">'+(CH.auditGuide||[]).map(function(g){return '<div class="guide-item"><div class="guide-quote"><mark>'+rich(g.quote)+'</mark><span class="guide-arrow">→</span></div><div class="guide-meaning">'+rich(g.meaning)+'</div></div>';}).join('')+'</div>');
    var md = CH.modeling||{};
    var s3 = el('section','card card-pad','<h2 class="sec-title"><span class="zh">三</span>物理建模</h2><div class="sec-body model-box">'+(md.motherModel?'<div class="model-mother">母题模型 · '+esc(md.motherModel)+'</div>':'')+'<ul class="model-features">'+(md.features||[]).map(function(f){return '<li>'+rich(f)+'</li>';}).join('')+'</ul><div class="model-laws">'+(md.laws||[]).map(function(l){return '<div class="law">'+rich(l)+'</div>';}).join('')+'</div></div>');
    var s4 = el('section','card card-pad','<h2 class="sec-title"><span class="zh">四</span>逐选项求解（答案：'+esc((CH.answer||[]).join(''))+'）</h2>');
    var oWrap = el('div','sec-body opt-cards');
    (D.problem.options||[]).forEach(function(opt){
      var ana = (CH.optionAnalyses||[]).find(function(a){return a.key===opt.key;}) || {verdict:false,derivation:[]};
      var oc = el('article','opt-card '+(ana.verdict?'is-true':'is-false')+' is-open');
      oc.innerHTML = '<div class="opt-card-head"><span class="opt-key">'+esc(opt.key)+'</span><span class="opt-text">'+rich(opt.text)+'</span><span class="opt-verdict '+(ana.verdict?'v-true':'v-false')+'">'+(ana.verdict?'✓ 正确':'✕ 错误')+'</span></div>';
      var ob = el('div','opt-card-body','<ol class="opt-steps">'+(ana.derivation||[]).map(function(d){return '<li>'+rich(d)+'</li>';}).join('')+'</ol>');
      var ov = renderVis(ana.visual, D.meta.domain); if(ov) ob.appendChild(ov);
      oc.appendChild(ob); oWrap.appendChild(oc);
    });
    s4.appendChild(oWrap);
    var ms = CH.methodSummary||{};
    var s5 = el('section','card card-pad','<h2 class="sec-title"><span class="zh">五</span>方法提炼与 AI 视角</h2><div class="sec-body stack"><div class="summary-cols"><div class="summary-col"><h4>核心知识点</h4><ul>'+(ms.knowledge||[]).map(function(k){return '<li>'+rich(k)+'</li>';}).join('')+'</ul></div><div class="summary-col"><h4>通用方法策略</h4><ul>'+(ms.strategy||[]).map(function(s){return '<li>'+rich(s)+'</li>';}).join('')+'</ul></div></div>'+((ms.aiPerspective||[]).length?'<div class="ai-card"><div class="ai-title">✦ AI 巧妙视角</div><ol class="ai-points">'+ms.aiPerspective.map(function(p){return '<li>'+rich(p)+'</li>';}).join('')+'</ol></div>':'')+'</div>');
    rightBlocks.push(s1,s2,s3,s4,s5);
  }

  if((D.reviewCards||[]).length){
    var rcSec = el('section','card block-card','<div class="block-head"><h2 class="block-title"><span class="block-no">记</span>本题认知自测卡（点击卡片翻开答案）</h2></div>');
    var rcBody = el('div','block-body'); var grid = el('div','rc-grid');
    D.reviewCards.forEach(function(rc){
      var b = el('button','rc','<div class="rc-cat c-method">'+esc(rc.category||'方法类')+'</div><div class="rc-q">'+rich(rc.q)+'</div><div class="rc-a">'+rich(rc.a)+'</div>');
      b.type='button'; b.onclick=function(){ b.classList.toggle('is-open'); }; grid.appendChild(b);
    });
    rcBody.appendChild(grid); rcSec.appendChild(rcBody); rightBlocks.push(rcSec);
  }

  var app = document.getElementById('offline-app');
  app.dataset.domain = D.meta.domain || 'mechanics';
  var g = el('div','learn-grid');
  var l = el('aside','learn-left'); leftBlocks.forEach(function(x){l.appendChild(x);});
  var r = el('div','learn-right'); rightBlocks.forEach(function(x){r.appendChild(x);});
  g.appendChild(l); g.appendChild(r);
  app.appendChild(g);
})();
`;
}

/**
 * 构建自包含离线 HTML 字符串（可供下载或自动化验收）
 */
export async function buildOfflineHtmlString(problemData) {
  let imageDataUrl = null;
  if (problemData?.problem?.originalImage || problemData?.meta?.id) {
    const imgs = await db.getAll('images').catch(() => []);
    const hit = imgs.find((im) => im.id === problemData.problem?.originalImage || im.problemId === problemData.meta?.id);
    if (hit?.blob) {
      imageDataUrl = await blobToDataURL(hit.blob);
    }
  }

  const [katexCssRaw, katexJs, ...cssParts] = await Promise.all([
    fetchTextSafe('vendor/katex/katex.min.css'),
    fetchTextSafe('vendor/katex/katex.min.js'),
    ...CSS_FILES.map(fetchTextSafe),
  ]);

  const katexCss = stripRelativeFontFaces(katexCssRaw);
  const allCss = `${katexCss}\n${cssParts.join('\n')}\n@media print { #offline-app { display:block !important; } .offline-top { display:none !important; } .learn-grid { display:block !important; } .learn-left { position:static !important; max-height:none !important; overflow:visible !important; margin-bottom:14px; } }`;
  const title = problemData?.meta?.title || '思彦自学离线讲义';

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title.replace(/</g, '&lt;')} · 思彦自学离线讲义</title>
  <style>${allCss}</style>
</head>
<body>
  <header class="topbar offline-top no-print">
    <div class="container topbar-inner">
      <div class="topbar-left">
        <span class="brand"><span class="brand-mark" style="color:#F6F5F0">剥</span><span>剥茧离线讲义</span></span>
        <span class="pill pill-pine">零联网自包含版</span>
      </div>
      <div class="topbar-right">
        <button type="button" class="btn btn-outline btn-sm" onclick="window.print()">打印 / 存 PDF</button>
      </div>
    </div>
  </header>
  <main class="view">
    <div class="learn">
      <div class="container learn-container" style="padding-top:20px;">
        <h1 class="learn-title" style="margin-bottom:14px;">${title.replace(/</g, '&lt;')}</h1>
        <div id="offline-app"></div>
      </div>
    </div>
  </main>
  <script id="bojian-payload" type="application/json">${safeJsonEmbed({ data: problemData, imageDataUrl })}<\/script>
  <script>${katexJs}<\/script>
  <script>${buildOfflineRuntimeScript()}<\/script>
</body>
</html>`;
}

export async function exportOfflineHtml(problemData) {
  const html = await buildOfflineHtmlString(problemData);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const fname = `剥茧讲义-${sanitizeFileName(problemData?.meta?.title)}.html`;
  downloadBlob(blob, fname);
  return { filename: fname, size: blob.size, html };
}
