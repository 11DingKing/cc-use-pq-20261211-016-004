import {resolve} from 'node:path';
import {counter} from './book.js';
import {serve} from './http.js';

const version=process.env.PREP_BUILD ?? 'split';
if (!['single','split'].includes(version)) throw new Error('不支持该构建');
const model=counter(process.env.PREP_DB ?? 'workshop.sqlite');
const app=serve(model,resolve('dist',version));
app.listen(Number(process.env.PORT ?? 8080),'127.0.0.1',()=>{
  console.log('中餐工坊备料台 http://127.0.0.1:'+app.address().port);
});
for (const signal of ['SIGTERM','SIGINT']) process.once(signal,()=>app.close(()=>model.close()));
