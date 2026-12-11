export function el(tag,attrs,...content) {
  const node=document.createElement(tag);
  for (const [name,value] of Object.entries(attrs)) {
    if (value !== false && value !== undefined) node.setAttribute(name,value===true?'':value);
  }
  node.append(...content);
  return node;
}

export const p=(text,attrs={})=>el('p',attrs,text);
export const h=(n,text,attrs={})=>el('h'+n,attrs,text);
export const panel=(...children)=>el('div',{class:'card'},...children);
export const actions=(...children)=>el('div',{class:'actions'},...children);
export const option=(value,label)=>el('option',{value},label);
export const states={draft:'待准备',reserved:'已锁定备料',teaching:'正在演示',finished:'已结课'};

export function button(caption,click,attrs={}) {
  const node=el('button',{type:'button',...attrs},caption);
  node.addEventListener('click',click);
  return node;
}

export function form(submit,...controls) {
  const node=el('form',{},...controls);
  node.addEventListener('submit',async event=>{
    event.preventDefault();
    const trigger=node.querySelector('[type="submit"]');
    trigger.disabled=true;
    try {await submit(new FormData(node));}
    finally {trigger.disabled=false;}
  });
  return node;
}

export function grams(n) {
  return n+' g';
}
