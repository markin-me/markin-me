(function (window) {
  'use strict';
  function formatCount(value) {
    const count=Math.max(0,Number(value) || 0);
    const units=[[1e9,'млрд'],[1e6,'млн'],[1e3,'к']];
    const unit=units.find(([size])=>count>=size);
    if(!unit)return String(Math.floor(count));
    const rounded=Math.round(count/unit[0]*10)/10;
    const promoted=units.find(([size])=>rounded*unit[0]>=size) || unit;
    return (Math.round(count/promoted[0]*10)/10).toLocaleString('ru-RU',{maximumFractionDigits:1,useGrouping:false})+promoted[1];
  }
  function syncEngagement(root,stats={}) {
    root.querySelectorAll('[data-banner-count]').forEach(node=>{
      const count=Math.max(0,Number(stats[node.dataset.bannerCount]) || 0);
      node.textContent=formatCount(count);node.title=count.toLocaleString('ru-RU');
    });
    root.querySelectorAll('[data-banner-reaction]').forEach(node=>{
      const active=stats.reaction===node.dataset.bannerReaction;
      node.classList.toggle('is-active',active);
      if(node.tagName==='BUTTON')node.setAttribute('aria-pressed',String(active));
    });
  }
  function createEngagement(settings={},stats={},interactive=false) {
    const root=document.createElement('div');root.className='shop-banner-engagement';
    if(settings.showViews)root.innerHTML='<span class="shop-banner-views" aria-label="Просмотры"><i class="fas fa-eye" aria-hidden="true"></i><span data-banner-count="views"></span></span>';
    const reactions=document.createElement('div');reactions.className='shop-banner-reactions';root.append(reactions);
    for(const [type,key,icon,label,count] of [['like','showLikes','thumbs-up','Нравится','likes'],['dislike','showDislikes','thumbs-down','Не нравится','dislikes']]){
      if(!settings[key])continue;
      const node=document.createElement(interactive?'button':'span');node.className='btn btn-icon';node.dataset.bannerReaction=type;node.setAttribute('aria-label',label);
      if(interactive)node.type='button';
      node.innerHTML=`<i class="fas fa-${icon}" aria-hidden="true"></i>${settings.showReactionCounts?`<span data-banner-count="${count}"></span>`:''}`;
      reactions.append(node);
    }
    syncEngagement(root,stats);return root;
  }
  const el = (tag, className, text) => { const node=document.createElement(tag); node.className=className || ''; if(text!=null)node.textContent=text; return node; };
  const safeLink = value => { try { const url=new URL(value); return ['http:','https:'].includes(url.protocol) ? url.href : ''; } catch (_) { return ''; } };
  const escape=value=>String(value ?? '').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  function createSubscriptionContent(storefront, { onOpenStory, preview = false } = {}) {
    const faqItems = Array.isArray(storefront.faq_items)
      ? storefront.faq_items.filter((item) => item && (item.question || item.answer))
      : [];
    const content = document.createElement("div");
    content.className = "shop-subscription-page-empty";
    const firstSlide = Array.isArray(storefront.info_slides)
      ? storefront.info_slides.find((item) => item && item.image_url)
      : null;
    const notificationSlide = Array.isArray(storefront.info_slides)
      ? storefront.info_slides.find((item) => item && item.image_url && item.show_button !== false && item.event_type === "notification" && String(item.button_text || "").trim())
      : null;
    if (firstSlide) {
      const storySlideCount = storefront.info_slides.filter((item) => item && item.image_url).length;
      content.innerHTML = `<div class="shop-subscription-story-preview" aria-label="Что такое подписка"><div class="shop-subscription-story-ring" style="--story-count:${storySlideCount}"><img src="${escape(String(firstSlide.image_url))}" alt=""></div><strong>Что такое подписка</strong></div>`;
    }
    if (notificationSlide) {
      content.innerHTML += `<section class="shop-subscription-interest-card" data-subscription-interest-card><h2>Хотите узнать о подписке первыми?</h2><p data-subscription-interest-copy>Сообщим, когда подписка станет доступна. Никакого спама — только важная информация о запуске.</p><div class="shop-subscription-interest-card-status" data-subscription-interest-card-status></div><button type="button" data-subscription-interest-action>Мне интересно</button></section>`;
    }
    if (faqItems.length) {
      content.innerHTML += `<section class="shop-subscription-faq"><h2>${escape(String(storefront.faq_title || "Часто задаваемые вопросы"))}</h2>${faqItems.map((item) => `<details class="shop-subscription-faq-item"><summary>${escape(String(item.question || ""))}</summary><div>${escape(String(item.answer || "")).replace(/\n/g, "<br>")}</div></details>`).join("")}</section>`;
    }
    const storyPreview = content.querySelector(".shop-subscription-story-preview");
    const openStoryFromPreview = (event) => {
      event.preventDefault();
      event.stopPropagation();
      onOpenStory?.();
    };
    storyPreview?.addEventListener("click", openStoryFromPreview);
    storyPreview?.querySelector(".shop-subscription-story-ring")?.addEventListener("click", openStoryFromPreview);
    if(preview)content.querySelector("[data-subscription-interest-action]")?.setAttribute("aria-disabled","true");
    return { content, notificationSlide };
  }
  function promoScratchHtml(code,label='Промокод',gift=false,formatGift=null){
    return `<div class="important-message-modal-promo scratch-promo"${gift?' data-gift':''}>
      <div class="important-message-modal-promo-pill" tabindex="-1" aria-live="polite">
        <span>${escape(label)}</span><strong>${gift && formatGift && code?'+'+formatGift(code):escape(code)}</strong>
      </div></div>`;
  }

  // Adapted from Impeccable UI Scratch Me (MIT), https://impeccable-ui.com/docs/scratch-me
  /*
   * Copyright (c) Impeccable UI
   * Permission is hereby granted, free of charge, to any person obtaining a copy
   * of this software and associated documentation files (the "Software"), to deal
   * in the Software without restriction, including without limitation the rights
   * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
   * copies of the Software, and to permit persons to whom the Software is
   * furnished to do so, subject to the following conditions:
   * The above copyright notice and this permission notice shall be included in
   * all copies or substantial portions of the Software.
   * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
   * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
   * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
   * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
   * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
   * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
   * SOFTWARE.
   */
  function ScratchPromoCode(root,onReveal,{demo=false,locked=false,onLogin,canScratch}={}) {
    const pill=root.querySelector('.important-message-modal-promo-pill');
    if(!pill)return;
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    const controls=new AbortController();
    const options={signal:controls.signal};
    const foil=document.createElement('canvas'),dust=document.createElement('canvas');
    const coin=document.createElement('div');
    foil.className='scratch-foil';
    dust.className='scratch-dust';
    coin.className='scratch-coin';
    coin.setAttribute('aria-hidden','true');
    const uid='coin'+Math.random().toString(36).slice(2);
    coin.innerHTML=`<svg viewBox="0 0 96 96" width="100%" height="100%">
      <defs>
        <linearGradient id="${uid}edge">
          <stop stop-color="#723505"/><stop offset=".13" stop-color="#ffc238"/><stop offset=".28" stop-color="#fff3ab"/>
          <stop offset=".48" stop-color="#ae5906"/><stop offset=".68" stop-color="#ffb720"/><stop offset=".82" stop-color="#fff195"/><stop offset="1" stop-color="#8b4204"/>
        </linearGradient>
        <linearGradient id="${uid}face" x2=".85" y2=".6">
          <stop stop-color="#fffbc5"/><stop offset=".24" stop-color="#ffcf39"/><stop offset=".48" stop-color="#cf7909"/>
          <stop offset=".72" stop-color="#ffe876"/><stop offset=".84" stop-color="#fff9c2"/><stop offset="1" stop-color="#f3a516"/>
        </linearGradient>
      </defs>
      <g transform="rotate(-29 48 48)">
        <path d="M4 42v12a44 23 0 0 0 88 0V42Z" fill="url(#${uid}edge)" stroke="#884509"/>
        ${Array.from({length:55},(_,i)=>{
          const a=(i+1)*Math.PI/56;
          return `<path d="M${48+44*Math.cos(a)} ${43+23*Math.sin(a)}v10" stroke="#512100" stroke-opacity=".55" stroke-width=".85"/>`;
        }).join('')}
        <ellipse cx="48" cy="42" rx="44" ry="23" fill="url(#${uid}face)" stroke="#ffef96" stroke-width="1.6"/>
        <ellipse cx="48" cy="42" rx="39" ry="19.5" fill="none" stroke="#ac5d04"/>
        <ellipse cx="48" cy="42" rx="36" ry="18" fill="none" stroke="#fff3a3" stroke-width="2" stroke-dasharray="1 2"/>
        <path d="m48 29 6 8 18 1-14 6 4 9-14-5-14 5 4-9-14-6 18-1Z" fill="url(#${uid}edge)" stroke="#fff4aa"/>
      </g></svg>`;
    const code=pill.querySelector('strong');
    if(!demo)code.setAttribute('aria-hidden','true');
    pill.classList.add('scratch-host','scratch-active');
    pill.append(foil,dust,coin);
    const ctx=foil.getContext('2d'),fx=dust.getContext('2d');
    const particles=[],random=Math.random;
    let w=0,h=0,frame=0,lastTime=0,pointer=null,from=null,done=false;
    let covered,total=0,remaining=0,cols=0;
    const step=2,margin=84;
    function paint(){
      if(done || total!==remaining)return;
      const width=foil.clientWidth,height=foil.clientHeight;
      if(!width || !height || (width===w && height===h))return;
      w=width;h=height;
      const dpr=Math.min(devicePixelRatio,3);
      foil.width=w*dpr;foil.height=h*dpr;
      dust.width=(w+margin*2)*dpr;dust.height=(h+margin*2)*dpr;
      ctx.scale(dpr,dpr);fx.scale(dpr,dpr);fx.translate(margin,margin);
      const metal=ctx.createLinearGradient(0,0,w,h*1.7);
      ['#929ba6','#eef1f5','#b5bec9','#f9fafb','#a7adb6','#dce2e9','#959eaa'].forEach((c,i)=>metal.addColorStop(i/6,c));
      ctx.fillStyle=metal;ctx.fillRect(0,0,w,h);
      for(let i=0;i<w*h;i++){
        ctx.fillStyle=random()>.5?'#ffffff42':'#19223727';
        ctx.fillRect(random()*w,random()*h,.85,.85);
      }
      ctx.fillStyle='#303743';ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.font='bold 17px '+getComputedStyle(pill).fontFamily;
      if(!demo && !locked)ctx.fillText(pill.closest('[data-gift]')?'Сотри и получи бонусы':'Сотри и получи скидку',w/2,h/2,w-24);
      ctx.globalCompositeOperation='destination-out';
      cols=Math.ceil(w/step);
      covered=new Uint8Array(cols*Math.ceil(h/step));
      total=0;
      const r=Math.min(24,h/2,w/2);
      for(let i=0;i<covered.length;i++){
        const x=(i%cols+.5)*step,y=(Math.floor(i/cols)+.5)*step;
        if(Math.hypot(Math.max(0,r-x,x-w+r),Math.max(0,r-y,y-h+r))<=r){covered[i]=1;total++;}
      }
      remaining=total;
    }
    const resize=new ResizeObserver(paint);
    resize.observe(foil);
    paint();

    function animate(time){
      const dt=lastTime?Math.min(2,(time-lastTime)/16.67):1;
      lastTime=time;
      fx.clearRect(-margin,-margin,w+2*margin,h+2*margin);
      for(let i=particles.length-1;i>=0;i--){
        const p=particles[i];
        p.vy+=.32*dt;p.vx*=.97**dt;
        p.x+=p.vx*dt;p.y+=p.vy*dt;p.spin+=p.vx*.2*dt;p.life-=dt;
        if(p.life<=0){particles.splice(i,1);continue;}
        fx.save();fx.translate(p.x,p.y);fx.rotate(p.spin);
        fx.globalAlpha=Math.min(1,p.life/14);
        fx.fillStyle='hsl(215 12% '+(p.tone+18*Math.sin(p.spin))+'%)';
        fx.beginPath();fx.moveTo(-p.r,0);fx.lineTo(0,-p.r*.8);fx.lineTo(p.r,p.r*.3);fx.lineTo(-p.r*.4,p.r);fx.fill();
        fx.fillStyle='#fff';fx.fillRect(0,0,p.r,.8);
        if(p.tone>68 && Math.sin(p.spin)>.3){
          fx.fillRect(-3,0,6,.8);
          fx.fillRect(0,-3,.8,6);
        }
        fx.restore();
      }
      frame=particles.length?requestAnimationFrame(animate):0;
      if(!frame)lastTime=0;
      if(done && !frame)dust.remove();
    }
    function shed(x,y,count,speed){
      if(reduced)return;
      if(demo)count=Math.min(3,count);
      for(let i=0;i<count && particles.length<(demo?40:420);i++){
        particles.push({x,y,vx:(random()-.5)*(4+speed),vy:-random()*(3+speed*.45),
          r:.5+random()*2,spin:random()*Math.PI,tone:52+random()*32,life:16+random()*17});
      }
      if(!frame)frame=requestAnimationFrame(animate);
    }
    function reveal(){
      if(done)return;
      done=true;
      resize.disconnect();controls.abort();
      code.removeAttribute('aria-hidden');
      pill.classList.remove('scratch-active');
      foil.classList.add('scratch-finished');
      coin.style.opacity=0;
      pill.querySelector('span').textContent=pill.closest('[data-gift]')
        ? (onReveal?'Начисляем бонусы…':'Бонусы')
        : (onReveal?'Получаем промокод…':'Промокод получен');
      if(!reduced){
        particles.splice(90);
        for(let i=0;i<90 && covered;i++){
          const k=Math.floor(random()*covered.length);
          if(covered[k])shed(k%cols*step,Math.floor(k/cols)*step,1,4);
        }
        code.animate([{transform:'scale(.96)',opacity:.6},{transform:'scale(1)',opacity:1}],{duration:280});
      }
      onReveal?.();
    }
    function rub(x,y,speed,radius){
      const before=remaining;
      for(let j=Math.max(0,Math.floor((y-radius)/step));j<Math.ceil(h/step) && j*step<=y+radius;j++){
        for(let i=Math.max(0,Math.floor((x-radius)/step));i<cols && i*step<=x+radius;i++){
          const k=j*cols+i;
          if(covered[k] && ((i+.5)*step-x)**2+((j+.5)*step-y)**2<=radius**2){
            covered[k]=0;remaining--;
          }
        }
      }
      if(before===remaining)return;
      ctx.beginPath();
      for(let i=0;i<32;i++){
        const a=i*Math.PI/16,d=radius+random()*1.6-.8;
        ctx.lineTo(x+Math.cos(a)*d,y+Math.sin(a)*d);
      }
      ctx.fill();
      shed(x,y,Math.ceil((before-remaining)*(1+speed*.3)/3),speed);
      if(!demo && remaining*2<=total)reveal();
    }
    function move(e){
      if(done || !e.isPrimary || (pointer!==null && pointer!==e.pointerId))return;
      const mouse=e.pointerType==='mouse';
      if(!mouse && pointer===null)return;
      const box=foil.getBoundingClientRect();
      if(!box.width || !box.height)return;
      const x=(e.clientX-box.left)*w/box.width,y=(e.clientY-box.top)*h/box.height;
      if(!w || !h || x<0 || x>w || y<0 || y>h){
        from=null;coin.style.opacity=0;return;
      }
      const tilt=pointer!==null && !reduced?Math.sin(e.timeStamp/48)*4:0;
      positionCoin(x,y,tilt);
      if(pointer===null)return;
      const start=from || {x,y,time:e.timeStamp};
      const dist=Math.hypot(x-start.x,y-start.y),steps=Math.max(1,Math.ceil(dist/4));
      const speed=Math.min(6,dist*4/Math.max(1,e.timeStamp-start.time));
      const radius=e.pointerType==='touch'?24:15;
      for(let i=1;i<=steps && !done;i++)rub(start.x+(x-start.x)*i/steps,start.y+(y-start.y)*i/steps,speed,radius);
      from={x,y,time:e.timeStamp};
    }
    function positionCoin(x,y,tilt){
      coin.style.transform='translate('+((x/w)*foil.clientWidth)+'px,'+((y/h)*foil.clientHeight)+'px) translate(calc(-1 * var(--contact-x)),calc(-1 * var(--contact-y))) rotate('+tilt+'deg)';
      coin.style.opacity=1;
    }
    function release(e){
      if(e.pointerId!==pointer)return;
      pointer=null;from=null;
      if(e.pointerType!=='mouse')coin.style.opacity=0;
    }
    let login;
    if(locked){
      coin.hidden=true;
      foil.classList.add('scratch-locked');
      login=document.createElement('button');
      login.type='button';
      login.className='scratch-login';
      login.innerHTML='<span>Войти <i class="fas fa-chevron-right" aria-hidden="true"></i></span>';
      login.addEventListener('click',onLogin,options);
      pill.append(login);
    }else if(demo){
      let timer,stroke,start=0,lastX=0;
      const draw=time=>{
        if(!start)start=time;
        const progress=Math.min(1,(time-start)/1250);
        const x=w*progress,y=h/2+Math.sin(progress*8*Math.PI)*h*.18;
        if(w && h){
          positionCoin(x,y,Math.sin(progress*8*Math.PI)*6);
          for(let i=lastX;i<=x;i+=5)rub(i,y,3,15);
          lastX=x;
        }
        if(progress<1){stroke=requestAnimationFrame(draw);return;}
        coin.style.opacity=0;
        foil.classList.add('scratch-finished');
        timer=setTimeout(()=>{
          w=total=remaining=start=lastX=0;
          paint();
          foil.classList.remove('scratch-finished');
          timer=setTimeout(()=>{stroke=requestAnimationFrame(draw);},1800);
        },2200);
      };
      timer=setTimeout(()=>{stroke=requestAnimationFrame(draw);},550);
      controls.signal.addEventListener('abort',()=>{clearTimeout(timer);cancelAnimationFrame(stroke);});
    }else{
      foil.addEventListener('pointerdown',e=>{
        if(!e.isPrimary || e.button!==0 || pointer!==null)return;
        if(canScratch && !canScratch()){onLogin();return;}
        e.preventDefault();pointer=e.pointerId;
        foil.setPointerCapture(pointer);
        if(e.pointerType==='touch' && !reduced)navigator.vibrate?.(8);
        move(e);
      },options);
      foil.addEventListener('pointerenter',move,options);
      foil.addEventListener('pointermove',move,options);
      foil.addEventListener('pointerleave',()=>{coin.style.opacity=0;from=null;},options);
      for(const type of ['pointerup','pointercancel','lostpointercapture'])foil.addEventListener(type,release,options);
    }
    return ()=>{
      resize.disconnect();controls.abort();cancelAnimationFrame(frame);
      login?.remove();foil.remove();dust.remove();coin.remove();
      pill.classList.remove('scratch-host','scratch-active');
      code.removeAttribute('aria-hidden');
    };
  }

  function buildPromoContent(item,{imageUrl='',actionHtml='',productsHtml='',linkHtml=''}={}) {
    return `<article class="marketing-promo-view important-message-modal-view">
      <div class="important-message-modal-media shop-important-message-details__hero">
        ${imageUrl?`<img class="shop-important-message-details__hero-image" src="${escape(imageUrl)}" alt="">`:'<div class="important-message-modal-media-fallback"><i class="far fa-image" aria-hidden="true"></i></div>'}
      </div>
      <section class="important-message-modal-sheet shop-important-message-details__sheet" data-promo-sheet>
        <h2 class="important-message-modal-title">${escape(item.title)}</h2>
        ${actionHtml}<div class="important-message-modal-body">${escape(item.body)}</div>${productsHtml}${linkHtml}
      </section></article>`;
  }
  function syncPromoHeader(header,sheet,marker=null) {
    if(!header)return;
    const bounds=header.getBoundingClientRect();
    const heading=sheet?.querySelector('.important-message-modal-title');
    const target=marker || heading || sheet;
    const progress=target?Math.max(0,Math.min(1,(bounds.bottom-target.getBoundingClientRect().top)/Math.max(1,target.getBoundingClientRect().height))):0;
    const title=header.querySelector('.marketing-promo-header-title');
    if(title && heading && title.textContent!==heading.textContent)title.textContent=heading.textContent;
    header.style.setProperty('--promo-header-progress',String(progress));
  }
  function bindPromoSheetEntrance(body,modal,sheet,onFinish) {
    let animation=0,timer=0,interrupted=false;
    const stop=()=>{if(interrupted)return;interrupted=true;onFinish?.(false);clearTimeout(timer);if(animation)cancelAnimationFrame(animation);animation=0;};
    const onKey=event=>{if(['ArrowDown','ArrowUp','PageDown','PageUp','Home','End',' '].includes(event.key))stop();};

    for(const type of ['pointerdown','touchstart','wheel'])body.addEventListener(type,stop,{passive:true});
    body.addEventListener('keydown',onKey);
    timer=setTimeout(()=>{
      if(interrupted || !body.isConnected)return stop();
      const header=modal?.querySelector('.app-modal-header,.shop-company-chat-modal__header,.shop-details-page-header');
      const inset=header?Math.max(0,header.getBoundingClientRect().bottom-body.getBoundingClientRect().top):0;
      const start=body.scrollTop;
      const target=Math.max(0,Math.min(body.scrollHeight-body.clientHeight,start+sheet.getBoundingClientRect().top-body.getBoundingClientRect().top-inset));
      if(window.matchMedia('(prefers-reduced-motion:reduce)').matches){onFinish?.(true);return;}
      const started=performance.now();
      const step=now=>{
        if(interrupted || !body.isConnected)return stop();
        const progress=Math.min(1,(now-started)/850);
        body.scrollTop=start+(target-start)*(1-Math.pow(1-progress,3));
        animation=progress<1?requestAnimationFrame(step):0;
        if(progress===1)onFinish?.(true);
      };
      animation=requestAnimationFrame(step);
    },700);
    return ()=>{stop();body.removeEventListener('keydown',onKey);for(const type of ['pointerdown','touchstart','wheel'])body.removeEventListener(type,stop);};
  }
  function bindPromoScroll(body,modal,{autoSheet=true,initialScrollTop}={}) {
    const image=body.querySelector('.important-message-modal-media img');
    const sheet=body.querySelector('[data-promo-sheet]');
    const header=modal?.querySelector('.app-modal-header,.shop-company-chat-modal__header,.shop-details-page-header');
    const title=header?.querySelector('.app-modal-title,#shopCompanyChatTitle,.shop-company-chat-modal__title,.shop-details-page-header-title');
    const previousTitle=title?.textContent;
    if(title){title.textContent=sheet?.querySelector('.important-message-modal-title')?.textContent || previousTitle;title.classList.add('marketing-promo-header-title');}
    const action=sheet?.querySelector(':scope > .marketing-banner-button,:scope > .shop-important-message-details__link-btn');
    const wrapper=body.parentElement;
    let actions;
    if(action && wrapper?.classList.contains('marketing-banner-photo')){
      wrapper.classList.add('has-photo-action');
      actions=el('div','marketing-banner-photo-actions');actions.append(action);wrapper.append(actions);
    }
    let frame=0;
    const updateHeight=()=>{
      if(autoSheet)body.style.setProperty('--banner-photo-height',body.clientHeight+'px');
    };
    const update=()=>{
      frame=0;
      syncPromoHeader(modal?.querySelector('.app-modal-header,.shop-company-chat-modal__header,.shop-details-page-header'),sheet);
    };
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(update);};
    body.addEventListener('scroll',schedule,{passive:true});
    const observer=new ResizeObserver(()=>{updateHeight();schedule();});
    observer.observe(body);
    if(sheet)observer.observe(sheet);
    updateHeight();
    if(initialScrollTop!=null)body.scrollTop=initialScrollTop;
    update();
    const stop=autoSheet && image && initialScrollTop==null ? bindPromoSheetEntrance(body,modal,sheet) : null;
    return ()=>{stop?.();observer.disconnect();body.removeEventListener('scroll',schedule);if(frame)cancelAnimationFrame(frame);if(image)image.style.transform='';if(title){title.classList.remove('marketing-promo-header-title');title.textContent=previousTitle;}if(actions){actions.remove();wrapper.classList.remove('has-photo-action');}};
  }
  function actionFor(banner) {
    if (!banner.source) return banner.button?.action || {type:'none'};
    const data=banner.sourceData || {};
    if (banner.source.type==='subscription') return {type:'subscription'};
    if (banner.source.type==='campaign') {
      return {type:'campaign',id:Number(data.id)};
    }
    return banner.button?.action || {type:'none'};
  }
  function createActionButton(settings,onAction){
    const node=el('button','marketing-banner-button',settings.text || 'Подробнее');node.type='button';
    node.style.background=settings.color || '#ff6b00';node.style.color=settings.textColor || '#fff';
    node.addEventListener('click',async()=>{node.disabled=true;try{await onAction(settings.action || {type:'none'});}catch(error){
      console.error(error);let note=node.parentElement?.querySelector('.marketing-banner-error');if(!note){note=el('div','marketing-banner-error');node.after(note);}note.textContent='Не удалось выполнить действие. Попробуйте ещё раз.';
    }finally{node.disabled=false;}});
    return node;
  }
  function renderRewardTicket(badge,reward,details=false){
    if(!badge.firstElementChild)badge.innerHTML=`<span class="reward-ticket-top">
            <span class="reward-ticket-meta">
              <span><i class="fas fa-ticket-alt" aria-hidden="true"></i> Акция</span>
              <span data-ticket-end></span>
            </span>
            <strong class="reward-ticket-head"><span data-ticket-rate></span> бонусами</strong>
            <span data-ticket-order></span>
          </span>
          <span class="reward-ticket-bottom">
            <span data-ticket-stages></span>
            <span data-ticket-left></span>
            <span class="reward-ticket-link">
              <span data-ticket-limit></span>
              <span>Подробнее <i class="fas fa-chevron-right" aria-hidden="true"></i></span>
            </span>
          </span>`;
    if(details)badge.querySelector(".reward-ticket-link > span:last-child")?.remove();
    const index=reward.index||0;
    const step=reward.steps[index];
    const count=reward.same_terms?reward.award_count:reward.steps.length;
    const completed=reward.completed ?? index;
    const orderLabel=count==null?'каждый':reward.count_from==='first' || reward.steps.length>1
      ? ['первый','второй','третий'][completed] || (completed+1)+'-й' : 'следующий';
    const deadline=badge.querySelector('[data-ticket-end]');
    deadline.textContent=reward.ends_on?'До '+new Date(reward.ends_on+'T00:00:00Z')
      .toLocaleDateString('ru-RU',{day:'numeric',month:'short',timeZone:'UTC'}):'';
    badge.querySelector('[data-ticket-rate]').textContent=(step.percent || '—')+'%';
    badge.querySelector('[data-ticket-order]').textContent='За '+orderLabel+' заказ';
    badge.querySelector('[data-ticket-limit]').textContent=step.limit
      ? 'До '+Number(step.limit).toLocaleString('ru-RU')+' Б' : 'Без лимита';
    const remaining=badge.querySelector('[data-ticket-left]');
    remaining.hidden=!(count>1);
    remaining.textContent=count>1?'Осталось начислений — '+(count-completed)+' из '+count:'';
    const stages=badge.querySelector('[data-ticket-stages]');
    if(reward.steps.length>1){
      const steps=rewardSteps(reward);
      stages.replaceChildren(steps);
      requestAnimationFrame(()=>{
        if(!steps.isConnected)return;
        const active=steps.children[index];
        steps.scrollLeft=active.offsetLeft-steps.children[0].offsetLeft-(steps.clientWidth-active.offsetWidth)/2;
      });
    }else stages.replaceChildren();
  }
  function rewardSteps(reward){
    const steps=el('div','order-reward-steps');
    reward.steps.forEach((step,i)=>{
      const item=el('div','order-reward-step');
      item.classList.toggle('is-current',i===(reward.index||0));
      const prior=reward.prior||0;
      const earned=reward.earned?.[i-prior];
      const skipped=!reward.same_terms && i<prior;
      const label=reward.same_terms
        ? reward.award_count==null?'Каждый заказ':`Осталось начислений — ${reward.award_count-(reward.completed||0)} из ${reward.award_count}`
        : (i+1)+'-й заказ';
      item.append(el('strong','',earned!=null?'✓':skipped?'—':step.percent+'%'),el('span','',label),
        el('small','',earned!=null?'+'+earned+' Б':skipped?'Пройден':step.limit?'до '+step.limit+' Б':'Без лимита'));
      steps.append(item);
    });
    return steps;
  }
  function createRewardContent(reward,options={}){
    const root=createContent({title:reward.title,description:reward.description,contentType:'photo',contentImage:reward.photo},options);
    const sheet=root.querySelector('[data-promo-sheet]');
    const period=[reward.starts_on && 'с '+reward.starts_on.split('-').reverse().join('.'),
      reward.ends_on && 'по '+reward.ends_on.split('-').reverse().join('.')].filter(Boolean);
    if(period.length)sheet.append(el('p','','Акция действует '+period.join(' ')));
    if(reward.lifetime_days)sheet.append(el('p','',`Срок действия акционных бонусов — ${reward.lifetime_days} дн. с момента начисления`));
    const ticket=el('div','order-reward reward-ticket-detail');
    renderRewardTicket(ticket,reward,true);
    sheet.append(ticket,
      el('p','',reward.stackable?'Суммируется с обычным кешбэком':'Заменяет обычный кешбэк'),
      el('p','',reward.subscriptions?'Действует на подписку':'Не действует на подписку'));
    return root;
  }
  function storyDescription(slide,common=''){
    if(slide.show_description===false)return '';
    return slide.description?.trim() || common?.trim() || '';
  }
  function createContent(banner, options={}) {
    const root=el('article','marketing-banner-content');
    const cleanups=[];
    let suspended=false,scrollTop=0,photoScroll,detachPhoto,bindPhoto,storyVisibility,photoFrame;
    root.suspendBanner=()=>{
      if(suspended)return;
      suspended=true;
      scrollTop=root.scrollTop;
      root.pauseStory?.();
      if(storyVisibility)document.removeEventListener('visibilitychange',storyVisibility);
      photoScroll=root.querySelector('.marketing-promo-view')?.scrollTop;
      cancelAnimationFrame(photoFrame);
    };
    root.resumeBanner=()=>{
      if(!suspended)return;
      suspended=false;
      root.scrollTop=scrollTop;
      bindPhoto?.(photoScroll);
      if(storyVisibility)document.addEventListener('visibilitychange',storyVisibility);
      root.resumeStory?.();
    };
    let navigationHandler=null,storyBack=null;
    const setStoryBack=callback=>{storyBack=callback;navigationHandler?.(callback);};
    root.setNavigationHandler=handler=>{navigationHandler=handler;navigationHandler?.(storyBack);};
    const execute=async action => {
      if(options.preview && options.onAction && ['product','categories'].includes(action.type))return options.onAction(action);
      if(options.preview){ const note=el('div','marketing-banner-notice','Предпросмотр: '+({link:'переход по ссылке',category:'открытие категории',categories:'открытие подборки',collection:'открытие подборки',subscription:'открытие подписки',bonus:'открытие бонусной карты',product:'открытие товара',campaign:'открытие публикации',notification:'подписка на уведомления'}[action.type] || 'действие не выбрано'));root.append(note);setTimeout(()=>note.remove(),2500);return; }
      if(action.type==='link' && !safeLink(action.url))throw new Error('INVALID_BANNER_LINK');
      await options.onAction?.(action);
    };
    function button(settings,action){return createActionButton({...settings,action},execute);}
    const data=banner.sourceData || {};
    const title=banner.source ? data.title || banner.title : banner.title;
    const description=banner.source ? data.description || '' : banner.description || '';
    const image=banner.source ? data.image_url : banner.contentImage || banner.photos?.[0];
    const slides=banner.source ? banner.resolvedSlides || data.info_slides || [] : banner.slides || [];
    function stories(items, onBack) {
      const stage=el('div','marketing-banner-story-stage');
      const viewer=el('section','marketing-banner-stories');
      stage.append(viewer);
      let index=0,timer=null,remaining=0,started=0,paused=false,disposed=false,progressAnimation=null,pullAnimation=null,closing=false;
      const progress=el('div','marketing-banner-story-progress');
      let photo=el('img','marketing-banner-story-image');photo.alt='';
      const overlay=el('div','marketing-banner-story-copy');
      const caption=el('div','marketing-banner-story-description');
      const actionHost=el('div');overlay.append(caption,actionHost);
      const previous=el('button','marketing-banner-story-zone marketing-banner-story-previous'),next=el('button','marketing-banner-story-zone marketing-banner-story-next');
      previous.type=next.type='button';previous.setAttribute('aria-label','Предыдущий слайд');next.setAttribute('aria-label','Следующий слайд');
      const exit=()=>{dispose();setStoryBack(null);if(onBack)onBack();else options.onClose?.();};
      if(onBack)setStoryBack(exit);
      {
        const back=el('button','marketing-banner-story-back');back.type='button';
        const nested=!!onBack || options.nested || (document.body.classList.contains('page-shop') && !document.body.classList.contains('page-kso') && window.matchMedia('(max-width:768px)').matches);
        back.innerHTML=nested?'<i class="fas fa-arrow-left" aria-hidden="true"></i>':'<i class="fas fa-xmark" aria-hidden="true"></i>';
        back.setAttribute('aria-label',nested?'Назад':'Закрыть');back.onclick=exit;viewer.append(back);
      }
      viewer.append(photo,progress,overlay,previous,next);
      const visible=items.filter(item=>item?.image_url || item?.video_url);
      const own=!banner.source && banner.contentType==='stories';
      let reading=false;
      if(own){
        overlay.classList.add('is-banner-slide');
        caption.setAttribute('role','button');
        caption.tabIndex=0;
        caption.onclick=()=>{
          if(disposed || (!reading && caption.scrollHeight<=caption.clientHeight+1))return;
          reading=!reading;
          overlay.classList.toggle('is-expanded',reading);
          caption.setAttribute('aria-expanded',String(reading));
          caption.scrollTop=0;
          if(reading)pause();else resume();
        };
        caption.onkeydown=event=>{
          if(event.key==='Enter' || event.key===' '){event.preventDefault();caption.click();}
        };
      }
      const sound=el('button','marketing-story-sound'),retry=el('button','marketing-story-retry');
      sound.type=retry.type='button';sound.hidden=retry.hidden=true;
      sound.setAttribute('aria-label','Звук видео');
      if(options.startWithSound!==true)viewer.append(sound);
      viewer.append(retry);
      let video=null,muted=options.startWithSound!==true,ready=false,warm=null,poster=null,frame=0;
      const light=navigator.connection?.saveData || /2g|3g/.test(navigator.connection?.effectiveType || '') || innerWidth<500;
      const source=item=>light && item.video_mobile_url || item.video_url;
      sound.onclick=()=>{if(video){video.muted=muted=!muted;sound.textContent=muted?'🔇':'🔊';if(!retry.hidden && retry.onclick===playVideo)playVideo();}};
      function releaseMedia(){
        warm?.abort();warm=null;
        if(poster)poster.removeAttribute('src');
        poster=null;
        cancelAnimationFrame(frame);
        if(video){
          const old=video;video=null;
          old.pause();old.removeAttribute('src');old.load();old.remove();
        }
        sound.hidden=retry.hidden=true;
        ready=false;
      }
      function prepareNext(){
        const item=visible[index+1];
        if(!own || !item || warm || disposed || paused || !ready)return;
        warm=new AbortController();
        const signal=warm.signal;
        poster=new Image();poster.fetchPriority='low';
        if(item.video_url && navigator.serviceWorker?.controller){
          poster.onload=()=>{
            if(!signal.aborted)fetch(source(item),{headers:{Range:'bytes=0-262143'},signal,priority:'low'})
              .then(response=>response.status===206?response.arrayBuffer():response.body?.cancel())
              .catch(error=>{if(!signal.aborted)console.warn('Story preload',error);});
          };
        }
        poster.src=item.poster_url || item.image_url;
      }
      function failed(){
        retry.hidden=false;retry.textContent='Повторить';retry.onclick=render;
      }
      function playVideo(){
        const current=video;
        if(!current || paused || disposed)return;
        current.play().catch(error=>{
          if(current!==video || paused || disposed || error.name==='AbortError')return;
          if(error.name==='NotAllowedError'){
            retry.hidden=false;retry.textContent=muted?'▶':'▶ Воспроизвести';retry.onclick=playVideo;
          }else failed();
        });
      }
      function showMedia(slide,fill,prepared){
        const image=prepared || new Image();
        image.className='marketing-banner-story-image';image.alt='';image.fetchPriority='high';
        image.onload=null;
        photo.replaceWith(image);photo=image;
        if(!own && !slide.video_url){
          image.src=slide.image_url;
          ready=true;schedule();if(!paused)progressAnimation.play();
          return;
        }
        if(!slide.video_url){
          image.onload=()=>{
            if(disposed || image!==photo || ready)return;
            ready=true;started=Date.now();
            if(!paused){schedule();progressAnimation.play();prepareNext();}
          };
          image.onerror=()=>{if(image===photo && !disposed)failed();};
          if(!prepared)image.src=slide.image_url;
          else if(image.complete){if(image.naturalWidth)image.onload();else failed();}
          return;
        }
        if(!prepared)image.src=slide.poster_url;
        const current=video=el('video','marketing-banner-story-image');
        current.playsInline=true;current.muted=muted;current.style.opacity='0';
        sound.hidden=false;sound.textContent=muted?'🔇':'🔊';
        image.after(current);
        fill.style.transform='scaleX(0)';
        const tick=()=>{
          if(current!==video || disposed)return;
          fill.style.transform='scaleX('+Math.min(1,current.currentTime/(current.duration || slide.duration_seconds))+')';
          if(!current.paused)frame=requestAnimationFrame(tick);
        };
        if(current.requestVideoFrameCallback)current.requestVideoFrameCallback(()=>{
          if(current===video)current.style.opacity='1';
        });
        current.onplaying=()=>{
          if(current!==video || disposed)return;
          if(paused){current.pause();return;}
          ready=true;retry.hidden=true;
          if(!current.requestVideoFrameCallback)current.style.opacity='1';
          cancelAnimationFrame(frame);tick();prepareNext();
        };
        current.onended=()=>{if(current===video && !disposed)move(1);};
        current.onerror=()=>{if(current===video && !disposed)failed();};
        current.preload='none';
        current.src=source(slide);
        playVideo();
      }
      const initial=visible.findIndex(slide=>String(slide.id)===String(options.initialSlideId));
      if(initial>=0)index=initial;
      if(!visible.length){viewer.append(el('p','marketing-banner-empty','Пока нет слайдов'));return stage;}
      const form=el('form','marketing-banner-story-reply');
      const input=el('input');input.type='text';input.maxLength=5000;input.placeholder='Ответить на историю…';input.setAttribute('aria-label','Ответить на историю');
      const send=el('button');send.type='submit';send.innerHTML='<i class="fas fa-arrow-up" aria-hidden="true"></i>';send.setAttribute('aria-label','Отправить');
      const error=el('div','marketing-banner-story-reply-error');error.setAttribute('role','status');
      form.append(input,send,error);stage.append(form);
      let replyMessageId=null,replyBusy=false;
      input.disabled=send.disabled=options.preview===true || !options.onReply;
      const viewport=window.visualViewport;
      const syncReplyViewport=()=>{
        if(document.activeElement!==input || !window.matchMedia('(max-width:768px)').matches || !viewport){stage.style.removeProperty('max-height');return;}
        stage.style.maxHeight=Math.max(0,viewport.offsetTop+viewport.height-stage.getBoundingClientRect().top)+'px';
      };
      input.addEventListener('focus',syncReplyViewport);
      input.addEventListener('blur',syncReplyViewport);
      viewport?.addEventListener('resize',syncReplyViewport);
      viewport?.addEventListener('scroll',syncReplyViewport);
      cleanups.push(()=>{viewport?.removeEventListener('resize',syncReplyViewport);viewport?.removeEventListener('scroll',syncReplyViewport);});
      input.addEventListener('focus',pause);
      input.addEventListener('blur',()=>{if(!replyBusy)resume();});
      input.addEventListener('input',()=>{replyMessageId=null;error.textContent='';});
      form.addEventListener('submit',async event=>{
        event.preventDefault();const text=input.value.trim();
        if(!text || replyBusy || !options.onReply)return;
        replyBusy=true;pause();input.disabled=send.disabled=true;error.textContent='';send.innerHTML='<i class="fas fa-spinner fa-spin" aria-hidden="true"></i>';
        replyMessageId ||= 'story-reply-'+Date.now()+'-'+Math.random().toString(36).slice(2);
        const slide=visible[index];
        const snapshot={title:banner.title || data.title || 'История',sourceType:banner.source?.type || 'banner',sourceId:String(banner.source?.id || banner.id || ''),slideId:String(slide.id),
          slides:visible.map(item=>({id:String(item.id),image_url:item.poster_url || item.image_url,description:own?storyDescription(item,description):item.description || '',show_description:item.show_description!==false,show_shadow:item.show_shadow!==false,show_button:false,duration_seconds:item.duration_seconds || 5}))};
        try{await options.onReply({text,messageId:replyMessageId,story:snapshot});input.value='';replyMessageId=null;}
        catch(cause){console.error(cause);error.textContent='Не удалось отправить. Текст сохранён, попробуйте ещё раз.';}
        finally{replyBusy=false;input.disabled=send.disabled=false;send.innerHTML='<i class="fas fa-arrow-up" aria-hidden="true"></i>';if(!disposed)resume();}
      });
      function dispose(){disposed=true;releaseMedia();clearTimeout(timer);progressAnimation?.cancel();pullAnimation?.cancel();document.removeEventListener('visibilitychange',visibility);}
      function move(delta){if(index+delta>=visible.length){exit();return;}index=Math.max(0,index+delta);render();}
      function schedule(){clearTimeout(timer);if(!disposed&&!paused&&ready&&!video)timer=setTimeout(()=>move(1),remaining);}
      function render(){
        const slide=visible[index];
        const prepared=poster?.getAttribute('src')===(slide.poster_url || slide.image_url)?poster:null;
        if(prepared)poster=null;
        clearTimeout(timer);progressAnimation?.cancel();progressAnimation=null;releaseMedia();
        reading=false;
        const text=own?storyDescription(slide,description):slide.description || '';
        const showButton=slide.show_button!==false && !!slide.button_text?.trim();
        caption.textContent=text;
        caption.hidden=slide.show_description===false || !text;
        caption.scrollTop=0;
        if(own){
          overlay.classList.remove('is-expanded');
          caption.setAttribute('aria-expanded','false');
        }
        overlay.classList.toggle('has-shadow',slide.show_shadow!==false && (!own || !!text || showButton));
        progress.replaceChildren(...visible.map((_,i)=>{const bar=el('span');bar.classList.toggle('is-complete',i<index);bar.classList.toggle('is-current',i===index);return bar;}));
        actionHost.replaceChildren();
        if(showButton){
          const action=slide.action?.type && slide.action.type!=='none' ? slide.action : slide.event_type==='link' ? {type:'link',url:slide.event_url} : slide.event_type==='notification' ? {type:'notification',slide} : {type:'none'};
          const control=button({text:slide.button_text,color:slide.button_color,textColor:slide.button_text_color},action);
          control.addEventListener('click',()=>{if(!options.preview)options.onTrack?.(slide,'click');});
          actionHost.append(control);
        }
        remaining=Math.max(1,Number(slide.duration_seconds)||5)*1000;started=Date.now();paused=suspended || document.hidden || replyBusy || document.activeElement===input;
        const fill=el('i');progress.querySelector('.is-current').append(fill);
        if(!slide.video_url)progressAnimation=fill.animate([{transform:'scaleX(0)'},{transform:'scaleX(1)'}],{duration:remaining,fill:'forwards'});
        progressAnimation?.pause();
        showMedia(slide,fill,prepared);
        if(!options.preview)options.onTrack?.(slide,'view');
      }
      function pause(){if(paused||disposed)return;paused=true;video?.pause();if(ready && !video)remaining=Math.max(0,remaining-(Date.now()-started));clearTimeout(timer);progressAnimation?.pause();}
      function resume(){if(reading||suspended||document.hidden||replyBusy||closing||document.activeElement===input||!paused||disposed)return;paused=false;started=Date.now();if(video)playVideo();else if(ready){schedule();progressAnimation?.play();}prepareNext();}
      root.pauseStory=pause;
      root.resumeStory=resume;
      function visibility(){if(document.hidden || !root.isConnected)pause();else resume();}
      let point=null,pendingTap=null;
      const resetPull=()=>{
        const transform=viewer.style.transform;viewer.style.removeProperty('transform');
        if(transform)pullAnimation=viewer.animate([{transform},{transform:'translateY(0)'}],{duration:200,easing:'cubic-bezier(.2,.8,.2,1)'});
      };
      previous.onclick=event=>{if(event.detail===0){event.preventDefault();event.stopPropagation();move(-1);}};
      next.onclick=event=>{if(event.detail===0){event.preventDefault();event.stopPropagation();move(1);}};
      viewer.addEventListener('click',event=>{
        if(event.target.closest('button:not(.marketing-banner-story-zone),.marketing-banner-story-description'))return;
        event.preventDefault();event.stopPropagation();
        const direction=pendingTap;pendingTap=null;
        if(direction!==null)move(direction);
      });
      viewer.addEventListener('pointerdown',event=>{
        if(event.button!==0 || point || closing || event.target.closest('button:not(.marketing-banner-story-zone),.marketing-banner-story-description'))return;
        pullAnimation?.cancel();viewer.style.removeProperty('transform');
        pendingTap=null;point={id:event.pointerId,x:event.clientX,y:event.clientY,time:performance.now(),pull:false,axis:null,touch:event.pointerType!=='mouse'};
        viewer.setPointerCapture(event.pointerId);pause();
      });
      viewer.addEventListener('pointermove',event=>{
        if(!point || point.id!==event.pointerId || !point.touch)return;
        const x=event.clientX-point.x,y=event.clientY-point.y;
        if(!point.axis && Math.hypot(x,y)>10)point.axis=Math.abs(y)>Math.abs(x)?'vertical':'horizontal';
        if(point.axis!=='vertical' || y<=0){if(point.pull)viewer.style.transform='translateY(0)';return;}
        point.pull=true;viewer.style.transform='translateY('+y+'px)';
      });
      viewer.addEventListener('pointerup',event=>{
        if(!point || point.id!==event.pointerId)return;
        const delta=event.clientX-point.x,vertical=event.clientY-point.y,elapsed=performance.now()-point.time;
        const direction=point.x-viewer.getBoundingClientRect().left<viewer.clientWidth/2?-1:1;
        const pulled=point.pull;point=null;
        if(pulled && (vertical>Math.min(120,viewer.clientHeight*.18) || vertical>40 && elapsed<250)){
          closing=true;
          pullAnimation=viewer.animate([{transform:viewer.style.transform},{transform:'translateY('+stage.clientHeight+'px)',opacity:0}],{duration:180,easing:'ease-in',fill:'forwards'});
          pullAnimation.finished.then(()=>{if(!disposed)exit();}).catch(()=>{});
          return;
        }
        resetPull();
        if(!pulled && Math.abs(delta)>50 && Math.abs(delta)>Math.abs(vertical))move(delta<0?1:-1);
        else if(!pulled && elapsed<250 && Math.hypot(delta,vertical)<12)pendingTap=direction;
        if(!document.hidden)resume();
      });
      viewer.addEventListener('pointercancel',()=>{point=null;resetPull();resume();});
      viewer.addEventListener('lostpointercapture',()=>{if(point){point=null;resetPull();resume();}});
      viewer.addEventListener('pointerleave',()=>{if(point && !viewer.hasPointerCapture(point.id)){point=null;resetPull();resume();}});
      storyVisibility=visibility;
      document.addEventListener('visibilitychange',visibility);cleanups.push(dispose);render();return stage;
    }
    if(banner.contentType==='stories'){root.classList.add('marketing-banner-content--stories');root.append(stories(slides));}
    else if(banner.contentType==='subscription'){
      root.classList.add('shop-banner-details--subscription');
      const {content}=createSubscriptionContent({...data,info_slides:slides},{preview:options.preview===true,onOpenStory:()=>{
        const scroll=root.scrollTop,saved=[...root.childNodes];
        root.classList.remove('shop-banner-details--subscription');root.classList.add('marketing-banner-content--stories');
        root.replaceChildren(stories(slides,()=>{
          root.classList.remove('marketing-banner-content--stories');root.classList.add('shop-banner-details--subscription');
          root.replaceChildren(...saved);root.scrollTop=scroll;
        }));
      }});
      root.append(content);
    }
    else {
      root.classList.add('marketing-banner-photo','important-message-app-modal-body');
      root.innerHTML=buildPromoContent({title,body:description},{imageUrl:image || ''});
      const copy=root.querySelector('[data-promo-sheet]');
      if(!image)root.querySelector('.important-message-modal-media').remove();
      const settings=banner.source?{enabled:!!data.button_text,text:data.button_text,color:data.button_color}:banner.button;
      const view=root.querySelector('.marketing-promo-view');
      if(settings?.enabled){
        root.classList.add('has-photo-action');
        const actions=el('div','marketing-banner-photo-actions');actions.append(button({text:settings.text || 'Подробнее',color:settings.color,textColor:settings.textColor},actionFor(banner)));root.append(actions);
      }
      bindPhoto=initialScrollTop=>{
        if(suspended || !root.isConnected)return;
        const modal=root.closest('#appModal,#shopDetailsPage,.shop-company-chat-modal');
        modal?.classList.add('marketing-promo-presentation');
        const detach=bindPromoScroll(view,modal,{autoSheet:true,initialScrollTop});
        detachPhoto=()=>{detach();modal?.classList.remove('marketing-promo-presentation');detachPhoto=null;};
      };
      photoFrame=requestAnimationFrame(()=>bindPhoto());
      cleanups.push(()=>cancelAnimationFrame(photoFrame));
    }
    root.dispose=({force=false}={})=>{
      detachPhoto?.();
      if(suspended && !force)return;
      cleanups.forEach(cleanup=>cleanup());
      setStoryBack(null);
    };
    return root;
  }
  async function openStoryReply(story, options={}) {
    if(document.body.classList.contains('page-shop'))return window.openShopStoryReply(story,options);
    if(!window.SharedProductDetails)await window.SharedOrderPanel.ensureAdminAsset('sharedProductDetails');
    const content=createContent({contentType:'stories',title:story.title,slides:story.slides},{preview:true,initialSlideId:story.slideId,onClose:()=>window.AppModal.close('story-reply')});
    return window.SharedProductDetails.open({presentation:true,title:story.title,content});
  }
  function resolveCategoryGroups(ids,categories) {
    categories=[...new Map(categories.map(category=>[Number(category.id),category])).values()];
    const selected=new Set((ids || []).map(Number)),byId=new Map(categories.map(category=>[Number(category.id),category])),groups=new Map();
    for(const id of selected){
      const category=byId.get(id);if(!category)throw new Error('CATEGORY_UNAVAILABLE');
      const parent=byId.get(Number(category.parent_id ?? category.parentId)) || category;
      const rootId=Number(parent.id),whole=selected.has(rootId);
      if(groups.has(rootId))continue;
      groups.set(rootId,{id:rootId,title:parent.title || parent.name,icon:parent.icon,includeDirect:whole,
        children:categories.filter(child=>Number(child.parent_id ?? child.parentId)===rootId && (whole || selected.has(Number(child.id))))
          .map(child=>({id:Number(child.id),title:child.title || child.name,icon:child.icon}))});
    }
    return [...groups.values()];
  }

  function createCollectionContent({title,groups,loadProducts,renderProduct,onOpenProduct,initialGroupId,initialChildId,initialScrollTop=0}) {
    if(!groups.length)throw new Error('BANNER_TARGET_UNAVAILABLE');
    const root=el('article','marketing-banner-content marketing-banner-collection');
    root.classList.toggle('has-long-title',String(title || '').length>36);
    const heading=el('h1','',title || 'Подборка товаров');
    const navigation=el('div','marketing-banner-collection-nav');
    const groupTabs=el('div','marketing-banner-collection-chips');
    const childTabs=el('div','marketing-banner-collection-chips');
    const categoryTitle=el('h2','marketing-banner-category-title');
    const grid=el('div','shop-products-grid');
    navigation.append(groupTabs,categoryTitle,childTabs);root.append(heading,navigation,grid);
    let generation=0,disposed=false,activeGroup=groups.find(group=>Number(group.id)===Number(initialGroupId)) || groups[0],activeChild=null;
    const chip=(label,active,select)=>{const node=el('button','chip'+(active?' is-active':''),label);node.type='button';node.onclick=select;return node;};
    async function show(group,child=null) {
      activeGroup=group;activeChild=child;categoryTitle.textContent=group.title;
      const request=++generation;
      groupTabs.hidden=groups.length<2;
      groupTabs.replaceChildren(...groups.map(item=>chip(item.title,item===group,()=>{void show(item);} )));
      const children=group.children || [];
      childTabs.hidden=!children.length;
      childTabs.replaceChildren(...(children.length?[chip('Все',!child,()=>{void show(group);}),...children.map(item=>chip(item.title,item===child,()=>{void show(group,item);}))]:[]));
      grid.replaceChildren(el('p','muted','Загрузка товаров…'));
      try {
        const ids=child?[child.id]:[...(group.includeDirect===false?[]:[group.id]),...children.map(item=>item.id)];
        const products=await loadProducts(ids);
        if(disposed || request!==generation)return;
        grid.replaceChildren(...products.map(product=>renderProduct(product,()=>{
          Promise.resolve(onOpenProduct(product,{initialGroupId:activeGroup.id,initialChildId:activeChild?.id,initialScrollTop:root.scrollTop})).catch(error=>{console.error(error);grid.prepend(el('p','marketing-banner-error','Не удалось открыть товар'));});
        })));
        if(!products.length)grid.append(el('p','muted','В подборке пока нет товаров'));
      } catch(error) {
        if(disposed || request!==generation)return;
        console.error(error);grid.replaceChildren(el('p','marketing-banner-error','Не удалось загрузить товары'));
      }
    }
    root.dispose=()=>{disposed=true;generation++;};
    root.ready=show(activeGroup,(activeGroup.children || []).find(child=>Number(child.id)===Number(initialChildId)) || null).then(()=>{if(!disposed)root.scrollTop=initialScrollTop;});
    return root;
  }
  function applyBonusDesign(root, design = {}) {
    const d = design || {};
    const opacity = Math.round((d.balance_opacity ?? 100)*2.55).toString(16).padStart(2,'0');
    root.classList.toggle('bonus-hide-title',d.show_title === false);
    const background = d.show_background !== false;
    root.classList.toggle('bonus-has-cover-photo', background && !!d.image_url);
    root.style.setProperty('--bonus-cover',background && d.image_url ? 'url('+JSON.stringify(d.image_url)+')' : 'none');
    root.style.setProperty('--bonus-bg',background ? d.background_color || '#ffe7d2' : 'var(--color-surface,#fff)');
    root.style.setProperty('--bonus-cashback',(d.cashback_color || '#ffffff')+Math.round((d.cashback_opacity ?? 90)*255/100).toString(16).padStart(2,'0'));
    root.style.setProperty('--bonus-cashback-ink',d.cashback_text_color || '#171b28');
    root.style.setProperty('--bonus-heading',d.title_color || '#171b28');
    root.style.setProperty('--bonus-balance',(d.balance_color || '#ed6500')+opacity);
    root.style.setProperty('--bonus-ink',d.balance_text_color || '#ffffff');
  }

  function referralIcon(key) {
    if (key === 'max') return '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" style="vertical-align:middle"><path fill="#4966ef" fill-rule="evenodd" d="M12 1a11 11 0 1 1-5.8 20.3L2 22l.7-4.1A11 11 0 0 1 12 1Zm0 5a6 6 0 1 1-3.1 11.1l-2.2.5.4-2.2A6 6 0 0 1 12 6Z"/></svg>';
    return key === 'telegram' ? '<i class="fab fa-telegram" style="color:#229ed9" aria-hidden="true"></i>' : '<i class="fas fa-globe" aria-hidden="true"></i>';
  }

  const joinDefaults=Object.freeze({
    background_color:'#ffffff',title_color:'#171b28',description_color:'#505866',
    button_color:'#ff7518',button_text_color:'#ffffff',button_text:'Вступить в программу'
  });

  function openBonusModal(options, html) {
    document.querySelectorAll(".shop-bonus-program-modal-overlay").forEach(node=>node.remove());
    const overlay = document.createElement("div");
    overlay.className = "shop-bonus-program-modal-overlay";
    if (html) overlay.innerHTML = html;
    else {
      const {level={}, modalKey, title, description, fromLevel, totalRewardBonusAmount, detailsHtml, gift} = options;
      const up = modalKey === 'level-up';
      const reward = up ? Number(totalRewardBonusAmount || 0) : 0;
      const percent = value => Number(value || 0).toLocaleString('ru-RU')+'%';
      const metrics = [
        ['Кешбэк',percent(level.cashback_percent ?? level.cashbackPercent)],
        ['Списание',percent(level.redeem_percent ?? level.redeemPercent)]
      ];
      const favorite = level.favorite_categories_bonus_percent ?? level.favoriteCategoriesBonusPercent;
      if (favorite>0 && (level.favorite_categories_limit ?? level.favoriteCategoriesLimit)>0)
        metrics.push(['Любимые категории','+'+percent(favorite)]);
      overlay.innerHTML=`
        <div class="shop-bonus-program-modal bonus-change" role="dialog" aria-modal="true" aria-label="${escape(title)}">
          <button type="button" class="bonus-change-close" aria-label="Закрыть"><i class="fas fa-xmark"></i></button>
          <div class="bonus-change-panel">
            <div class="bonus-change-content">
              ${gift?`
                <strong class="bonus-gift-amount">+${options.formatGift?options.formatGift(gift.gift_amount):Number(gift.gift_amount).toLocaleString('ru-RU')+' Б'}</strong>
                <div>Бонусы начислены</div>
                <strong class="bonus-change-title">${escape(gift.title)}</strong>
                ${gift.description?'<p>'+escape(gift.description)+'</p>':''}
                ${gift.expiry?'<p>Действуют до '+escape(gift.expiry)+'</p>':gift.lifetime_days?'<p>Срок действия — '+escape(String(gift.lifetime_days))+' дн.</p>':''}
              `:`
              <strong class="bonus-change-title">${escape(title)}</strong>
              <div class="bonus-change-path">${escape(fromLevel.title)} <i class="fas fa-arrow-${up?'up':'down'}"></i> <b>${escape(level.title)}</b></div>
              ${description?'<p>'+escape(description)+'</p>':''}
              <div class="bonus-change-stats">${metrics.map(([label,value])=>'<div><b>'+value+'</b>'+label+'</div>').join('')}</div>
              ${reward>0?'<div class="bonus-change-reward"><i class="fas fa-gift"></i> Бонусы за повышение <b>+'+reward.toLocaleString('ru-RU')+'</b></div>':''}
              ${detailsHtml || ''}`}
            </div>
            <div class="bonus-change-error" role="alert"></div>
            <button type="button" class="shop-bonus-program-modal-confirm">${gift?'Отлично':up?'Отлично!':'Понятно'}</button>
          </div>
        </div>`;
      const card=overlay.firstElementChild;
      const image=gift?gift.photo:level.image_url;
      if(image)card.style.backgroundImage='url('+JSON.stringify(image)+')';
      card.style.backgroundColor=level.main_color || level.mainColor || '#f5d4ab';
    }
    const surface = overlay.querySelector(".shop-bonus-program-modal");
    const closeBonusModal = (onClosed) => {
      const finish = () => { overlay.remove(); onClosed?.(); };
      if (!window.AppModal?.animateClose(surface, { backdrop: overlay, onFinish: finish })) finish();
    };
    const confirmBtn = overlay.querySelector(".shop-bonus-program-modal-confirm");
    const closeBtn = overlay.querySelector(".bonus-change-close");
    closeBtn?.addEventListener("click", () => confirmBtn.click());
    const cancelBtn = overlay.querySelector(".shop-bonus-program-modal-cancel");
    const detailsToggle = overlay.querySelector("[data-bonus-modal-details-toggle]");
    const detailsList = overlay.querySelector("[data-bonus-modal-details-list]");
    detailsToggle?.addEventListener("click", () => {
      const expanded = detailsToggle.getAttribute("aria-expanded") === "true";
      detailsToggle.setAttribute("aria-expanded", expanded ? "false" : "true");
      if (detailsList) detailsList.hidden = expanded;
    });
    confirmBtn?.addEventListener("click", async () => {
      if (confirmBtn.disabled) return;
      confirmBtn.disabled = true;
      try {
        if (typeof options.onConfirm === "function") {
          const shouldClose = await options.onConfirm(overlay);
          if (shouldClose === false) return;
        }
        closeBonusModal();
      } catch (error) {
        if ((!options.level && !options.gift) || !overlay.querySelector(".bonus-change-error")) throw error;
        console.error("Ошибка подтверждения уведомления", error);
        overlay.querySelector(".bonus-change-error").textContent = "Не удалось подтвердить. Попробуйте ещё раз.";
      } finally {
        if (document.body.contains(overlay) && !surface.inert) confirmBtn.disabled = false;
      }
    });
    cancelBtn?.addEventListener("click", () => {
      closeBonusModal(options.onCancel);
    });
    document.body.appendChild(overlay);
    window.AppModal?.animateOpen(surface, { backdrop: overlay });
    closeBtn?.focus({preventScroll:true});
    return overlay;
  }

  function renderBonusCarousel(wrap, levels, selectedId, onSelect) {
    wrap.innerHTML = `
      <div class="shop-bonus-cards-carousel">
        <div class="bonus-level-caption" data-level-title></div>
        ${levels.length>1?'<div class="bonus-level-dots" aria-hidden="true">'+levels.map(()=>'<span></span>').join('')+'</div>':''}
        <button class="shop-bonus-cards-carousel__arrow shop-bonus-cards-carousel__arrow--prev" type="button" aria-label="Предыдущий уровень">
          <i class="fas fa-chevron-left" aria-hidden="true"></i>
        </button>
        <div class="shop-bonus-cards-carousel__track" data-bonus-cards-track>
          ${levels.map((level) => `
            <div class="shop-bonus-cards-carousel__slide">
              ${level.image_url ? `<img loading="lazy" src="${escape(level.image_url)}" alt="${escape(level.title)}">` : `<strong>${escape(level.title)}</strong>`}
            </div>
          `).join("")}
        </div>
        <button class="shop-bonus-cards-carousel__arrow shop-bonus-cards-carousel__arrow--next" type="button" aria-label="Следующий уровень">
          <i class="fas fa-chevron-right" aria-hidden="true"></i>
        </button>
      </div>
      <div class="bonus-level-details">
        <div class="bonus-level-metrics" data-level-metrics></div>
        <div class="bonus-level-terms"></div>
        <div class="shop-bonus-cards-conditions-host" data-bonus-cards-conditions-host></div>
      </div>
    `;

    const track = wrap.querySelector("[data-bonus-cards-track]");
    const initialLevelId = Number(wrap.dataset.selectedLevel || selectedId || 0);
    const initialIndex = initialLevelId > 0
      ? Math.max(0, levels.findIndex((level) => Number(level?.id || 0) === initialLevelId))
      : 0;
    let activeIndex = initialIndex;
    let scrollTimer = null;
    const getActiveIndex = () => {
      if (!track) return 0;
      const slides = Array.from(track.querySelectorAll(".shop-bonus-cards-carousel__slide"));
      if (!slides.length) return 0;
      const trackRect = track.getBoundingClientRect();
      const center = trackRect.left + trackRect.width / 2;
      let bestIndex = 0;
      let bestDistance = Infinity;
      slides.forEach((slide, index) => {
        const rect = slide.getBoundingClientRect();
        const slideCenter = rect.left + rect.width / 2;
        const distance = Math.abs(slideCenter - center);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      });
      return bestIndex;
    };
    const syncActiveAdvantages = () => {
      if (!track.isConnected) return;
      const nextIndex = getActiveIndex();
      if (nextIndex === activeIndex) return;
      activeIndex = nextIndex;
      onSelect(activeIndex);
    };
    const scrollToStep = (direction) => {
      if (!track) return;
      const firstSlide = track.querySelector(".shop-bonus-cards-carousel__slide");
      const step = firstSlide ? firstSlide.getBoundingClientRect().width : track.clientWidth;
      track.scrollBy({
        left: direction * Math.max(1, step),
        behavior: document.body?.classList.contains("page-kso") ? "auto" : "smooth",
      });
    };
    const scrollToIndex = (index) => {
      if (!track) return;
      const slides = Array.from(track.querySelectorAll(".shop-bonus-cards-carousel__slide"));
      const slide = slides[Math.max(0, Math.min(slides.length - 1, Number(index || 0)))];
      if (!slide) return;
      const left = slide.offsetLeft - Math.max(0, (track.clientWidth - slide.clientWidth) / 2);
      track.scrollTo({ left: Math.max(0, left), behavior: "auto" });
    };
    wrap.querySelector(".shop-bonus-cards-carousel__arrow--prev")?.addEventListener("click", () => scrollToStep(-1));
    wrap.querySelector(".shop-bonus-cards-carousel__arrow--next")?.addEventListener("click", () => scrollToStep(1));
    track?.addEventListener("scroll", () => {
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(syncActiveAdvantages, 90);
    }, { passive: true });
    requestAnimationFrame(() => scrollToIndex(activeIndex));
    onSelect(activeIndex);
  }

  function showBonusLevel(wrap, level, index, current, formatShopBonusPercent){
    wrap.querySelectorAll('.bonus-level-dots span').forEach((dot,i)=>dot.classList.toggle('active',i===index));
    const caption = wrap.querySelector('[data-level-title]');
    caption.textContent = current ? 'Твой '+level.title : level.title;
    caption.classList.toggle('is-current',!!current);
    const metrics = [
      ['bolt',formatShopBonusPercent(level.cashback_percent ?? level.cashbackPercent),'Кэшбек баллами'],
      ['percent',formatShopBonusPercent(level.redeem_percent ?? level.redeemPercent),'Списание бонусами'],
      ['heart',Number(level.favorite_categories_limit ?? level.favoriteCategoriesLimit ?? 0),'Любимые категории',Number(level.favorite_categories_bonus_percent ?? level.favoriteCategoriesBonusPercent ?? 0)]
    ];
    wrap.querySelector('[data-level-metrics]').innerHTML = metrics.map(([icon,value,label,rate]) =>
      `<div><strong>${escape(String(value))}<i class="fas fa-${icon}" aria-hidden="true"></i></strong>${label}${rate > 0 ? '<small>+'+formatShopBonusPercent(rate)+'</small>' : ''}</div>`
    ).join('');
    const duration=(value,unit)=>new Intl.NumberFormat('ru-RU',{style:'unit',unit:unit.slice(0,-1),unitDisplay:'long'}).format(value);
    const delay=level.activation_delay_value ?? level.activationDelayValue;
    const delayUnit=level.activation_delay_unit ?? level.activationDelayUnit;
    const lifetime=level.lifetime_value ?? level.lifetimeValue;
    const unit=level.lifetime_unit ?? level.lifetimeUnit;
    const terms=wrap.querySelector('.bonus-level-terms');
    const activation=delay>0 && ['hours','days'].includes(delayUnit)?'Через '+duration(delay,delayUnit):'Сразу';
    const expires=lifetime>0 && ['hours','days','months'].includes(unit)?duration(lifetime,unit):'Бессрочно';
    terms.innerHTML='<div>Активация бонусов <b>'+activation+'</b></div><div>Срок действия бонусов <b>'+expires+'</b></div>';
  }

  function createBonusJoinPage({setting={},design,levels,points,rubles,onConfirm,onLevels}){
    const page=document.createElement('div');
    page.className='bonus-join-page';
    const d={...joinDefaults,...design};
    for(const key of Object.keys(joinDefaults)){
      if(key.endsWith('_color'))page.style.setProperty('--join-'+key,d[key]);
    }
    const number=value=>Number(value || 0).toLocaleString('ru-RU');
    const rows=levels.filter(item=>(item.access_type ?? item.accessType)!=='paid');
    const level=rows.find(item=>(item.access_type ?? item.accessType)==='join') || rows[0] || {};
    const reward=level.reward_bonus_amount ?? level.rewardBonusAmount;
    const cashback=item=>item.cashback_percent ?? item.cashbackPercent;
    const redeem=item=>item.redeem_percent ?? item.redeemPercent;
    const image=setting.image_url || setting.imageUrl;
    const rate=points>0 && rubles>0?rubles/points:0;
    const price=value=>value.toLocaleString('ru-RU',{minimumFractionDigits:Number.isInteger(value)?0:2,maximumFractionDigits:6})+' ₽';
    const title=(setting.title || '').trim() || 'Присоединение к программе';
    function requirements(item){
      if((item.access_type ?? item.accessType)!=='conditions')return '';
      const targets=[
        ['Сумма заказов',item.requirement_amount ?? item.requirementAmount,' ₽'],
        ['Заказы',item.requirement_orders ?? item.requirementOrders],
        ['Приглашённые друзья',item.requirement_referrals ?? item.requirementReferrals],
        ['Начислено бонусов',item.requirement_bonus_accrued ?? item.requirementBonusAccrued],
        ['Списано бонусов',item.requirement_bonus_redeemed ?? item.requirementBonusRedeemed]
      ].filter(([,amount])=>amount>0);
      if(!targets.length)return '';
      const count=Math.min(targets.length,Math.max(1,Number(item.requirement_match_count ?? item.requirementMatchCount ?? 1)));
      const period=item.requirement_period_days ?? item.requirementPeriodDays;
      return '<b>Условия перехода</b><br>Выполните '+count+' из '+targets.length+(period>0?' за '+number(period)+' дн.':'')+
        targets.map(([label,amount,unit=''])=>'<br>'+label+' · '+number(amount)+unit).join('');
    }
    const stats=[
      d.show_cashback!==false && cashback(level)>0 && ['Кешбэк',number(cashback(level))+'%'],
      d.show_redeem!==false && redeem(level)>0 && ['Оплата бонусами','до '+number(redeem(level))+'%']
    ].filter(Boolean);
    page.innerHTML=`
      ${image?'<img class="bonus-join-photo" alt="">':''}
      ${onLevels?'':'<div class="bonus-join-header"><span>'+escape(title)+'</span></div>'}
      <div class="bonus-join-scroll">
        <div class="bonus-join-cover"></div>
        <section class="bonus-join-sheet">
          <div class="bonus-join-info">
          <h2>${escape(title)}</h2>
          ${setting.description?'<p>'+escape(setting.description)+'</p>':''}
          ${d.show_reward!==false && reward>0?`<div class="bonus-join-gift"><i class="fas fa-gift"></i> Бонусы за вступление <b>+${number(reward)}</b></div>`:''}
          ${stats.length?`<div class="bonus-join-stats">${stats.map(([title,value])=>`<div><b>${value}</b>${title}</div>`).join('')}</div>`:''}
          ${rate?'<div class="bonus-join-rate">Стоимость бонуса <b>1 бонус = '+price(rate)+'</b></div>':''}
          ${d.show_levels!==false && rows.length?'<button class="bonus-join-levels" type="button">Уровни программы <i class="fas fa-chevron-right"></i></button>':''}
          </div>
        </section>
      </div>
      <div class="bonus-join-footer">
        <button type="button" class="bonus-join-action" ${onConfirm?'':'disabled'}>${escape(d.button_text.trim() || joinDefaults.button_text)}</button>
      </div>`;
    if(image)page.querySelector('img').src=image;
    const header=page.querySelector('.bonus-join-header');
    const scroll=page.querySelector('.bonus-join-scroll');
    const heading=scroll.querySelector('h2');
    const open=page.querySelector('.bonus-join-levels');
    let navigate;
    page.setNavigationHandler=handler=>{navigate=handler;};
    const getHeader=()=>header || page.closest('#appModal,#shopBonusProgramPage')?.querySelector('.app-modal-header,.shop-bonus-program-page-header');
    scroll.onscroll=()=>syncPromoHeader(getHeader(),null,heading);
    page.onscroll=scroll.onscroll;
    if(open)open.onclick=()=>{
      const wrap=document.createElement('div');
      wrap.className='shop-bonus-level-list bonus-join-viewer';
      if(onLevels){
        onLevels(wrap);
      }else{
        page.append(wrap);
        page.classList.add('viewing-levels');
        header.firstChild.textContent='Уровни программы';
        navigate?.(()=>{
          wrap.remove();
          page.classList.remove('viewing-levels');
          header.firstChild.textContent=title;
          scroll.onscroll();
          navigate(null);
          open.focus({preventScroll:true});
        });
      }
      renderBonusCarousel(wrap,rows,level.id,index=>{
        const selected=rows[index];
        showBonusLevel(wrap,selected,index,false,value=>number(value)+'%');
        const host=wrap.querySelector('[data-bonus-cards-conditions-host]');
        host.innerHTML=requirements(selected);
        host.hidden=!host.innerHTML;
      });
      const marker=wrap.querySelector('.bonus-level-metrics');
      wrap.onscroll=()=>syncPromoHeader(header || wrap.closest('#appModal,#shopBonusProgramPage')?.querySelector('.app-modal-header,.shop-bonus-program-page-header'),null,marker);
      wrap.onscroll();
    };
    if(onConfirm)page.querySelector('.bonus-join-action').onclick=onConfirm;
    return page;
  }

  window.SharedMarketingBanner=Object.freeze({storyDescription,createRewardContent,renderRewardTicket,rewardSteps,openBonusModal,renderBonusCarousel,showBonusLevel,joinDefaults,createBonusJoinPage,referralIcon,applyBonusDesign,promoScratchHtml,ScratchPromoCode,createActionButton,createSubscriptionContent,createContent,actionFor,buildPromoContent,syncPromoHeader,bindPromoSheetEntrance,bindPromoScroll,openStoryReply,createCollectionContent,resolveCategoryGroups,formatCount,syncEngagement,createEngagement});
})(window);
