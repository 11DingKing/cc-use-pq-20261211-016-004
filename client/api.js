export class Remote extends Error {
  constructor(reply,problem) {
    super(problem.message);
    this.code=problem.code;
    this.status=reply.status;
    this.facts=problem.facts;
  }
}

export async function query(path,options) {
  const response=await fetch('/api/'+path,options);
  const data=await response.json();
  if (!response.ok) throw new Remote(response,data);
  return data;
}

export function post(path,key,body) {
  return query(path,{
    method:'POST',headers:{'content-type':'application/json','x-operation':key},
    body:JSON.stringify(body),
  });
}

export function act(group,operation,key,body) {
  return post('group/'+group+'/'+operation,key,body);
}
