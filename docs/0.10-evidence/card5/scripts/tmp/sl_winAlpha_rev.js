(()=>{const r=document.querySelector("input[data-rk=\x27@winAlpha\x27]"); r.value="75"; r.dispatchEvent(new Event("input",{bubbles:true})); return JSON.stringify({reverted:r.value});})()
