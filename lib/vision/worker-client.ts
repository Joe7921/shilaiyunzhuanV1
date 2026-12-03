export type Category={index:number;label:string;score:number};

let worker:Worker|undefined;
let active=false;
let idle:ReturnType<typeof setTimeout>|undefined;

function release(){
  worker?.terminate();
  worker=undefined;
}
export async function predict(canvas:HTMLCanvasElement,signal?:AbortSignal):Promise<Category[]>{
  signal?.throwIfAborted();
  if(active)throw Error('上一张照片正在识别。');
  active=true;
  clearTimeout(idle);
  try{
    const ctx=canvas.getContext('2d');
    if(!ctx)throw Error('无法读取图像。');
    const rgba=ctx.getImageData(0,0,192,192).data;
    const rgb=new Uint8Array(192*192*3);
    for(let i=0,j=0;i<rgba.length;i+=4){
      rgb[j++]=rgba[i];rgb[j++]=rgba[i+1];rgb[j++]=rgba[i+2];
    }
    const engine=worker??=new Worker('/vision/aiy-v1/classifier-worker.js');
    return await new Promise<Category[]>((resolve,reject)=>{
      function clean() {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
        engine.onerror=null;
        engine.onmessage=null;
      }
      function fail() { clean(); release(); reject(Error('设备上的识别引擎未能运行。')); }
      function abort() { clean(); release(); reject(signal?.reason); }
      const timeout=setTimeout(fail,120000);
      signal?.addEventListener('abort',abort,{once:true});
      engine.onerror=fail;
      engine.onmessage=({data})=>{
        if(!Array.isArray(data?.ranks)){fail();return;}
        clean();
        resolve(data.ranks);
      };
      try { engine.postMessage(rgb,[rgb.buffer]); } catch { fail(); }
    });
  }finally{active=false;idle=setTimeout(release,45000);}
}
