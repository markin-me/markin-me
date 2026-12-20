(function(root,factory){
  'use strict';
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.ShopBonusAccrual=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function calculate({lines=[],cashbackPercent=0}={}){
    const eligible=lines.filter(line=>Number(line.is_gift_reward||0)!==1);
    const base=Math.max(0,Number(cashbackPercent)||0);
    return Math.floor(Math.max(0,eligible.reduce((sum,line)=>sum+Math.max(0,Number(line.line_total)||0)
      *(base+Math.max(0,Number(line.favorite_percent)||0))/100,0)));
  }
  function rewardAmount(lines,step){
    if(!step)return 0;
    const cents=lines.reduce((sum,item)=>Number(item.is_gift_reward)===1?sum:
      sum+Math.round(Math.max(0,Number(item.line_total)||0)*100),0);
    return Math.min(step.limit ?? Infinity,Math.floor(cents*Number(step.percent)/10000+1e-9));
  }
  function withReward(base,lines,reward){
    const amount=rewardAmount(lines,reward?.steps[reward.index]);
    return {amount,total:amount && !reward.stackable ? amount : base+amount};
  }
  return {calculate,rewardAmount,withReward};
});
