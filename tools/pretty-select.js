/* ================================================================
 * Pretty Select v1 (v5.3.4 内增补)
 * 把页面内所有 <select> 换成自绘下拉（解决浏览器原生弹出菜单
 * 无法样式化/暗黑模式违和的问题）。原 select 保留但视觉隐藏，
 * 所有既有读写逻辑（.value 赋取值）零改动兼容。
 * ================================================================ */
'use strict';
(function(){
  const PVS = 'pvs';
  function build(sel){
    if(sel.dataset[PVS]) return;           // 防重复
    sel.dataset[PVS] = '1';
    sel.classList.add('pvs-src');          // 视觉隐藏（仍可被 JS 读写、表单语义仍在）
    const wrap = document.createElement('div');
    wrap.className = 'pvs-wrap';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pvs-btn';
    btn.setAttribute('aria-haspopup','listbox');
    const txt = document.createElement('span');
    txt.className = 'pvs-txt';
    btn.appendChild(txt);
    const list = document.createElement('div');
    list.className = 'pvs-list';
    list.setAttribute('role','listbox');
    wrap.appendChild(btn); wrap.appendChild(list);
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);

    function options(){ return [...sel.options]; }
    function label(){ const o = sel.options[sel.selectedIndex]; return o ? o.textContent : ''; }
    function refresh(){ txt.textContent = label(); }
    function renderList(){
      list.innerHTML = '';
      options().forEach(o => {
        const it = document.createElement('div');
        it.className = 'pvs-item' + (o.selected ? ' on':'') + (o.disabled ? ' dis':'');
        it.setAttribute('role','option');
        it.textContent = o.textContent;
        if(!o.disabled) it.addEventListener('click', () => {
          sel.value = o.value;
          sel.dispatchEvent(new Event('change', {bubbles:true}));
          close(); refresh();
        });
        list.appendChild(it);
      });
    }
    let open = false;
    function show(){ renderList(); list.classList.add('on'); btn.classList.add('on'); open = true; }
    function close(){ list.classList.remove('on'); btn.classList.remove('on'); open = false; }
    btn.addEventListener('click', e => { e.stopPropagation(); open ? close() : show(); });
    /* 键盘可达性 */
    btn.addEventListener('keydown', e => {
      if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); open ? close() : show(); }
      if(e.key === 'Escape' && open){ e.stopPropagation(); close(); }
    });
    /* 外部点击收起 */
    document.addEventListener('click', e => { if(open && !wrap.contains(e.target)) close(); });
    /* 原select变化时同步（含 JS 赋值 .value 后手动调用的场景） */
    sel.addEventListener('change', refresh);
    const mo = new MutationObserver(refresh);
    mo.observe(sel, {attributes:true, attributeFilter:['value']});
    /* MutationObserver 不监听 selectedIndex，用轻量轮询兜底 */
    setInterval(refresh, 800);
    refresh();
  }
  function scan(root){
    (root || document).querySelectorAll('select').forEach(build);
  }
  /* 初始 + 动态生成（apiVoiceSel 等）的监听 */
  document.addEventListener('DOMContentLoaded', () => scan());
  if(document.readyState !== 'loading') scan();
  const bodyMo = new MutationObserver(muts => {
    muts.forEach(m => m.addedNodes.forEach(n => {
      if(n.nodeType === 1){
        if(n.tagName === 'SELECT') build(n);
        else if(n.querySelectorAll) n.querySelectorAll('select').forEach(build);
      }
    }));
  });
  bodyMo.observe(document.body, {childList:true, subtree:true});
})();
