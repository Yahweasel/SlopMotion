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
/* Tool names, descriptions, and error messages (not implementations) lifted
 * from mcp/filesystem */
export const tools = {
    read_file: {
        schema: { "name": "read_file", "description": "Read the complete contents of a file as text.", "parameters": { "type": "object", "properties": { "path": { "type": "string" }, "tail": { "type": "number", "description": "If provided, returns only the last N lines of the file" }, "head": { "type": "number", "description": "If provided, returns only the first N lines of the file" } }, "required": ["path"], "additionalProperties": false, "$schema": "http://json-schema.org/draft-07/schema#" }, "strict": true },
        function: (env, args) => {
            args = args || {};
            const path = args.path + "";
            if (!(path in env))
                return `Error: ENOENT: no such file or directory, open '${path}'`;
            let cont = env[path];
            if (typeof args.head === "number") {
                if (typeof args.tail === "number")
                    return "Error: Cannot specify both head and tail parameters simultaneously";
                const lines = cont.split("\n");
                cont = lines.slice(0, args.head).join("\n");
            }
            if (typeof args.tail === "number") {
                const lines = cont.split("\n");
                cont = lines.slice(lines.length - args.tail).join("\n");
            }
            return cont;
        }
    },
    write_file: {
        schema: { "name": "write_file", "description": "Create a new file or completely overwrite an existing file with new content. Use with caution as it will overwrite existing files without warning. Handles text content with proper encoding. Only works within allowed directories.", "parameters": { "type": "object", "properties": { "path": { "type": "string" }, "content": { "type": "string" } }, "required": ["path", "content"], "additionalProperties": false, "$schema": "http://json-schema.org/draft-07/schema#" }, "strict": true },
        function: (env, args) => {
            args = args || {};
            let path = args.path + "";
            let warn = "";
            if (!path.startsWith("/")) {
                path = `/${path}`;
                warn = `\nWARNING: Always use ABSOLUTE PATHS, e.g. ${path}, with the leading slash. Your file was written, but most commands will NOT work with relative paths.`;
            }
            const content = args.content + "";
            if (!path.startsWith("/sandbox/"))
                return `Error: Access denied - path outside of allowed directories: ${path} not in /sandbox`;
            env[path] = content;
            return `Successfully wrote to ${path}${warn}`;
        }
    },
    edit_file: {
        schema: { "name": "edit_file", "description": "Make edits to a text file. Each edit replaces exact sequences with new content. Only works within allowed directories.", "parameters": { "type": "object", "properties": { "path": { "type": "string" }, "edits": { "type": "array", "items": { "type": "object", "properties": { "oldText": { "type": "string", "description": "Text to search for - must match exactly" }, "newText": { "type": "string", "description": "Text to replace with" } }, "required": ["oldText", "newText"], "additionalProperties": false } }, "dryRun": { "type": "boolean", "default": false, "description": "Preview changes using git-style diff format" } }, "required": ["path", "edits"], "additionalProperties": false, "$schema": "http://json-schema.org/draft-07/schema#" }, "strict": true },
        function: (env, args) => {
            args = args || {};
            const path = args.path + "";
            if (!(path in env))
                return `Error: ENOENT: no such file or directory, open '${path}'`;
            let cont = env[path];
            if (!(args.edits instanceof Array))
                return "Error: Invalid argument. Expected edit array.";
            for (const edit of args.edits) {
                const old = edit.oldText + "";
                const newt = edit.newText + "";
                const idx = cont.indexOf(old);
                if (idx < 0)
                    return `Error: Could not find exact match for edit:\n${old}`;
                cont = cont.slice(0, idx) +
                    newt +
                    cont.slice(idx + old.length);
            }
            // All edits successful
            env[path] = cont;
            return `${args.edits.length} edits successfully applied.`;
        }
    },
    list_directory: {
        schema: { "name": "list_directory", "description": "Get a detailed listing of all files and directories in a specified path. Results clearly distinguish between files and directories with [FILE] and [DIR] prefixes. This tool is essential for understanding directory structure and finding specific files within a directory. Only works within allowed directories.", "parameters": { "type": "object", "properties": { "path": { "type": "string" } }, "required": ["path"], "additionalProperties": false, "$schema": "http://json-schema.org/draft-07/schema#" }, "strict": true },
        function: (env, args) => {
            args = args || {};
            let path = args.path + "";
            if (!path.endsWith("/"))
                path += "/";
            let ret = [];
            const files = Object.keys(env);
            files.sort();
            for (let file of files) {
                if (!file.startsWith(path))
                    continue;
                file = file.slice(path.length);
                if (file.indexOf("/") >= 0)
                    continue;
                ret.push(`[FILE] ${file}`);
            }
            return ret.join("\n");
        }
    },
    run: {
        schema: {
            name: "run",
            description: "Test-run /sandbox/main.mjs in a worker. Only runs it briefly, testing for any errors. If there was an error, returns it.",
            parameters: {
                type: "object",
                properties: {}
            },
            strict: true
        },
        function: async (env, _) => {
            const program = env["/sandbox/main.mjs"];
            if (!program)
                return "Error: /sandbox/main.mjs does not exist.";
            // Set up the worker
            const w = ~~(window.innerWidth * 3 / 4);
            const h = ~~window.innerHeight;
            const canvas = new OffscreenCanvas(w, h);
            const worker = new Worker("worker.mjs", { type: "module" });
            worker.postMessage({ program, canvas }, [canvas]);
            // Wait for it to return
            const error = new Promise(res => {
                worker.addEventListener("error", ev => res(ev.message));
                worker.addEventListener("message", ev => {
                    if (ev.data.stack)
                        res(ev.data.message + "\n" + ev.data.stack);
                    else
                        res(ev.data.message);
                });
            });
            const ret = await Promise.race([
                (new Promise(res => setTimeout(res, 1000))).then(() => null),
                error
            ]);
            worker.terminate();
            // And reply
            if (ret === null)
                return "Success: no errors reported.";
            else
                return `ERROR:\n${ret}`;
        }
    }
};
