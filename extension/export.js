import {choices,collect} from './collect.js';
import {render} from './format.js';
const $ = id => document.getElementById(id);
const tabId = Number(location.hash.slice(1));
history.replaceState(null,'',location.pathname);
const messages = {
  history:'网页未返回可用的历史记录，未保存。',
  fresh:'当前库已打开。请确认原网页没有未发送的内容，再点击刷新导出。',
  site:'请在 ima 网页版登录，打开知识库后重新点击扩展图标。',
  target:'无法唯一确认知识库。请刷新原网页，展开知识库列表后重试。',
  scope:'无法核实会话范围。当前仅支持一个问答会话，未保存。',
  busy:'请求过于频繁，请稍等后重试。未保存。',
  timeout:'网页请求超时，未保存。请稍后重试。',
  denied:'网页没有授权读取，请在原网页核对登录及访问权限。未保存。',
  network:'网页请求中断或连接失败，未保存。',
  format:'网页返回的数据格式无法识别，未保存。',
  api:'问答分页接口未返回可用记录，未保存。',
  interrupted:'与原网页的连接已断开。请保留一个导出页，回到知识库重新点击扩展图标。未保存。',
  incomplete:'分页未完整结束，未保存。请稍后重试。',
  date:'记录时间无法识别，未保存。',
  changed:'导出期间记录发生变化，请重试。',
  empty:'未取得问答记录，未保存。',
  download:'下载中断或被取消，请检查浏览器下载记录。'
};
function say(text,error=false){
  $('status').textContent=text;
  $('status').className=error?'error':'';
}
let docId;
function inject(func,args,world) {
  return chrome.scripting.executeScript({
    target:docId?{tabId,documentIds:[docId]}:{tabId,frameIds:[0]},world,func,args
  });
}
async function init() {
  try {
    if(!tabId) throw Error();
    const [page]=await inject(choices,[],'ISOLATED');
    if(!page?.result || !page.documentId) throw Error();
    docId=page.documentId;
    const {names,current}=page.result;
    const unique=names.filter(n=>n && names.indexOf(n)===names.lastIndexOf(n));
    if(!unique.length) return say(messages.target,true);
    $('kb').add(new Option('请选择知识库',''));
    for(const n of unique) $('kb').add(new Option(n,n));
    $('kb').value=unique.includes(current)?current:'';
    $('controls').disabled=false;
    say('日期和条数留空可整理全部记录。先筛日期，再取最近几条。');
  } catch {say(messages.site,true);}
}

async function download(file,ext) {
  const url=URL.createObjectURL(new Blob([file.data],{type:ext==='html'?'text/html;charset=utf-8':'text/markdown;charset=utf-8'}));
  try {
    const id=await chrome.downloads.download({url,filename:file.filename,conflictAction:'uniquify'});
    for(;;) {
      const [entry]=await chrome.downloads.search({id});
      if(!entry || entry.state==='interrupted') throw Error();
      if(entry.state==='complete') {
        if(!entry.exists || entry.fileSize===0) throw Error();
        return;
      }
      await new Promise(resolve=>setTimeout(resolve,300));
    }
  } finally {URL.revokeObjectURL(url);}
}

let retry=false;
async function afterRefresh(name,from,to,limit) {
  const [live]=await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},world:'ISOLATED',func:choices});
  if (!live?.result || live.result.current!==name || live.result.names.filter(n=>n===name).length!==1) return [{result:{error:'target'}}];
  docId=live.documentId;
  const oldId=docId;
  // activeTab is retained only for same-origin navigation.
  await chrome.tabs.reload(tabId);
  for(let i=0;i<50;i++){
    try {
      const [probe]=await chrome.scripting.executeScript({
        target:{tabId,frameIds:[0]},world:'ISOLATED',injectImmediately:true,
        func:()=>location.origin==='https://ima.qq.com' && /^\/wikis(?:\/|$)/.test(location.pathname)
      });
      if(probe?.result && probe.documentId && probe.documentId!==oldId){
        docId=probe.documentId;
        return chrome.scripting.executeScript({target:{tabId,documentIds:[docId]},
          world:'MAIN',func:collect,args:[name,from,to,limit,true],injectImmediately:true});
      }
    }catch{}
    await new Promise(resolve=>setTimeout(resolve,80));
  }
  throw Error();
}
$('kb').onchange=()=>{
  retry=false;
  $('submit').textContent='整理并导出';
  say('已更新所选知识库。');
};
$('form').addEventListener('submit',async e=>{
  e.preventDefault();
  const opts={from:$('from').value,to:$('to').value,sort:$('sort').value,limit:Number($('limit').value),format:$('format').value};
  if(opts.from && opts.to && opts.from>opts.to) return say('开始日期应早于或等于结束日期。',true);
  $('controls').disabled=true;
  try {
    await navigator.locks.request('ima-export-'+tabId,{ifAvailable:true},async lock=>{
    if (!lock) return say('此知识库网页正由另一个导出页读取，请等它完成。未刷新原网页。',true);
    say('正在核对知识库并分页读取，请保留两个标签页…');
    const name=$('kb').value;
    const [page]=retry ? await afterRefresh(name,opts.from,opts.to,opts.limit) : await inject(collect,[name,opts.from,opts.to,opts.limit],'MAIN');
    const result=page?.result;
    if(!Array.isArray(result?.rows)) {
      const reason=result?.error;
      if (reason==='fresh') {
        $('submit').textContent='刷新原网页并导出';
        if(retry) return say('未收到当前知识库的历史请求，未保存。',true);
        retry=true;
        return say(messages.fresh);
      }
      return say(Object.hasOwn(messages,reason)?messages[reason]:messages.api,true);
    }
    const file=render(result.rows,opts);
    if(!file) return say('范围内没有匹配的问答，未生成文件。');
    say('已整理 '+file.count+' 条，正在确认下载结果…');
    try {
      await download(file,opts.format);
      say('下载完成，共 '+file.count+' 条问答。'+(file.missing?file.missing+' 条缺少回答正文。':''));
    } catch {say(messages.download,true);}
  });
  } catch {say(messages.interrupted,true);}
  finally {$('controls').disabled=false;}
});
$('week').onclick=()=>{
  const today = Date.now()+8*3600000;
  $('from').value=new Date(today-6*86400000).toISOString().slice(0,10);
  $('to').value=new Date(today).toISOString().slice(0,10);
};
init();
