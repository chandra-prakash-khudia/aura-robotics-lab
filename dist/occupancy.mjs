// Known-pose inverse sensor model. This is occupancy mapping, not SLAM.
export function createOccupancy(cols, rows, cell) {
  if (!Number.isInteger(cols)||!Number.isInteger(rows)||cols<=0||rows<=0||
      !Number.isFinite(cell)||cell<=0) throw new RangeError('Invalid grid dimensions');
  return {cols,rows,cell,values:new Int8Array(cols*rows).fill(-1),
    logOdds:new Float64Array(cols*rows)};
}
export function integrateScan(grid,pose,rays,width,height) {
  const {cols,rows,cell,logOdds,values}=grid,{x,y}=pose;
  const inside=(a,b)=>a>=0&&b>=0&&a<width&&b<height;
  if (![x,y,width,height].every(Number.isFinite)||!inside(x,y)||
      width>cols*cell+1e-9||height>rows*cell+1e-9||!Array.isArray(rays))
    throw new RangeError('Invalid scan geometry');
  const free=new Set(),hit=new Set(),EPS=1e-10;
  for (const ray of rays) {
    if(!ray||!Number.isFinite(ray.angle)||!Number.isFinite(ray.dist)||
       ray.dist<=0||typeof ray.hit!=='boolean') continue;
    let dx=Math.cos(ray.angle),dy=Math.sin(ray.angle);
    if(Math.abs(dx)<EPS) dx=0;if(Math.abs(dy)<EPS)dy=0;
    const endX=x+dx*ray.dist,endY=y+dy*ray.dist;
    const endIndex=ray.hit&&inside(endX,endY)?
      Math.floor(endY/cell)*cols+Math.floor(endX/cell):-1;
    if(endIndex>=0&&endIndex<values.length) hit.add(endIndex);
    let col=Math.floor(x/cell),row=Math.floor(y/cell),t=0;
    const sx=Math.sign(dx),sy=Math.sign(dy);
    let tx=sx?((col+(sx>0?1:0))*cell-x)/dx:Infinity;
    let ty=sy?((row+(sy>0?1:0))*cell-y)/dy:Infinity;
    const dtx=sx?cell/Math.abs(dx):Infinity,dty=sy?cell/Math.abs(dy):Infinity;
    const exitX=sx>0?(width-x)/dx:sx<0?-x/dx:Infinity;
    const exitY=sy>0?(height-y)/dy:sy<0?-y/dy:Infinity;
    const limit=Math.min(ray.dist,exitX,exitY);
    while(col>=0&&col<cols&&row>=0&&row<rows&&t<limit) {
      const next=Math.min(tx,ty,limit),index=row*cols+col;
      if(next-t>EPS&&index!==endIndex)free.add(index);
      if(next>=limit-EPS)break;
      if(Math.abs(tx-ty)<=EPS){col+=sx;row+=sy;tx+=dtx;ty+=dty;}
      else if(tx<ty){col+=sx;tx+=dtx;}else{row+=sy;ty+=dty;}
      t=next;
    }
  }
  const update=(i,increment)=>{
    const l=logOdds[i]=Math.max(-4,Math.min(4,logOdds[i]+increment));
    values[i]=l>=.62?1:l<=-.62?0:-1;
  };
  for(const i of free)if(!hit.has(i))update(i,-.40);
  for(const i of hit)update(i,.85);
  return grid;
}
