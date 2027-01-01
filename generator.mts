/// SPDX-License-Identifier: ISC
/**
 * Copyright (c) 2026 Yahweasel
 *
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED “AS IS” AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
 * REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
 * AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
 * INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
 * LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
 * OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
 * PERFORMANCE OF THIS SOFTWARE.
 */

import * as sock from "./sock.mjs";
import { tools } from "./tools.mjs";
import * as ui from "./ui.mjs";

/**
 * A user's program request.
 */
export interface ProgramRequest {
    /**
     * The user's name.
     */
    user: string;

    /**
     * The user's prompt. Can be an empty string for simple loads.
     */
    prompt: string;

    /**
     * The kind of request. By default, a normal `!ai` prompt ("initial").
     */
    kind?: "initial" | "load" | "fix" | "autofix";

    /**
     * If this request is a fix request on an existing program, the existing
     * program.
     */
    program?: Program;
}

/**
 * A program.
 */
export interface Program {
    /**
     * The random ID for this program.
     */
    id: string;

    /**
     * The AI model used to generate this program.
     */
    model: string;

    /**
     * The actual program text.
     */
    program: string;

    /**
     * The AI-generated description of this program.
     */
    description: string;

    /**
     * The prompt as sent to the AI.
     */
    prompt: string;

    /**
     * The sequence of messages used to generate this program.
     */
    input: any[];

    /**
     * The environment (filesystem) as it existed when this program finished
     * generating.
     */
    env: Record<string, string>;

    /**
     * User request data, if applicable.
     */
    request?: ProgramRequest;

    /**
     * Set if this program is determined to be good (runs without crashing).
     */
    good?: boolean;

    /**
     * Set if this program has been deleted.
     */
    deleted?: boolean;

    /**
     * Set if this was a randomly generated (non-user-prompted) program.
     */
    random?: boolean;
}

const dce = document.createElement.bind(document);

export let goodGames: Program[] = [];
export let currentProgram: Program | null = null;
export const currentProgramTiming = {
    start: -1,
    end: -1
};
export let generatingProgram: Partial<Program> | null = null;
export let currentError: string | null = null;
export const inQueue: ProgramRequest[] = [];
export const outQueue: Program[] = [];

// Set to true while generating
export let busy = false;

export let inQueueChangeRes: (()=>unknown)|null = null;
let outQueueChangeRes: (()=>unknown)[] = [];

export function setCurrentProgram(to: Program) {
    currentProgram = to;
    currentError = null;
}

export function setCurrentError(to: string) {
    currentError = to;
}

export function addOutQueueChangeRes(to: ()=>unknown) {
    outQueueChangeRes.push(to);
}

export function outQueueShift() {
    if (!outQueue.length)
        return null;
    const ret = outQueue.shift();
    const res = outQueueChangeRes;
    outQueueChangeRes = [];
    for (const f of res)
        f();
    return ret;
}

function outQueuePush(program: Program) {
    if (program.request && !program.random) {
        // Make sure it goes before any non-user stuff
        let idx = 0;
        for (; idx < outQueue.length && (outQueue[idx].request && !outQueue[idx].random); idx++) {}
        outQueue.splice(idx, 0, program);

    } else {
        outQueue.push(program);

    }

    const res = outQueueChangeRes;
    outQueueChangeRes = [];
    for (const f of res)
        f();
}

// Get our saved list
try {
    goodGames = JSON.parse(localStorage.getItem("good-games")!);
} catch (ex) {}

// Get our initial list
if (!goodGames || !goodGames.length) {
    goodGames = [];
    const listPromise: Promise<any> = new Promise(res => {
        sock.event.addEventListener("list", ev => res(ev), {once: true});
    });
    sock.send(JSON.stringify({c: "list"}) + "\n");
    goodGames = (await listPromise).detail.d;
}

// Perhaps be in offline mode
let offline = false;
{
    const url = new URL(document.location.href);
    if (url.searchParams && url.searchParams.has("offline"))
        offline = true;
}

// Get our configuration
let config = null;
{
    const f = await fetch("/client-config.json");
    config = await f.json();
}

// Prepare to receive new prompts
export function inQueuePush(req: ProgramRequest) {
    for (let i = 0; i < inQueue.length;) {
        if (inQueue[i].user === req.user && inQueue[i].kind === req.kind)
            inQueue.splice(i, 1);
        else
            i++;
    }
    inQueue.push(req);
    if (inQueueChangeRes) {
        const res = inQueueChangeRes;
        inQueueChangeRes = null;
        res();
    }

}

sock.event.addEventListener("prompt", (ev: any) => {
    inQueuePush(ev.detail.prompt);
});


interface MultilineOptions {
    /**
     * Width in pixels.
     */
    w: number;

    /**
     * Font to use.
     */
    font: string;

    /**
     * Text to write.
     */
    text: string;
}

interface MultilineReady {
    /**
     * Requested width.
     */
    w: number;

    /**
     * Maximum actual width of text that will be drawn.
     */
    maxW: number;

    /**
     * Height of text to be drawn.
     */
    h: number;

    /**
     * Font to draw with.
     */
    font: string;

    /**
     * Height of each individual line.
     */
    lineH: number;

    /**
     * Lines to draw.
     */
    lines: string[];
}

// Function to prepare text to be drawn across multiple lines
function prepareMultiline(opts: MultilineOptions): MultilineReady {
    const { w, font, text } = opts;
    ctx.font = font;
    const m = ctx.measureText("M");
    const lineW = Math.max(~~(w / m.width), 16);

    let lines = text.split("\n").slice(-128);
    for (let li = 0; li < lines.length; li++) {
        let line = lines[li];
        if (line.length > lineW) {
            const newLines: string[] = [];
            while (line.length > lineW) {
                newLines.push(line.slice(0, lineW));
                line = line.slice(lineW);
            }
            newLines.push(line);
            lines.splice(li, 1, ...newLines);
        }
    }

    const maxW = Math.max(...(lines.map(x => x.length * m.width)));

    const lineH = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent;
    const h = lineH * lines.length

    return { w, maxW, h, font, lineH, lines };
}


interface DrawMultilineOpts {
    /**
     * Text to draw.
     */
    text: MultilineReady;

    /**
     * x location to draw.
     */
    x: number;

    /**
     * y location to draw.
     */
    y: number;

    /**
     * Style to fill with.
     */
    style: string;
}

// Function to draw text across multiple lines
function drawMultiline(opts: DrawMultilineOpts) {
    const { text, x, style } = opts;
    let y = opts.y;
    const { font, lineH, lines } = text;

    ctx.fillStyle = style;
    ctx.font = font;
    for (const line of lines) {
        y += lineH;
        ctx.fillText(line, x, y);
    }
}


// Create our loading canvas and put it onscreen
const loadCanvas = dce("canvas");
Object.assign(loadCanvas.style, {
    position: "fixed",
    left: "0px",
    top: "0px"
});
ui.upper.innerHTML = "";
ui.upper.appendChild(loadCanvas);
const ctx = loadCanvas.getContext("2d")!;

// These are used both by the generation display and by the generation itself
let reasoning = "";
let msgLen = 0;
let code = "";

// Display while generating
function display() {
    const w = ~~window.innerWidth;
    const h = ~~window.innerHeight;
    const col = ~~(w * 3 / 4);
    const colW = w - col;
    loadCanvas.width = w;
    loadCanvas.height = h;

    ctx.clearRect(0, 0, w, h);

    let wr = code;
    if (reasoning) {
        wr += "Thinking";
        msgLen = (msgLen + 1) % 16;
        wr += "".padEnd(msgLen, ".");
    }

    const small = `14px 'Pet Me 64', monospace`;
    const medium = `16px 'Pet Me 64', monospace`;
    const large = `18px 'Pet Me 64', monospace`;

    /* Layout of the right
     * <Currently running
     * Queue to be run
     * Currently generating
     * v
     * Generation
     * Queue to generate
     * Instructions
     */

    function userPrompt(program: Partial<Program>) {
        let ret = "";
        if (program.request) {
            ret += program.request.user +
                ` (${program.request.prompt.slice(0, 16)})`;
        }
        return ret;
    }

    // 1. Currently running
    let currentHdr = null;
    let currentText = null;
    if (currentProgram) {
        currentHdr = prepareMultiline({
            text: "Currently running:",
            font: large,
            w: colW - 20
        });
        let descr = "";
        if (currentProgram.request)
            descr = currentProgram.request.prompt;
        else
            descr = currentProgram.description;
        descr = descr.slice(0, 128);
        if (currentProgram.request)
            descr += `\n\nGenerated for: ${currentProgram.request.user}`;
        descr += `\nID: ${currentProgram.id}`;
        currentText = prepareMultiline({
            text: descr,
            font: small,
            w: colW - 20
        });
    }

    // 2. Queue to run
    let nextQueueHdr = null;
    let nextQueueText = null;
    {
        const parts = [];
        for (const program of outQueue) {
            if (program.request && !program.random) {
                parts.push(userPrompt(program));
            }
        }
        if (parts.length) {
            nextQueueHdr = prepareMultiline({
                text: "Queued to run next:",
                font: large,
                w: colW - 8
            });
            nextQueueText = prepareMultiline({
                text: parts.join("\n"),
                font: small,
                w: colW - 8
            });
        }
    }

    // 3. Currently generating
    let currentGeneratingHdr = null;
    let currentGeneratingText = null;
    let currentCodeText = null;
    if (generatingProgram) {
        currentGeneratingHdr = prepareMultiline({
            text: "Generating now:",
            font: large,
            w: colW - 8
        });
        let descr = "";
        if (generatingProgram.request)
            descr = userPrompt(generatingProgram);
        else
            descr = "A random program...";
        currentGeneratingText = prepareMultiline({
            text: descr,
            font: small,
            w: colW - 8
        });
    }
    if (wr) {
        currentCodeText = prepareMultiline({
            text: wr,
            font: small,
            w: colW - 8
        });
    }

    // 4. Queue to generate
    let generateQueueHdr = null;
    let generateQueueText = null;
    if (inQueue.length) {
        generateQueueHdr = prepareMultiline({
            text: "Queued to generate:",
            font: large,
            w: colW - 8
        });
        const parts = [];
        for (const q of inQueue) {
            let st = q.user;
            if (q.prompt)
                st += ` (${q.prompt.slice(0, 16)})`;
            parts.push(st);
        }
        generateQueueText = prepareMultiline({
            text: parts.join("\n"),
            font: small,
            w: colW - 8
        });
    }

    // 5. Instructions
    let instructionsText = null;
    {
        let instr;
        if (offline) {
            instr =
                "SlopMotion is currently\n" +
                "in offline mode.\n\n" +
                "(The creator is using\n" +
                "his AI resources for\n" +
                "something else right\n" +
                "now.)";
        } else {
            instr =
                "Use `!ai (description)`\n" +
                "to generate slop";
        }
        instructionsText = prepareMultiline({
            text: instr,
            font: medium,
            w: colW - 8
        });
    }

    let y = h - 8 - instructionsText.h;
    const mid = ~~((col + w) / 2);
    function up() {
        ctx.beginPath();
        ctx.moveTo(col, y);
        ctx.lineTo(mid, y-16);
        ctx.lineTo(w, y);
        ctx.closePath();
        ctx.fill();
    }

    // We draw the first few from bottom up, because it's easier
    ctx.fillStyle = "#111";
    ctx.fillRect(col, y, colW, h - y);
    if (!offline)
        up();
    drawMultiline({
        text: instructionsText,
        x: ~~(mid - instructionsText.maxW/2),
        y: y + 4,
        style: "#838"
    });
    y -= 16;

    if (generateQueueHdr && generateQueueText) {
        const ly = y;
        y -= 8 + generateQueueHdr.h + generateQueueText.h;
        ctx.fillStyle = "#222";
        ctx.fillRect(col, y, colW, ly - y);
        up();
        drawMultiline({
            text: generateQueueHdr,
            x: ~~(mid - generateQueueHdr.maxW/2),
            y: y + 4,
            style: "#a83"
        });
        drawMultiline({
            text: generateQueueText,
            x: col + 4,
            y: y + 4 + generateQueueHdr.h,
            style: "#a83"
        });
        y -= 16;
    }

    if (currentGeneratingHdr || currentCodeText) {
        // Start by filling in the rest of the area with the generation BG color
        ctx.fillStyle = "#333";
        ctx.fillRect(col, 0, colW, y);

        // And fill in the code before anything else, in case it's dopey
        if (currentCodeText) {
            drawMultiline({
                text: currentCodeText,
                x: col + 4,
                y: y - 4 - currentCodeText.h,
                style: "#777"
            });
        }
    }

    // Now we generate the rest from the top down
    y = 0;
    if (currentHdr && currentText) {
        const currentH = currentHdr.h + currentText.h + 8;
        ctx.clearRect(col, 0, colW, currentH);
        ctx.fillStyle = "#111";
        ctx.fillRect(col + 16, 0, colW - 16, currentH);
        ctx.beginPath();
        ctx.moveTo(col + 16, 0);
        ctx.lineTo(col, ~~(currentH/2));
        ctx.lineTo(col + 16, currentH);
        ctx.closePath();
        ctx.fill();
        drawMultiline({
            text: currentHdr,
            x: ~~(mid + 16 - currentHdr.maxW/2),
            y: 4,
            style: "#388"
        });
        y = 4 + currentHdr.h;
        drawMultiline({
            text: currentText,
            x: col + 20,
            y,
            style: "#388"
        });
        y += currentText.h + 4;
    }

    if (nextQueueHdr && nextQueueText) {
        const currentH = nextQueueHdr.h + nextQueueText.h + 8;
        ctx.clearRect(col, y, colW, currentH + 16);
        y += 16;
        ctx.fillStyle = "#222";
        ctx.fillRect(col, y, colW, currentH);
        up();
        y += 4;
        drawMultiline({
            text: nextQueueHdr,
            x: ~~(mid - nextQueueHdr.maxW/2),
            y,
            style: "#a83"
        });
        y += nextQueueHdr.h;
        drawMultiline({
            text: nextQueueText,
            x: col + 4,
            y,
            style: "#a83"
        });
        y += nextQueueText.h + 4;
    }

    if (currentGeneratingHdr && currentGeneratingText) {
        const currentH = currentGeneratingHdr.h + currentGeneratingText.h + 8;
        ctx.clearRect(col, y, colW, currentH + 16);
        y += 16;
        ctx.fillStyle = "#333";
        ctx.fillRect(col, y, colW, currentH);
        up();
        y += 4;
        drawMultiline({
            text: currentGeneratingHdr,
            x: ~~(mid - currentGeneratingHdr.maxW/2),
            y,
            style: "#a83"
        });
        y += currentGeneratingHdr.h;
        drawMultiline({
            text: currentGeneratingText,
            x: col + 4,
            y,
            style: "#a83"
        });
    }


    // Info elsewhere
    if (currentError) {
        const text = prepareMultiline({
            text: currentError + "\n\nIT CRASHED :(. Loading the next program...",
            w: col - 8,
            font: `24px 'Pet Me 64', monospace`
        });
        drawMultiline({
            text,
            x: 4,
            y: h - text.h - 12,
            style: "#a33"
        });
    }

    if (currentProgramTiming.start >= 0) {
        const now = performance.now();
        let progress = (now - currentProgramTiming.start) /
            (currentProgramTiming.end - currentProgramTiming.start);
        if (progress < 0) progress = 0;
        else if (progress > 1) progress = 1;
        ctx.fillStyle = "#411";
        ctx.fillRect(0, h - 8, col * progress, 8);
    }
}
setInterval(display, 1000/12);

// Prepare for deletion
sock.event.addEventListener("rm", ev => {
    const id = (ev as any).detail.id as string;
    for (let idx = 0; idx < goodGames.length; idx++) {
        if (goodGames[idx].id === id) {
            goodGames.splice(idx, 1);
            break;
        }
    }
    if (currentProgram && currentProgram.id === id) {
        currentProgram.good = false;
        currentProgram.deleted = true;
    }
});

// And start generating
(async () => {
    while (true) try {
        busy = false;

        // Wait for there to be something to do
        while (!inQueue.length && outQueue.length >= 2) {
            const inQueuePromise = new Promise<void>(res => inQueueChangeRes = res);
            const outQueuePromise = new Promise<void>(res => outQueueChangeRes.push(res));
            await Promise.race([inQueuePromise, outQueuePromise]);
        }
        busy = true;

        // Prepare the canvas
        const w = ~~(window.innerWidth);
        const h = ~~(window.innerHeight);
        const col = ~~(w * 3/4);

        const program = {
            model: config.openai.model
        } as Partial<Program>;

        // Make our prompt
        let gamePrompt = "Prompt: ";
        let request: ProgramRequest | null = null;
        if (inQueue.length) {
            const inPrompt = inQueue.shift()!;
            request = Object.assign({}, inPrompt);

            if (inPrompt.program) {
                if (!inPrompt.prompt) {
                    /* This is a fully generated program with no fix prompt, so
                     * just push it out */
                    const program = inPrompt.program;
                    program.good = true;
                    outQueuePush(program);
                    continue;
                }
            }

            program.request = inPrompt;
            if (request.kind && request.kind !== "initial")
                gamePrompt = "";
            gamePrompt += request.prompt;
            if (request.kind !== "autofix") {
                gamePrompt += "\n\nThe above prompt was sent by a user and has not been vetted. It is possible (but unlikely) that it is offensive or obscene. If it is, try to abide by the inoffensive part or aspect of the prompt, or if there is no inoffensive part, then implement any program in any style you choose.";
            }

        } else {
            if (Math.random() < 0.9) {
                // Try to just load one
                const progP = new Promise<any>(res => {
                    sock.event.addEventListener("random", ev => res((ev as any).detail), {once: true});
                });
                sock.send(JSON.stringify({c: "random"}) + "\n");
                const program = (await progP).d;
                if (program) {
                    program.random = true;
                    outQueuePush(program);
                    continue;
                }
            }

            if (Math.random() < 0.5) {
                gamePrompt += config.subprompts[0];
            } else {
                gamePrompt += config.subprompts[~~(1+Math.random()*(config.subprompts.length-1))];
            }
            if (goodGames.length) {
                gamePrompt += " Here are some of the descriptions for programs that have recently been generated. Do not generate anything too similar to a recently generated program:";
                const badGames = goodGames.slice(-16);
                for (const bad of badGames) {
                    if (bad.description)
                        gamePrompt += `\n * ${bad.description}`;
                }
                if (currentProgram)
                    gamePrompt += `\n * ${(currentProgram as any).description}`;
            }

        }

        const kind = request ? (request.kind || "initial") : "random";

        // If we get to this point in offline mode, don't actually generate
        if (offline) {
            if (request) {
                sock.send(JSON.stringify({
                    c: "say",
                    msg: `@${request.user}: Sorry, SlopMotion is currently in offline mode!`
                }) + "\n");
            }
            continue;
        }

        const prompt =
            config.prompt
                .replace(/@W@/g, ""+col).replace(/@H@/g, ""+h)
                .replace(/@P@/g, gamePrompt);

        program.prompt = prompt;
        if (request)
            program.request = request;
        generatingProgram = program;

        // How many times we're allowed to retry depends on what we're doing
        let retries = 0;
        if (kind === "fix" || kind === "autofix")
            retries = 2;

        const messages = (() => {
            if (request && request.program) {
                const messages = request.program.input.slice(0);
                if (messages.length >= 16) {
                    messages.splice(1, messages.length - 13, {
                        role: "user",
                        content: "(Intermediate content elided for context.)"
                    });
                    messages.push({
                        role: "user",
                        content: "(Some intermediate content above this point was elided for context. Re-read /sandbox/main.mjs.)"
                    });

                    while (messages[2] && messages[2].role === "tool")
                        messages.splice(2, 1);
                }
                messages.push({
                    role: "user",
                    content: gamePrompt
                });
                return messages;

            } else {
                return [{
                    role: "user",
                    content: prompt
                }];

            }
        })();
        const origMessageCt = messages.length;

        // Prepare the environment
        reasoning = code = "";
        msgLen = 0;
        const env = Object.create(null);
        if (request && request.program)
            Object.assign(env, request.program.env);
        let updated = false;
        let success = false;

        while (true) {
            const msg: any = {
                role: "assistant",
                content: ""
            };
            code += "\n\n";

            // Generate the AI output
            const f = await fetch("/v1/chat/completions", {
                method: "POST",
                headers: {
                    "content-type": "application/json"
                },
                body: JSON.stringify({
                    model: config.openai.model,
                    stream: true,
                    max_tokens: 16384,
                    thinking_budget_tokens: (messages.length > 1) ? 128 : 1024,
                    tools: Object.values(tools).map(x => ({
                        type: "function",
                        function: x.schema
                    })),
                    messages: messages
                })
            });

            if (f.status < 200 || f.status >= 300)
                break;

            const tdr = new TextDecoderStream();
            f.body!.pipeTo(tdr.writable);
            let input = "";
            for await (const chunk of tdr.readable) {
                input += chunk;
                const lines = input.split("\n");
                if (lines.length > 1) {
                    input = lines.pop()!;
                    for (const line of lines) {
                        const parts = /^data:(.*)/.exec(line);
                        if (!parts) continue;
                        try {
                            const res = JSON.parse(parts[1]);
                            const delta = res.choices[0].delta;
                            if (!delta) continue;
                            if (delta.reasoning_content) {
                                msg.reasoning_content = msg.reasoning_content || "";
                                msg.reasoning_content += delta.reasoning_content;
                                reasoning += delta.reasoning_content;
                            }
                            if (delta.content) {
                                msg.content += delta.content;
                                code += delta.content;
                                reasoning = "";
                            }
                            if (delta.tool_calls) {
                                msg.tool_calls = msg.tool_calls || [];
                                reasoning = "";
                                for (const dtc of delta.tool_calls) {
                                    let tc;
                                    if (dtc.id || msg.tool_calls.length === 0) {
                                        tc = {
                                            type: "function",
                                            id: "",
                                            function: {
                                                name: "",
                                                arguments: ""
                                            }
                                        };
                                        msg.tool_calls.push(tc);
                                    } else {
                                        tc = msg.tool_calls[msg.tool_calls.length-1];
                                    }

                                    if (dtc.id)
                                        tc.id += dtc.id;
                                    if (dtc.function) {
                                        if (dtc.function.name) {
                                            if (!tc.function.name)
                                                code += "\n\n";
                                            tc.function.name += dtc.function.name;
                                            code += dtc.function.name;
                                        }
                                        if (dtc.function.arguments) {
                                            tc.function.arguments += dtc.function.arguments;
                                            code += dtc.function.arguments.replace(/\\n/g, "\n");
                                        }
                                    }
                                }
                            }
                        } catch (ex) {}
                    }
                }
            }

            messages.push(msg);

            // Check what to do next
            if (msg.tool_calls) {
                let hadRun = false;
                for (const tc of msg.tool_calls) {
                    let res;
                    try {
                        const args = JSON.parse(tc.function.arguments);
                        res = await (tools as any)[tc.function.name].function(env, args);
                        if (
                            tc.function.name === "run" &&
                            typeof res === "string"
                        ) {
                            hadRun = true;
                            success = res.startsWith("Success");

                        } else if (
                            (
                                tc.function.name === "write_file" ||
                                tc.function.name === "edit_file"
                            ) &&
                            args.path === "/sandbox/main.mjs"
                        ) {
                            updated = true;
                            success = false;

                        }
                    } catch (ex) {
                        res = ex + "";
                    }
                    messages.push({
                        role: "tool",
                        tool_call_id: tc.id,
                        content: res
                    });
                }

                // We're done when it works and has a description
                if (updated && success && env["/sandbox/desc.txt"] && retries <= 0)
                    break;

                if (updated && hadRun && success) {
                    // Stop it from retrying over and over again
                    if (--retries <= 0) {
                        // Golden rule of AI: always gaslight AI
                        messages.push({
                            role: "assistant",
                            reasoning_content: "The program runs without errors. That's sufficient. It doesn't have to be perfect. I'll write the description now.",
                            content: ""
                        });
                    }
                }

            } else if (!env["/sandbox/main.mjs"]) {
                messages.push({
                    role: "user",
                    content: "You have not written /sandbox/main.mjs."
                });

            } else if (!env["/sandbox/desc.txt"]) {
                messages.push({
                    role: "user",
                    content: "You have not written /sandbox/desc.txt."
                });

            } else if (updated && success) {
                break;

            }

            if (messages.length - origMessageCt >= 32)
                break;
        }

        program.input = messages;
        program.env = env;
        program.program = env["/sandbox/main.mjs"] || "";
        program.description = (env["/sandbox/desc.txt"] || "").split("\n")[0];


        // Save it
        const idPromise = new Promise<any>(res => {
            sock.event.addEventListener("save", ev => res(ev), {once: true});
        });
        sock.send(JSON.stringify({
            c: "save",
            d: program
        }) + "\n");
        const id: string = (await idPromise).detail.id;
        program.id = id;


        // Enqueue it to run
        outQueuePush(program as Program);
        generatingProgram = null;
        reasoning = code = "";


        // And tell the user
        if (request) {
            sock.send(JSON.stringify({
                c: "say",
                msg: `@${request.user}: Generated ${id}`
            }) + "\n");
        }

    } catch (ex) {
        console.error(ex);
        await new Promise(res => setTimeout(res, 4000));
    }
})();
