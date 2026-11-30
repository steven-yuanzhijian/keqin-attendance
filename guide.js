'use strict';
if(location.protocol==='file:'){
  const path=decodeURIComponent(new URL('.',location.href).pathname).replace(/^\/([A-Za-z]:)/,'$1').replace(/\//g,'\\').replace(/\\$/,'');
  document.getElementById('install-folder').textContent=path;
}
document.getElementById('copy-folder').addEventListener('click',async event=>{try{await navigator.clipboard.writeText(document.getElementById('install-folder').textContent);event.target.textContent='已复制';}catch{event.target.textContent='请选中上方路径手动复制';}});
