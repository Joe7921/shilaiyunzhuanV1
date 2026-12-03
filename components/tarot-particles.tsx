'use client';

import { useEffect, useRef, type RefObject } from 'react';
import type { TarotPhase } from '@/lib/tarot-ritual-state';

export type TarotSparkPulse = { key: number; x: number; y: number };
type Point = { x:number; y:number };
type Particle = Point & {
  from:Point; to?:Point; control?:Point; trail:Point[];
  vx:number; vy:number; age:number; life:number; size:number; color:string; star:boolean;
};
const colors = ['#e2a039','#bd7831','#7ca5cd','#ab81bd','#f5cd71'];

/** A local particle layer follows real card/orb positions; it never drives ritual state. */
export default function TarotParticles({ root, host, phase, revealed, pulse }: {
  root:RefObject<HTMLElement|null>; host:RefObject<HTMLDivElement|null>;
  phase:TarotPhase; revealed:number; pulse:TarotSparkPulse|null;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const snapshot = useRef({phase,revealed,pulse});
  useEffect(() => { snapshot.current = {phase,revealed,pulse}; },[phase,revealed,pulse]);
  useEffect(() => {
    const surface = canvas.current;
    const scene = root.current;
    if (!surface || !scene) return;
    const container = scene;
    const context = surface.getContext('2d');
    if (!context) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const particles:Particle[] = [];
    let width = 0, height = 0, frame = 0, last = 0, emitted = 0;
    let lastPhase:TarotPhase|undefined, lastReveal = 0, lastPulse = -1;
    const random = (min:number,max:number) => min + Math.random()*(max-min);
    const local = (element:Element|undefined|null):Point => {
      const bounds = element?.getBoundingClientRect(), base = container.getBoundingClientRect();
      return bounds ? {x:bounds.left-base.left+bounds.width/2,y:bounds.top-base.top+bounds.height/2}
        : {x:width*.5,y:height*.23};
    };
    const orb = () => local(host.current?.querySelector('.diviner-orb'));
    function add(from:Point,to?:Point,star=false) {
      if (particles.length > 170) particles.shift();
      const angle = random(0,Math.PI*2), speed = random(45,150);
      particles.push({...from,from,trail:[{...from}],to,
        ...(to ? {control:{x:(from.x+to.x)/2+random(-45,45),y:(from.y+to.y)/2-random(25,75)}} : {}),
        vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed,age:0,life:to ? random(650,1050):random(550,1100),
        size:star ? random(4,7):random(2,4),color:colors[Math.floor(random(0,colors.length))],star});
    }
    function burst(point:Point,count=36) {
      for (let i=0;i<count;i++) add(point,undefined,i%4===0);
    }
    function paths(inward:boolean) {
      const center=orb();
      const nodes=container.querySelectorAll('[data-tarot-pick]:not([data-selected=true]), .tr-hero-slot');
      if (!nodes.length) return;
      nodes.forEach((node,index) => {
        if (index>24) return;
        const target=local(node.closest('.tr-deck-slot') || node);
        for(let j=0;j<2;j++) add(inward ? target:center,inward ? center:target,j===0);
      });
    }
    function size() {
      const bounds=container.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio || 1,2);
      width=bounds.width;height=bounds.height;
      surface!.width=Math.ceil(width*dpr);surface!.height=Math.ceil(height*dpr);
      context!.setTransform(dpr,0,0,dpr,0,0);
    }
    function draw(now:number) {
      const dt=Math.min(now-last || 16,40);last=now;
      context!.clearRect(0,0,width,height);
      if (motion.matches || document.hidden) { particles.length=0; frame=requestAnimationFrame(draw);return; }
      const current=snapshot.current;
      if (current.phase!==lastPhase) {
        lastPhase=current.phase;emitted=0;
        if (current.phase==='dealing') {burst(orb(),52);paths(false);}
        if (current.phase==='collecting'||current.phase==='returning') paths(true);
        if (current.phase==='presenting') burst({x:width*.5,y:height*.45},34);
      }
      if (current.pulse && current.pulse.key!==lastPulse) {
        lastPulse=current.pulse.key;
        const bounds=container.getBoundingClientRect();
        burst({x:current.pulse.x-bounds.left,y:current.pulse.y-bounds.top},40);
      }
      if (current.revealed>lastReveal) {
        const target=container.querySelectorAll('.tr-hero-slot')[current.revealed-1];
        burst(local(target),44);lastReveal=current.revealed;
      }
      const casting=['shuffling','dealing','collecting','returning'].includes(current.phase);
      emitted+=dt;
      if (casting && emitted>55) {
        emitted=0;const center=orb(),angle=random(0,Math.PI*2),radius=random(36,90);
        const edge={x:center.x+Math.cos(angle)*radius,y:center.y+Math.sin(angle)*radius};
        const inward=current.phase!=='dealing';
        for(let i=0;i<3;i++) add(inward?edge:center,inward?center:edge,i===0);
      }
      for(let i=particles.length-1;i>=0;i--) {
        const p=particles[i];p.age+=dt;
        const t=p.age/p.life;
        if(t>=1){particles.splice(i,1);continue;}
        p.trail.push({x:p.x,y:p.y});if(p.trail.length>5)p.trail.shift();
        if(p.to && p.control){const a=1-t;p.x=a*a*p.from.x+2*a*t*p.control.x+t*t*p.to.x;p.y=a*a*p.from.y+2*a*t*p.control.y+t*t*p.to.y;}
        else {p.x+=p.vx*dt/1000;p.y+=p.vy*dt/1000;p.vy+=dt*.03;}
        const alpha=Math.min(1,t*8)*(1-t);
        context!.globalAlpha=alpha;context!.strokeStyle=p.color;context!.fillStyle=p.color;
        context!.lineWidth=p.star?1.8:1.2;
        context!.beginPath();context!.moveTo(p.trail[0].x,p.trail[0].y);
        p.trail.slice(1).forEach(point=>context!.lineTo(point.x,point.y));context!.lineTo(p.x,p.y);context!.stroke();
        context!.beginPath();
        if(p.star){const s=p.size*(1-t*.4);context!.moveTo(p.x,p.y-s);context!.lineTo(p.x+s*.28,p.y-s*.28);context!.lineTo(p.x+s,p.y);context!.lineTo(p.x+s*.28,p.y+s*.28);context!.lineTo(p.x,p.y+s);context!.lineTo(p.x-s*.28,p.y+s*.28);context!.lineTo(p.x-s,p.y);context!.lineTo(p.x-s*.28,p.y-s*.28);context!.closePath();}
        else context!.arc(p.x,p.y,p.size,0,Math.PI*2);
        context!.fill();
      }
      context!.globalAlpha=1;surface!.dataset.particleCount=String(particles.length);
      frame=requestAnimationFrame(draw);
    }
    size();const observer=new ResizeObserver(size);observer.observe(container);frame=requestAnimationFrame(draw);
    return () => {cancelAnimationFrame(frame);observer.disconnect();};
  },[root,host]);
  return <canvas ref={canvas} className="tr-particle-canvas" aria-hidden="true" data-particle-engine="canvas"/>;
}
