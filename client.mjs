{
    const url = new URL(document.location.href);
    if (url.searchParams && url.searchParams.has("sizer")) {
        const btn = document.createElement("button");
        document.body.appendChild(btn);
        while (true) {
            btn.innerText = `${window.innerWidth}x${window.innerHeight}`;
            const p = new Promise(res => {
                btn.onclick = () => { res(true); };
            });
            const t = new Promise(res => setTimeout(() => res(false), 30));
            const r = await Promise.race([p, t]);
            if (r)
                break;
        }
    }
}
await import("./generator.mjs");
await import("./runner.mjs");
export {};
