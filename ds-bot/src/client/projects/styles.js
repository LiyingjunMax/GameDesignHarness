// Fork (feat/project-scope), phase 3: styles for the project area. Reuses the
// native section classes (bt-sec-*) for the look of headers.
export const PROJECTS_CSS = `
.bt-prj-area{display:flex;flex-direction:column;gap:2px;margin-top:10px;padding-top:8px;border-top:1px solid var(--bt-line-2)}
.bt-prj-area-empty{border-top:0;margin-top:4px;padding-top:0}
.bt-prj-area-rail{border-top:0;margin-top:4px;padding-top:0}
.bt-prj-area-head{display:flex;align-items:center;justify-content:space-between;padding:0 8px 2px 10px}
.bt-prj-area-title{font-size:11px;font-weight:600;letter-spacing:.04em;color:var(--bt-ink-3);text-transform:uppercase}
.bt-prj-area-acts{display:flex;gap:2px}
.bt-prj-act{border:0;background:transparent;color:var(--bt-ink-2);cursor:pointer;border-radius:6px;min-width:22px;height:22px;font-size:14px;line-height:22px;padding:0 4px}
.bt-prj-act:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-prj-new{border:0;background:transparent;color:var(--bt-ink-3);cursor:pointer;text-align:left;padding:4px 10px;border-radius:8px;font-size:12px}
.bt-prj-new:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-prj-block{display:flex;flex-direction:column}
.bt-prj-head-wrap .bt-prj-head{flex:1;min-width:0;cursor:pointer}
.bt-prj-head-wrap>.bt-prj-act{position:absolute;right:6px;opacity:0}
.bt-prj-head-wrap:hover>.bt-prj-act,.bt-prj-head-wrap:focus-within>.bt-prj-act{opacity:1}
.bt-prj-chev{display:inline-block;transition:transform .14s ease;font-size:14px}
.bt-prj-chev[data-open=true]{transform:rotate(90deg)}
.bt-prj-folder{color:var(--bt-ink-3);font-size:11px}
.bt-prj-body{display:flex;flex-direction:column;gap:3px;padding-left:10px}
.bt-prj-empty{font-size:12px;color:var(--bt-ink-3);padding:2px 8px 6px}
.bt-prj-chief{position:relative}
.bt-prj-chief>*:first-child{padding-right:72px}.bt-prj-badge{position:absolute;right:6px;top:5px;font-size:10px;line-height:14px;padding:0 5px;border-radius:6px;color:var(--bt-accent);background:color-mix(in srgb,var(--bt-accent) 12%,transparent);pointer-events:none}
.bt-prj-pill{background:var(--bt-accent)}
.bt-prj-dialog{width:min(520px,92vw)}
.bt-prj-form{display:flex;flex-direction:column;gap:10px;padding:18px;color:var(--bt-ink)}
.bt-prj-form h3,.bt-prj-form h4{margin:0;font-size:14px}
.bt-prj-input{height:32px;border:1px solid var(--bt-line-2);border-radius:8px;padding:0 10px;background:transparent;color:inherit;font:inherit}
.bt-prj-actions{display:flex;justify-content:flex-end;gap:8px}
.bt-prj-form button{border:1px solid var(--bt-line-2);background:transparent;color:inherit;border-radius:8px;padding:4px 10px;cursor:pointer;font:inherit;font-size:12px}
.bt-prj-form button:disabled{opacity:.45;cursor:default}
.bt-prj-form button.bt-prj-primary{background:var(--bt-accent);color:var(--bt-bg, Canvas);border-color:transparent}
.bt-prj-form .bt-prj-danger{color:var(--bt-danger)}
.bt-prj-error{color:var(--bt-danger);font-size:12px}
.bt-prj-hint{color:var(--bt-ink-3);font-size:12px}
.bt-prj-plist,.bt-prj-mlist{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px;max-height:240px;overflow:auto}
.bt-prj-prow,.bt-prj-mrow{display:flex;align-items:center;gap:6px}
.bt-prj-prow[data-active=true] .bt-prj-pname{font-weight:600}
.bt-prj-pname,.bt-prj-mname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
.bt-prj-mrow select{max-width:150px;font:inherit;font-size:12px}
`
