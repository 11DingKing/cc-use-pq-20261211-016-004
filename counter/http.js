import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {join,extname} from 'node:path';
import {demand,Refusal} from '../workshop/rules.js';

const mimes={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8'};

function emit(response,status,type,body,headers={}) {
  response.writeHead(status,{'content-type':type,...headers});
  response.end(body);
}

function json(response,status,data) {
  return emit(response,status,'application/json; charset=utf-8',JSON.stringify(data),{'cache-control':'no-store'});
}

async function receive(request) {
  demand(request.headers['content-type']?.split(';')[0]==='application/json','media_type','请提交 JSON',415);
  let bytes=0;
  const parts=[];
  for await (const part of request) {
    bytes+=part.length;
    if (bytes<=8192) parts.push(part);
  }
  demand(bytes<=8192,'body_size','办理内容超过上限',413);
  let input;
  try { input=JSON.parse(Buffer.concat(parts).toString()); }
  catch { throw new Refusal('bad_json','无法读取提交内容',400); }
  demand(input && typeof input==='object' && !Array.isArray(input),'bad_json','需提交办理对象',400);
  return input;
}

function lookup(model,url) {
  const path=url.pathname;
  const ingredient=path.match(/^\/api\/supply\/([a-z]+)$/u);
  if(ingredient) return model.stockDetail(ingredient[1]);
  const forecast=path.match(/^\/api\/forecast\/([a-z]+)$/u);
  if(forecast) return model.forecast(forecast[1],{
    label:url.searchParams.get('label'),menu:url.searchParams.get('menu'),
    count:Number(url.searchParams.get('count')),
  });
  if (path==='/api/groups') return model.list();
  if (path==='/api/supply') return model.supply();
  if (path==='/api/records') return model.records();
  if (path==='/api/sessions') return model.sessions();
  const matches=path.match(/^\/api\/group\/([a-z]+)(?:\/(preview|materials|stages|history|record|lesson)(?:\/([a-z]+))?)?$/u);
  demand(matches,'missing','没有该查询入口',404);
  const [,id,view,step]=matches;
  demand(Boolean(step)===(view==='lesson'),'missing','需指定演示环节',404);
  if (view==='lesson') return model.explanation(id,step);
  if (view) return model[view](id);
  const {record,history,...work}=model.group(id);
  return work;
}

export function serve(model,assets) {
  return createServer(async (request,response)=>{
    response.setHeader('x-content-type-options','nosniff');
    response.setHeader('content-security-policy',"default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const url=new URL(request.url,'http://localhost');
      const path=url.pathname;
      if (request.method==='POST') {
        if (path==='/api/sessions') {
          const result=model.bind(request.headers['x-operation'],await receive(request));
          return json(response,result.reused?200:201,result);
        }
        const joint=path.match(/^\/api\/session\/([\w-]+)\/(issue|step|unbind)$/u);
        if (joint) {
          const result=model.sessionSubmit(joint[1],joint[2],request.headers['x-operation'],await receive(request));
          return json(response,result.reused?200:201,result);
        }
        const match=path.match(/^\/api\/group\/([a-z]+)\/(plan|cancel|reserve|issue|step|finish)$/u);
        demand(match,'missing','没有该办理入口',404);
        const result=model.submit(match[1],match[2],request.headers['x-operation'],await receive(request));
        return json(response,result.reused?200:201,result);
      }
      demand(request.method==='GET','bad_method','此入口只支持读取',405);
      const slip=path.match(/^\/api\/group\/([a-z]+)\/record\.txt$/u);
      if (slip) return emit(response,200,'text/plain; charset=utf-8',model.printable(slip[1]),
        {'cache-control':'no-store','content-disposition':'attachment; filename="workshop-'+slip[1]+'.txt"'});
      if (path.startsWith('/api/')) return json(response,200,lookup(model,url));
      const file=path==='/'?'index.html':path.slice(1);
      demand(/^(?:chunks\/)?[\w-]+\.(?:js|css|html)$/u.test(file),'missing','没有该资源',404);
      const body=await readFile(join(assets,file)).catch(error=>{
        if (error.code==='ENOENT') throw new Refusal('missing','没有该资源',404);
        throw error;
      });
      emit(response,200,mimes[extname(file)],body,{'content-length':body.length,'cache-control':
        file.startsWith('chunks/')?'public, max-age=31536000, immutable':'no-cache'});
    } catch (error) {
      if (error instanceof Refusal) return json(response,error.status,{code:error.code,message:error.message,facts:error.facts});
      console.error(error);
      json(response,500,{code:'unavailable',message:'工作台暂不可用'});
    }
  });
}
