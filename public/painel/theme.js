// Tema escolhido (Sistema / Claro / Escuro) aplicado antes de pintar a tela: sem piscar.
// Arquivo separado (e não <script> inline) para a CSP do painel poder bloquear todo script inline.
try{var p=localStorage.getItem("maisbike:theme"),d=p==="dark"||(p!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.theme=d?"dark":"light";document.querySelector('meta[name=theme-color]').content=d?"#121212":"#ffffff"}catch(e){}
