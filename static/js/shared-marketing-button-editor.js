(function(window){
  'use strict';
  const escape=value=>String(value ?? '').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const actions=[['none','Не выбрано'],['link','Внешняя ссылка'],['product','Товар / комбо'],['categories','Подборка товаров'],['subscription','Открыть подписку']];
  function mount(root,options){
    root.__marketingButtonEditor?.destroy();
    const controller=new AbortController(),signal=controller.signal;
    const editable=()=>options.editable!==false;
    function position(){
      const popup=root.querySelector('[data-marketing-button-popover]'),trigger=root.querySelector('[data-marketing-button-settings]');
      if(!popup || popup.classList.contains('hidden') || !trigger)return;
      const bounds=trigger.getBoundingClientRect(),panel=root.getBoundingClientRect(),viewport=window.visualViewport;
      const left=viewport?.offsetLeft || 0,top=viewport?.offsetTop || 0,right=left+(viewport?.width || innerWidth),bottom=top+(viewport?.height || innerHeight);
      const minLeft=Math.max(left+8,panel.left),maxRight=Math.min(right-8,panel.right);
      popup.style.width=Math.max(0,Math.min(240,maxRight-minLeft))+'px';popup.style.maxHeight=Math.max(0,bottom-top-16)+'px';
      const size=popup.getBoundingClientRect();popup.style.left=Math.max(minLeft,Math.min(bounds.right-size.width,maxRight-size.width))+'px';
      popup.style.top=Math.max(top+8,Math.min(bounds.bottom+8+size.height<=bottom?bounds.bottom+8:bounds.top-size.height-8,bottom-size.height-8))+'px';
    }
    function appearance(){
      const button=options.getButton(),preview=root.querySelector('[data-marketing-button-preview]');
      if(preview){preview.style.background=button.color || '#ff6b00';preview.style.color=button.textColor || '#ffffff';}
    }
    function change(button,structural=false){options.onChange(button);if(structural)render();else appearance();}
    function render(){
      const button=options.getButton() || {},action=button.action || {type:'none'},disabled=editable()?'':' disabled',catalog=options.catalog===true;
      root.innerHTML=`${catalog?'':`<label class="switch"><input class="switch-input" type="checkbox" data-marketing-button-field="enabled"${button.enabled?' checked':''}${disabled}><span class="switch-ui"></span><span>Показывать кнопку</span></label>
        <div class="banner-title-input-wrap banner-button-editor${button.enabled?'':' hidden'}"><span class="marketing-banner-button" data-marketing-button-preview><span role="textbox" aria-label="Текст кнопки" contenteditable="${editable()?'plaintext-only':'false'}" data-marketing-button-field="text">${escape(button.text || 'Подробнее')}</span></span>
        <button class="banner-title-more-btn" type="button" data-marketing-button-settings aria-label="Настройки кнопки"${disabled}><i class="fas fa-ellipsis-h"></i></button>
        <div class="banner-title-popover hidden" data-marketing-button-popover>${[['textColor','Цвет текста','#ffffff'],['color','Цвет кнопки','#ff6b00']].map(([key,label,value])=>`<label class="banner-title-color-row"><span class="banner-title-color-label">${label}</span><input class="banner-title-color-input" type="color" data-marketing-button-field="${key}" value="${escape(button[key] || value)}"${disabled}></label>`).join('')}</div></div>`}
        ${catalog || button.enabled?`<div class="banner-catalog-event-row"><label class="field-label">Событие кнопки<select class="control" data-marketing-action-type${disabled}>${(action.type==='collection'?[...actions,['collection','Выбранные товары']]:options.allowBonus?[...actions,['bonus','Открыть бонусную карту']]:actions).filter(([type])=>!catalog || ['product','categories'].includes(type)).map(([type,label])=>`<option value="${type}"${action.type===type?' selected':''}>${label}</option>`).join('')}</select></label>${['product','categories','collection'].includes(action.type)?`<button class="btn btn-icon acc-add banner-catalog-add" type="button" data-marketing-button-picker title="Выбрать" aria-label="Выбрать"${disabled}><i class="fas fa-plus"></i></button>`:''}</div>
        ${action.type==='link'?`<input class="banner-title-input" type="url" placeholder="https://" data-marketing-action-url value="${escape(action.url || '')}"${disabled}>`:''}
        ${['product','categories','collection'].includes(action.type)?`<div class="banner-catalog-targets"${action.type==='product'?' data-combo-block-products':''}>${action.type==='product'?action.id?`<div data-banner-product="${Number(action.id)}"><div data-banner-product-row>Загрузка…</div></div>`:'<div class="empty-hint">Нажмите «+», чтобы выбрать товар / комбо.</div>':''}</div>`:''}`:''}`;
      options.syncSelects?.(root);appearance();
      if((catalog || button.enabled) && ['product','categories','collection'].includes(action.type))options.renderTargets?.(root,button,editable());
    }
    root.addEventListener('input',event=>{
      if(!editable())return;
      const field=event.target.dataset.marketingButtonField;
      if(['text','color','textColor'].includes(field))change({...options.getButton(),[field]:field==='text'?event.target.textContent.slice(0,120):event.target.value});
      if(event.target.hasAttribute('data-marketing-action-url'))change({...options.getButton(),action:{...options.getButton().action,url:event.target.value}});
    },{signal});
    root.addEventListener('change',event=>{
      if(!editable())return;
      if(event.target.dataset.marketingButtonField==='enabled')change({...options.getButton(),enabled:event.target.checked},true);
      if(event.target.hasAttribute('data-marketing-action-type'))change({...options.getButton(),action:{type:event.target.value}},true);
    },{signal});
    root.addEventListener('keydown',event=>{if(event.target.dataset.marketingButtonField==='text' && event.key==='Enter'){event.preventDefault();event.target.blur();}},{signal});
    root.addEventListener('click',event=>{
      if(!editable())return;
      if(event.target.closest('[data-marketing-button-preview]')){root.querySelector('[contenteditable]')?.focus();return;}
      if(event.target.closest('[data-marketing-button-settings]')){root.querySelector('[data-marketing-button-popover]').classList.toggle('hidden');position();return;}
      if(event.target.closest('[data-marketing-button-picker],[data-option-open-product]')){void options.onPick?.();return;}
      const remove=event.target.closest('[data-banner-target-remove],[data-banner-category-remove-root],[data-banner-category-remove-child]');
      if(remove){event.preventDefault();event.stopPropagation();options.onRemove?.(remove);render();}
    },{signal});
    document.addEventListener('click',event=>{if(!root.contains(event.target))root.querySelector('[data-marketing-button-popover]')?.classList.add('hidden');},{signal});
    window.addEventListener('resize',position,{signal});window.visualViewport?.addEventListener('resize',position,{signal});document.addEventListener('scroll',position,{signal,capture:true});
    const api={render,destroy(){controller.abort();if(root.__marketingButtonEditor===api)delete root.__marketingButtonEditor;}};
    root.__marketingButtonEditor=api;render();return api;
  }
  window.SharedMarketingButtonEditor=Object.freeze({mount});
})(window);
