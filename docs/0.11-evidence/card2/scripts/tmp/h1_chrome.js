(()=>{
  const r=window.sunmoon.chrome.sync({on:true,posMode:'display',prompt:{text:'乙宿主浮层专属提示',sub:'ONLY-H1',kind:'warn'},hint:1,statFull:false,sbtnShow:false,sbtnSize:0,sbtnAlpha:0,sbtnPos:'br',name:'H1',mode:'test',time:'0:00',fps:0,lat:0,mergeOn:false,privOn:false,statFields:{},hideCursor:false});
  return JSON.stringify({sent:true, ret:r===undefined?'undefined':r});
})()
