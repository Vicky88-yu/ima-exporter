const local = ts => new Date(ts+28800000).toISOString().slice(0,16).replace('T',' ');
const escape = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const mdTitle = s => escape(s).replace(/[!"#$%'()*+,./:;=?@[\\\]^_`{|}~-]/g,'\\$&');
function literal(text) {
  const fence = '`'.repeat((text.match(/`{3,}/g) || []).reduce((n,run)=>Math.max(n,run.length+1),3));
  return fence+'\n'+text+'\n'+fence;
}

function dateRange(start,end) {
  const includeYear=start.slice(0,4)!==end.slice(0,4);
  const label=day=>{
    const [year,month,date]=day.split('-');
    return (includeYear?year+'年':'')+Number(month)+'月'+Number(date)+'日';
  };
  return start===end?label(start):label(start)+'到'+label(end);
}

export function render(rows,options) {
  const html = options.format === 'html';
  const groups = new Map();
  const selected = rows.map(r => {
    if(!Number.isSafeInteger(r.ts) || r.ts<1e12 || r.ts>=1e13 || typeof r.q!=='string' || typeof r.a!=='string') throw Error();
    const time=local(r.ts);
    return {...r,day:time.slice(0,10),hm:time.slice(11)};
  }).filter(r=>(!options.from || r.day>=options.from) && (!options.to || r.day<=options.to))
    .sort((a,b)=>b.ts-a.ts).slice(0, options.limit || rows.length);
  if(!selected.length) return null;
  const start=options.from || selected[selected.length-1].day;
  const end=options.to || selected[0].day;
  const filename=dateRange(start,end)+(html?'.html':'.md');
  if(options.sort==='asc') selected.reverse();
  let missing=0;
  selected.forEach((r,i)=>{
    if(!r.a.trim()) missing++;
    if(!groups.has(r.day)) groups.set(r.day,[]);
    const title = Array.from(r.q.replace(/\s+/g,' ').trim());
    const label=title.slice(0,64).join('')+(title.length>64?'…':'');
    groups.get(r.day).push({...r,id:'qa-'+(i+1),label:r.hm+'　'+(label || '无文字提问')});
  });
  const info=selected.length+' 条问答 · '+groups.size+' 个提问日 · 北京时间 · '+missing+' 条缺少回答正文';
  const table=[],toc=[],body=[];
  for(const [day,items] of groups) {
    const heading=day+'　'+items.length+' 条';
    table.push(html?'<tr><td>'+day+'</td><td>'+items.length+'</td></tr>':'| '+day+' | '+items.length+' |');
    toc.push(html?'<h3>'+heading+'</h3>':'\n### '+heading+'\n');
    body.push(html?'<h3>'+heading+'</h3>':'### '+heading);
    for(const r of items) {
      const q=r.q.trim()?r.q:'（无文本提问）',a=r.a.trim()?r.a:'（未取得回答正文）';
      if(html) {
        toc.push('<div><a href="#'+r.id+'">'+escape(r.label)+'</a></div>');
        body.push('<article id="'+r.id+'"><h4>'+r.day+' '+r.hm+' · 问</h4><pre>'+escape(q)+'</pre><h4>答</h4><pre>'+escape(a)+'</pre><a href="#index">返回目录 ↑</a></article>');
      } else {
        toc.push('- ['+mdTitle(r.label)+'](#'+r.id+')');
        body.push('<a id="'+r.id+'"></a>\n\n#### '+r.day+' '+r.hm+' · 问\n\n'+literal(q)+'\n\n**答**\n\n'+literal(a));
      }
    }
  }
  const data=html?[
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">',
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>ima 对话归档</title>',
    '<style>body{max-width:780px;margin:4vh auto;padding:20px;font:16px/1.8 system-ui;color:#20362f;overflow-wrap:anywhere}a,h4{color:#12624f}pre{font:inherit;white-space:pre-wrap}td,th{padding:5px 22px 5px 0;text-align:left}article{border-top:1px solid #ccdcd6;padding:15px 0}</style>',
    '<h1>ima 对话归档</h1><p>'+info+'</p><h2>日期总表</h2><table><tr><th>日期</th><th>条数</th></tr>',
    ...table,'</table><h2 id="index">问题目录</h2>',...toc,'<h2>问答正文</h2>',...body,'</html>'
  ].join('\n'):['# ima 对话归档',info,'## 日期总表','| 日期 | 条数 |\n| --- | ---: |\n'+table.join('\n'),'## 问题目录',toc.join('\n'),'## 问答正文',...body].join('\n\n');
  return {data,filename,count:selected.length,missing};
}
