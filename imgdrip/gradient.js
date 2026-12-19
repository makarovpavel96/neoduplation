'use strict';

// Shared by background previews and full-size exports. All inputs are snapshots.
function renderGradient({w, h, points, angle, soft, saturation, warp, grain, phaseX, phaseY}) {
  const pixels = new ImageData(w, h);
  const scale = Math.max(w, h);
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  const radius = .075 + .18 * soft / 100;
  const denominator = 2 * radius * radius;
  function bendX(x,y){
    return x+warp*.19*Math.sin(7*y+phaseX);
  }
  function bendY(bentX,y){
    return y+warp*.15*Math.sin(8*bentX+phaseY);
  }
  const fields=points.map(p=>{
    const color=p.color;
    const y=(p.y-.5)*h/scale, x=bendX((p.x-.5)*w/scale,y);
    return {color,x,y:bendY(x,y),weight:p.weight};
  });
  for(let j=0,k=0;j<h;j++){
    const y=(j+.5-h/2)/scale;
    for(let i=0;i<w;i++,k+=4){
      const x=(i+.5-w/2)/scale;
      const localY=y*cosine-x*sine;
      const bx=bendX(x*cosine+y*sine,localY), by=bendY(bx,localY);
      let sum=0,r=0,g=0,blue=0;
      for(const f of fields){
        const distance=(bx-f.x)**2+(by-f.y)**2;
        const influence=f.weight*Math.exp(-distance/denominator);
        sum+=influence;r+=influence*f.color[0];g+=influence*f.color[1];blue+=influence*f.color[2];
      }
      r/=sum;g/=sum;blue/=sum;
      const gray=.2126*r+.7152*g+.0722*blue;
      const hash=Math.imul(i+1,1597334677)^Math.imul(j+1,3812015801);
      const noise=grain*((Math.imul(hash^(hash>>>16),2246822519)>>>0)/4294967296-.5);
      pixels.data[k]=gray+noise+saturation*(r-gray);pixels.data[k+1]=gray+noise+saturation*(g-gray);
      pixels.data[k+2]=gray+noise+saturation*(blue-gray);pixels.data[k+3]=255;
    }
  }
  return pixels;
}

if (typeof document === 'undefined') {
  self.onmessage = event => {
    const pixels = renderGradient(event.data);
    self.postMessage(pixels, [pixels.data.buffer]);
  };
}
