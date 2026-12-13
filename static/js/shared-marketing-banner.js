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
  function syncPromoHeader(header,sheet) {
    if(!header)return;
    const bounds=header.getBoundingClientRect();
    const heading=sheet?.querySelector('.important-message-modal-title');
    const target=heading || sheet;
    const progress=target?Math.max(0,Math.min(1,(bounds.bottom-target.getBoundingClientRect().top)/Math.max(1,target.getBoundingClientRect().height))):0;
    const title=header.querySelector('.marketing-promo-header-title');
    if(title && heading && title.textContent!==heading.textContent)title.textContent=heading.textContent;
    header.style.setProperty('--promo-header-progress',String(progress));
  }
  function bindPromoScroll(body,modal,{autoSheet=true}={}) {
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
    let frame=0,animation=0,timer=0,interrupted=false;
    const stop=()=>{interrupted=true;clearTimeout(timer);if(animation)cancelAnimationFrame(animation);animation=0;};
    const onKey=event=>{if(['ArrowDown','ArrowUp','PageDown','PageUp','Home','End',' '].includes(event.key))stop();};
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
    updateHeight();update();
    if(autoSheet && image){
      for(const type of ['pointerdown','touchstart','wheel'])body.addEventListener(type,stop,{passive:true});
      body.addEventListener('keydown',onKey);
      timer=setTimeout(()=>{
        if(interrupted || !body.isConnected)return;
        const header=modal?.querySelector('.app-modal-header,.shop-company-chat-modal__header,.shop-details-page-header');
        const inset=header?Math.max(0,header.getBoundingClientRect().bottom-body.getBoundingClientRect().top):0;
        const start=body.scrollTop;
        const target=Math.max(0,Math.min(body.scrollHeight-body.clientHeight,start+sheet.getBoundingClientRect().top-body.getBoundingClientRect().top-inset));
        if(window.matchMedia('(prefers-reduced-motion:reduce)').matches)return;
        const started=performance.now();
        const step=now=>{
          if(interrupted || !body.isConnected)return;
          const progress=Math.min(1,(now-started)/850);
          body.scrollTop=start+(target-start)*(1-Math.pow(1-progress,3));
          animation=progress<1?requestAnimationFrame(step):0;
        };
        animation=requestAnimationFrame(step);
      },700);
    }
    return ()=>{stop();observer.disconnect();body.removeEventListener('scroll',schedule);body.removeEventListener('keydown',onKey);for(const type of ['pointerdown','touchstart','wheel'])body.removeEventListener(type,stop);if(frame)cancelAnimationFrame(frame);if(image)image.style.transform='';if(title){title.classList.remove('marketing-promo-header-title');title.textContent=previousTitle;}if(actions){actions.remove();wrapper.classList.remove('has-photo-action');}};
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
  function createContent(banner, options={}) {
    const root=el('article','marketing-banner-content');
    const cleanups=[];
    let navigationHandler=null,storyBack=null;
    const setStoryBack=callback=>{storyBack=callback;navigationHandler?.(callback);};
    root.setNavigationHandler=handler=>{navigationHandler=handler;navigationHandler?.(storyBack);};
    const execute=async action => {
      if(options.preview && options.onAction && ['product','categories'].includes(action.type))return options.onAction(action);
      if(options.preview){ const note=el('div','marketing-banner-notice','Предпросмотр: '+({link:'переход по ссылке',category:'открытие категории',categories:'открытие подборки',collection:'открытие подборки',subscription:'открытие подписки',product:'открытие товара',campaign:'открытие публикации',notification:'подписка на уведомления'}[action.type] || 'действие не выбрано'));root.append(note);setTimeout(()=>note.remove(),2500);return; }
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
      const photo=el('img','marketing-banner-story-image');photo.alt='';
      const overlay=el('div','marketing-banner-story-copy');
      const caption=el('div','marketing-banner-story-description');
      const actionHost=el('div');overlay.append(caption,actionHost);
      const previous=el('button','marketing-banner-story-zone marketing-banner-story-previous'),next=el('button','marketing-banner-story-zone marketing-banner-story-next');
      previous.type=next.type='button';previous.setAttribute('aria-label','Предыдущий слайд');next.setAttribute('aria-label','Следующий слайд');
      const exit=()=>{dispose();setStoryBack(null);if(onBack)onBack();else options.onClose?.();};
      if(onBack)setStoryBack(exit);
      {
        const back=el('button','marketing-banner-story-back');back.type='button';
        const nested=!!onBack || options.nested;
        back.innerHTML=nested?'<i class="fas fa-arrow-left" aria-hidden="true"></i>':'<i class="fas fa-xmark" aria-hidden="true"></i>';
        back.setAttribute('aria-label',nested?'Назад':'Закрыть');back.onclick=exit;viewer.append(back);
      }
      viewer.append(photo,progress,overlay,previous,next);
      const visible=items.filter(item=>item?.image_url);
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
          slides:visible.map(item=>({id:String(item.id),image_url:item.image_url,description:item.description || '',show_description:item.show_description!==false,show_shadow:item.show_shadow!==false,show_button:false,duration_seconds:item.duration_seconds || 5}))};
        try{await options.onReply({text,messageId:replyMessageId,story:snapshot});input.value='';replyMessageId=null;}
        catch(cause){console.error(cause);error.textContent='Не удалось отправить. Текст сохранён, попробуйте ещё раз.';}
        finally{replyBusy=false;input.disabled=send.disabled=false;send.innerHTML='<i class="fas fa-arrow-up" aria-hidden="true"></i>';if(!disposed)resume();}
      });
      function dispose(){disposed=true;clearTimeout(timer);progressAnimation?.cancel();pullAnimation?.cancel();document.removeEventListener('visibilitychange',visibility);}
      function move(delta){if(index+delta>=visible.length){exit();return;}index=Math.max(0,index+delta);render();}
      function schedule(){clearTimeout(timer);if(!disposed&&!paused)timer=setTimeout(()=>move(1),remaining);}
      function render(){
        const slide=visible[index];clearTimeout(timer);progressAnimation?.cancel();photo.src=slide.image_url;
        caption.textContent=slide.description || '';caption.hidden=slide.show_description===false;
        overlay.classList.toggle('has-shadow',slide.show_shadow!==false);
        progress.replaceChildren(...visible.map((_,i)=>{const bar=el('span');bar.classList.toggle('is-complete',i<index);bar.classList.toggle('is-current',i===index);return bar;}));
        actionHost.replaceChildren();
        if(slide.show_button!==false&&slide.button_text){
          const action=slide.action?.type && slide.action.type!=='none' ? slide.action : slide.event_type==='link' ? {type:'link',url:slide.event_url} : slide.event_type==='notification' ? {type:'notification',slide} : {type:'none'};
          const control=button({text:slide.button_text,color:slide.button_color,textColor:slide.button_text_color},action);
          control.addEventListener('click',()=>{if(!options.preview)options.onTrack?.(slide,'click');});
          actionHost.append(control);
        }
        remaining=Math.max(1,Number(slide.duration_seconds)||5)*1000;started=Date.now();paused=document.hidden || replyBusy || document.activeElement===input;schedule();
        const fill=el('i');progress.querySelector('.is-current').append(fill);
        progressAnimation=fill.animate([{transform:'scaleX(0)'},{transform:'scaleX(1)'}],{duration:remaining,fill:'forwards'});
        if(paused)progressAnimation.pause();
        if(!options.preview)options.onTrack?.(slide,'view');
      }
      function pause(){if(paused||disposed)return;paused=true;remaining=Math.max(0,remaining-(Date.now()-started));clearTimeout(timer);progressAnimation?.pause();}
      function resume(){if(document.hidden||replyBusy||closing||document.activeElement===input||!paused||disposed)return;paused=false;started=Date.now();schedule();progressAnimation?.play();}
      function visibility(){if(document.hidden)pause();else resume();}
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
      const frame=requestAnimationFrame(()=>{
        if(!root.isConnected)return;
        const modal=root.closest('#appModal,#shopDetailsPage,.shop-company-chat-modal');
        modal?.classList.add('marketing-promo-presentation');
        cleanups.push(bindPromoScroll(view,modal,{autoSheet:true}),()=>modal?.classList.remove('marketing-promo-presentation'));
      });
      cleanups.push(()=>cancelAnimationFrame(frame));
    }
    root.dispose=()=>{cleanups.forEach(cleanup=>cleanup());setStoryBack(null);};return root;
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
  window.SharedMarketingBanner=Object.freeze({createActionButton,createSubscriptionContent,createContent,actionFor,buildPromoContent,syncPromoHeader,bindPromoScroll,openStoryReply,createCollectionContent,resolveCategoryGroups,formatCount,syncEngagement,createEngagement});
})(window);
