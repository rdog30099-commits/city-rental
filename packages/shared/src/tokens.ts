// Дизайн-токены. Общие для трёх приложений: экспорт значений и CSS-переменных.
export const tokens = {
  color: {
    bg: '#f3efe8', surface: '#fffdf9', text: '#161d33', muted: '#667085', primary: '#d9480f', danger: '#b42318',
    ok: '#177245', warn: '#b45309', border: '#e3ddd1', ink: '#101a33', accent: '#ffb703', soft: '#fbe9df',
  },
  space: { xs: '4px', sm: '8px', md: '16px', lg: '24px', xl: '40px' },
  radius: { md: '12px', lg: '18px', pill: '999px' },
  font: { base: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif' },
} as const;

export function cssVariables(): string {
  const lines: string[] = [];
  for (const [group, vals] of Object.entries(tokens))
    for (const [k, v] of Object.entries(vals)) lines.push(`  --${group}-${k}: ${v};`);
  return `:root {\n${lines.join('\n')}\n}`;
}

export const baseCss = `${cssVariables()}
:root{--shadow:0 1px 2px rgba(16,26,51,.06),0 8px 24px -12px rgba(16,26,51,.18);color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--color-bg:#0e1424;--color-surface:#171f36;--color-text:#eef0f6;--color-muted:#9aa4bd;--color-border:#2a3453;--color-soft:#2b2231;--color-primary:#ff7a3d;--color-ink:#0a1020;--shadow:0 1px 2px rgba(0,0,0,.4),0 8px 24px -12px rgba(0,0,0,.6)}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:var(--font-base);font-size:16px;line-height:1.55;background:var(--color-bg);color:var(--color-text);
  background-image:radial-gradient(900px 380px at 100% -80px,color-mix(in srgb,var(--color-accent) 22%,transparent),transparent 70%);background-repeat:no-repeat;min-height:100vh}
h1{font-size:clamp(1.6rem,1.2rem + 2vw,2.4rem);line-height:1.15;letter-spacing:-.02em;margin:.2em 0 .5em}
h2{font-size:1.25rem;letter-spacing:-.01em;margin:1.2em 0 .5em}
a{color:var(--color-primary)}
:focus-visible{outline:3px solid var(--color-accent);outline-offset:2px;border-radius:6px}

nav.global{position:sticky;top:0;z-index:10;display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:10px var(--space-md);
  background:var(--color-ink);box-shadow:0 6px 20px -10px rgba(0,0,0,.5)}
nav.global a{color:#d9deea;text-decoration:none;padding:7px 14px;border-radius:var(--radius-pill);font-size:.95rem;font-weight:500;transition:background .15s,color .15s}
nav.global a:hover{background:rgba(255,255,255,.1);color:#fff}
nav.global a[aria-current=page]{background:var(--color-accent);color:#101a33;font-weight:700}
nav.global a.brand{display:inline-flex;align-items:center;gap:9px;color:#fff;font-weight:800;letter-spacing:-.01em;padding-left:4px;margin-right:8px}
nav.global a.brand:hover{background:none}
nav.global a.brand::before{content:"";width:22px;height:22px;border-radius:7px;background:conic-gradient(from 210deg,var(--color-accent),var(--color-primary),var(--color-accent));box-shadow:inset 0 0 0 5px var(--color-ink),0 0 0 2px var(--color-accent)}
#nav-user{margin-left:auto;display:flex;align-items:center;gap:10px;color:#fff;font-size:.9rem}
#nav-user button{background:rgba(255,255,255,.12);color:#fff;padding:6px 14px;font-size:.85rem}
#nav-user button:hover{background:rgba(255,255,255,.22)}
#update-banner{display:flex;align-items:center;gap:12px;padding:10px var(--space-md);background:var(--color-accent);color:#101a33;font-weight:600}
#update-banner[hidden]{display:none}
#update-banner button{background:#101a33;color:#fff;padding:5px 14px}

main,#root>section,#root>article{max-width:1000px;margin:0 auto;padding:var(--space-lg) var(--space-md) var(--space-xl)}
#root>section,#root>article{display:block}

.card,li.card,article.card{background:var(--color-surface);border:1px solid var(--color-border);border-radius:var(--radius-lg);padding:var(--space-md) 18px;margin-bottom:12px;box-shadow:var(--shadow)}
ul{padding-left:1.2em}
ul[style*="list-style: none"],ul[style*="list-style:none"]{padding:0}
li.card{list-style:none;display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;transition:transform .15s,box-shadow .15s}
li.card input[type=number]{margin-left:auto}
.statusbar{max-width:1000px;margin:0 auto;padding:10px var(--space-md) 0;display:flex;align-items:center;justify-content:flex-end;gap:12px;color:var(--color-muted);font-size:.88rem}
.statusbar button{padding:5px 14px;font-size:.85rem;background:transparent;color:var(--color-text);border:1.5px solid var(--color-border);box-shadow:none}
li.card:hover{transform:translateY(-2px)}
.muted{color:var(--color-muted);font-size:.92rem}
.err{color:var(--color-danger);font-weight:600}
.ok{color:var(--color-ok);font-weight:600}
.warn{color:var(--color-warn);font-weight:600}
.row{display:flex;flex-wrap:wrap;gap:var(--space-sm);align-items:center}

label{display:inline-flex;flex-direction:column;gap:5px;font-size:.88rem;font-weight:600;color:var(--color-muted);margin:0 14px 10px 0}
input,select,textarea{font:inherit;font-weight:400;color:var(--color-text);background:var(--color-surface);padding:10px 12px;border:1.5px solid var(--color-border);border-radius:var(--radius-md);min-width:0;transition:border-color .15s,box-shadow .15s}
input:hover,select:hover,textarea:hover{border-color:color-mix(in srgb,var(--color-primary) 50%,var(--color-border))}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--color-primary);box-shadow:0 0 0 4px color-mix(in srgb,var(--color-primary) 22%,transparent)}
input[type=number]{width:96px}
textarea{width:min(100%,480px);min-height:84px}

button,.btn{font:inherit;font-weight:600;background:var(--color-primary);color:#fff;border:0;border-radius:var(--radius-md);padding:10px 18px;cursor:pointer;transition:filter .15s,transform .05s,box-shadow .15s;box-shadow:0 6px 16px -8px var(--color-primary)}
button:hover{filter:brightness(1.08)}
button:active{transform:translateY(1px)}
button:disabled{opacity:.45;cursor:not-allowed;box-shadow:none;filter:none}
button.secondary,button[data-variant=secondary]{background:transparent;color:var(--color-text);border:1.5px solid var(--color-border);box-shadow:none}

table{width:100%;border-collapse:separate;border-spacing:0;background:var(--color-surface);border:1px solid var(--color-border);border-radius:var(--radius-md);overflow:hidden;margin:10px 0 16px}
th,td{text-align:left;padding:10px 14px;border-bottom:1px solid var(--color-border)}
th{font-size:.78rem;text-transform:uppercase;letter-spacing:.06em;color:var(--color-muted);background:color-mix(in srgb,var(--color-border) 35%,transparent)}
tr:last-child td{border-bottom:0}

[data-testid=status],.status{display:inline-block;padding:3px 12px;border-radius:var(--radius-pill);background:var(--color-soft);color:var(--color-primary);font-weight:700;font-size:.9rem}
[data-testid=availability]{display:inline-block;padding:4px 14px;border-radius:var(--radius-pill);background:color-mix(in srgb,var(--color-ok) 14%,transparent);color:var(--color-ok);font-weight:700}
.shift-summary{display:flex;flex-wrap:wrap;gap:12px;padding:var(--space-md);border-radius:var(--radius-lg);background:linear-gradient(135deg,var(--color-ink),#243b6b);color:#fff;box-shadow:var(--shadow)}

.fatal{white-space:pre-wrap;word-break:break-word;margin:16px auto;max-width:1000px;padding:14px 16px;border-radius:var(--radius-md);background:#3b0d0d;color:#ffd7d7;font:13px/1.5 ui-monospace,Consolas,monospace}
.card[role=status],header.card{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px}
#root>.card,#root>header.card,#root>form.card{max-width:1000px;margin:14px auto}
header.card a,.card[role=status] a{font-weight:600}
.hero{padding:var(--space-lg) 0 var(--space-md)}
.hero p{max-width:56ch;color:var(--color-muted);font-size:1.1rem}
.cabinets{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;margin-top:var(--space-lg)}
.cabinet{display:flex;flex-direction:column;gap:6px;padding:20px;border-radius:var(--radius-lg);background:var(--color-surface);border:1px solid var(--color-border);box-shadow:var(--shadow);text-decoration:none;color:inherit;position:relative;overflow:hidden;transition:transform .15s,box-shadow .15s}
.cabinet:hover{transform:translateY(-3px)}
.cabinet::after{content:"";position:absolute;inset:auto -30px -30px auto;width:110px;height:110px;border-radius:50%;background:var(--tint,var(--color-soft));opacity:.6}
.cabinet b{font-size:1.15rem;position:relative;z-index:1}
.cabinet span{color:var(--color-muted);position:relative;z-index:1}
.cabinet em{font-style:normal;font-size:.8rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--color-primary);position:relative;z-index:1}

@media (prefers-color-scheme:dark){.cabinet::after{opacity:.13}}
@media (max-width:640px){
  nav.global a{padding:6px 10px;font-size:.88rem}#nav-user{width:100%;margin-left:0;justify-content:space-between}
  main,#root>section,#root>article{padding:var(--space-md) 14px 32px}
  input[type=datetime-local],select{width:100%}label{display:flex;margin-right:0}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}`;
