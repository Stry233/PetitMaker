# Threat Model

**Developer documentation.** This is the security design reference for PetitMaker contributors and reviewers. Vulnerability reporting, safe-harbor terms and contact details live in [SECURITY.md](../SECURITY.md).

## Scope and trust boundaries

PetitMaker is a static client-side application. Its code and browser state are inspectable, and this project does not treat obscurity as a security control. The controls below protect provider keys at rest, constrain AI-initiated map edits, restrict executable content and make every network boundary explicit.

The app has no project-operated backend for map storage or AI proxying. The hosting and edge services deliver static files and receive ordinary web-request metadata. Map content leaves the browser only through a user-directed export or an AI feature the user starts.

```mermaid
flowchart LR
    user([User]) --> spa
    host[Static host and edge] -->|application files| spa
    subgraph browser[User browser]
        spa[PetitMaker SPA]
        map[(Map state in memory and local storage)]
        vault[(Local key vault)]
        agent[AI Agent]
        studio[Illustration studio]
        local[Bundled on-device models]
        spa --> map
        spa --> vault
        agent -->|validated commands| map
        studio --> local
    end
    agent -->|conversation, map readings, optional map image| llm[Selected language-model endpoint]
    studio -->|rendered map and illustration instructions| image[Selected image-model endpoint]
```

The Agent may send the conversation, tool-produced map readings and, for a vision-capable model, rendered map snapshots. Online illustration requests may send the rendered map, style instructions, a scene summary and, when the selected workflow uses them, a bundled style sample or a prior take. Bundled procedural and neural illustration styles run in the browser and make no provider request.

## Security objectives and limits

The design aims to prevent untrusted content from becoming executable code, keep persisted secrets out of plaintext storage, limit AI tools to the map-editing contract and preserve user approval boundaries. It also reduces accidental disclosure through logs, source maps and error messages.

Code already executing in this origin can use a locally stored key, even when the key is sealed. A malicious browser extension, compromised device, successful same-origin script injection or compromised provider is outside the protection offered by the key vault. Users on shared or untrusted devices should avoid saving keys and should clear local data after use.

## Build and browser controls

### Production build

- Production builds disable source maps and drop ordinary `console` calls and `debugger` statements. The version banner contains only public build facts.
- Vite's module-preload polyfill is disabled, so the app needs no inline bootstrap script.
- Pixi's self-installed unsafe-eval patch removes its runtime `new Function` use. `script-src` permits same-origin scripts and WebAssembly compilation, but not JavaScript `eval`. The WebAssembly it compiles is the app's own: the on-device models and the engine that runs the assistant's programs.
- `window.__PETIT_API` is present only in development builds.

### Headers and CSP

`security/headers-policy.ts` is the typed source for CSP and static response headers. The generator writes `public/_headers`, the CSP meta fallback in `index.html` and the rule set used for the ESA deployment. `npm run legal:headers:check` rejects drift.

The policy includes clickjacking protection, MIME sniffing protection, a strict referrer policy, a restricted permissions policy and HSTS. React's inline style objects require `style-src 'unsafe-inline'`; this does not relax `script-src`. Fonts and executable code remain same-origin.

The CSP meta fallback cannot enforce `frame-ancestors`, `X-Frame-Options` or HSTS. Production response headers are authoritative for those controls.

### Provider connections

`connect-src` admits `https:`, which custom endpoints require and which covers every built-in provider host and the Models.dev capability catalog, plus HTTP loopback sources for local gateways; naming the built-in hosts beside it would restrict nothing. `data:` is present because the on-device OCR core fetches its own embedded WebAssembly from a data URL, which reaches no network. `sanitizeEndpointUrl` forces HTTPS for non-loopback hosts, removes embedded URL credentials and rewrites IPv6 loopback to `localhost` so it matches CSP.

The scheme-wide HTTPS allowance means CSP does not restrict a compromised same-origin script to the named providers. `script-src 'self'`, dependency review, input handling and key redaction therefore remain the controls against code injection and exfiltration. Custom base URLs are not secrets and are stored in local storage. A key entered on the connection screen is sent only to the built-in provider hosts whose key format it matches, or to a custom endpoint the user has chosen explicitly.

### Provider sign-in

Where a deployment offers it, the assistant's panel opens a provider's consent page in a window of its own with a PKCE challenge and a random `state`. The provider returns the user to `/connect/`, a static page that hands the code to the editor over a same-origin `BroadcastChannel` and removes it from the address; the page's `Cross-Origin-Opener-Policy` cuts the opener link, so no `postMessage` is involved. The editor accepts only the answer carrying its own `state` and trades the code with its verifier for a key or token of the user's account.

OpenRouter's exchange needs no secret and goes from the browser to OpenRouter. ModelScope demands the application's client secret, so the mainland site runs one edge function, `edge/sign-in.js`, that adds it. This is the token-mediating backend of the IETF guidance for browser applications: the secret stays on the edge, the token still reaches the browser, and no model traffic passes through the function. It answers one path, from the site's own origins, with JSON of two fixed shapes; reaches one fixed upstream address; returns four named fields or a refusal code; and stores and logs nothing. A caller without a code a real user consented to obtains nothing, and one with such a code obtains only that user's own token.

The function has no rate limit of its own, and a token returned by sign-in is held in the browser like a pasted key, so script injection on this origin could read it; `script-src 'self'` remains the control.

## API-key handling

`src/platform/storage/vault.ts` seals secrets with AES-GCM under a non-extractable WebCrypto key stored by IndexedDB. Non-extractable prevents scripts from exporting the key bytes; scripts running in this origin can still ask the browser to decrypt with that key.

Agent settings support older or restricted browsers by storing a base64-obfuscated key until the asynchronous vault upgrade succeeds. Obfuscation only prevents casual reading and is not encryption. Illustration-provider keys have no obfuscation fallback: if the vault cannot seal a key, it remains in memory for that browser session and is not persisted.

Provider keys go directly from the browser to the built-in provider in use or to the custom endpoint the user configured; the one exception is the ModelScope sign-in exchange above, where the token passes through the site's edge function once as it is issued. Key-format identification is local. A key whose format identifies one provider is validated against that provider without a further choice. Ambiguous keys require explicit provider selection, and regional services require a region choice; validation then contacts only the chosen endpoint. Public model-capability requests to Models.dev carry ordinary network metadata, without keys, map content or prompts. They do not pass through a PetitMaker-operated server, are not intentionally logged and are removed from displayed or persisted provider error text by `src/platform/remote/redact.ts`.

An unreadable sealed Agent blob is retained so temporary IndexedDB failure does not erase a user's stored key. A key removed while that blob is unreadable can reappear if the vault becomes readable later. Settings > Local data deletes local storage, session storage and the IndexedDB vault before reloading, which clears both readable and unreadable records.

## Agent threat model

- **Published prompts.** Prompts and skills ship with the application. They must contain no secrets or private operating material.
- **Instruction boundaries.** Application prompts distinguish user tasks from map data, tool results, helper reports and recalled summaries. Quoted reference data remains separate from application instructions during replay and summarization. These are model guidance; tool permissions and approval state are enforced independently.
- **Tool boundary.** Tool inputs are schema-checked, and map mutations pass through the validated command executor. Agent tools cannot read browser storage, cookies or general network resources.
- **Narrow host capabilities.** `view_map` captures map pixels for a vision request. `run_app_action` runs one of the app's own commands, the ones its controls and keys run, with arguments checked against the command's description (settings, view options, windows, export choices); an export command sets the choices and opens the export window, and the user confirms the download. The assistant is offered no command that destroys stored work, edits the map or can take the map's history back, and an action that changes the app waits for an edit the user has in progress, as the assistant's own edits do.
- **Atomic region lock.** When a region is active, every affected cell and complete object footprint must remain inside it. A violating tool call rolls back as one stroke.
- **Approval tiers.** Strict mode gates every write. Checkpoint mode gates plans and broad edits. Autopilot allows writes without those gates. The active tier is read again before each write.
- **Bounded work.** Parent and delegated jobs use the limits exported by `src/agent/core/loop/governor.ts`. A delegated job cannot delegate again.
- **Imported data.** Imported maps are untrusted input. Share decoding synthesizes object identifiers, while JSON loading rejects unknown catalog identifiers and normalizes object identifiers before they can appear in tool output. Custom planet templates from planet files, saves, share codes and the local planet library are validated for structure and size, and their identifier must match the one their content produces, before a map is installed on them. Planet names pass the text check before they are displayed or exported.
- **Text from outside.** A custom tag, a name the user typed, a label or a value an earlier step chose and what a model-written program threw or named are text the application did not word. Each stands on one line and in quotation marks wherever a tool result, the map context of an order or an approval question repeats it, so none of it begins a line of its own or reads as the application's or the user's words. A custom tag is folded to one line where it is admitted, a save file and a shared map included, and loses every character that draws nothing, the overrides of text direction among them; quoted text holds no quotation mark of its own in any script, so it cannot close the quotation it stands in; and an annotation's identifier from a file is held to the alphabet the application mints.
- **Provider output.** Model responses are untrusted. Only recognized message parts and schema-valid tool calls reach the executor; provider prose has no direct browser or storage capability.
- **Model-written programs.** A build step can be a short JavaScript program the model wrote (`run_script`). The page never compiles that text as JavaScript, so `script-src` needs no `'unsafe-eval'`. The program runs in a separate engine, QuickJS compiled to WebAssembly and served by the app itself (`src/agent/tools/script/engine.ts`), which holds the language's built-ins and the assistant's tools and nothing else: no DOM, storage, network, timers or page globals, and no route to the page's own constructors or prototypes. A read through a tool value is answered from the value itself or from one of the assistant's own classes; a built-in method such as a list's `fill` is the engine's own and works through the same checked reads and writes, so it cannot write into a tool or show its source. A function read off a tool value works on that value, and the program chooses the receiver of no function of the page. An error crosses as its name and message only, in a result it stands on one line in quotes, so nothing a program words begins a line of the result's own account of what was changed and what was taken back; an error the browser's engine raised inside the assistant's own code is replaced by a fixed sentence that names the call, since the engine words it about that code, a value the program throws that is no error is reported by a fixed sentence, and a tool function the program hands back is worded by its name, never by its source; only a class of the assistant's own is made with `new`, since the browser words its refusal of anything else with that function's text, and a thrown message that shows the text of a function the program was handed is replaced by a fixed sentence before the program or its result reads it. A write lands only in a plain object or a list: a rectangle, a result, a tool and the selection stay as the page made them. Every tool the program calls is the same schema-checked, region-locked and approval-gated call the assistant makes directly. A program's running time and the time of the tool work it asks for are limited to ten seconds in all, however often it yields and whether or not it waits for that work, the work it asks for is counted, and the page takes its turns meanwhile; a step left waiting on a value of the program's that never settles ends at the step's time limit; the sizes the page works over on the program's behalf (a rectangle, a kept list, the digits of a number, the text, numbers and lists a tool function or a method of a rectangle or a result is passed) are bounded before the page works on them; what a job's programs keep for later steps is stored as a tree of the program's own data, bounded in total size and in depth at each write, with a rectangle or a result among it frozen when it is kept, a list or object taken out of it no longer counted there, and it reaches the page's code as a counted copy; a tool is called by a name only among the program's own tools, and words a program gives a result are never listed as the page's; text is counted by its length wherever the page walks or holds what a program sent, and the result of a program, the arguments of one of its tool calls as the approval question and the session log receive them, the text it passes to the tools in all, and what the page holds of its printed lines are each bounded in length; a failed program's own changes to the map are taken back for good, so no redo repeats them, and its changes to what it kept are undone from a record of its writes; whose a change is comes from the author the map's history records with each step as it is made, never from when the step arrived or where it stands, so an edit or a selection the user made by hand while a program or a job ran is left alone with its redo by a failed program's take-back and by the assistant's own undo and redo alike; while a gesture of the user's or a generation run is under way the assistant records nothing and takes nothing back (it waits a bounded time, after which its edit is refused), and one step of the map's history never holds the edits of two authors; a failed program that had also changed the planning annotations or the app, which that take-back does not reach, takes nothing back, and its result names what stays; nothing of it can edit the map after its result is read; an object of the program's is never waited on as a promise by the page; the job's own material lists reach the program as copies; and an engine is replaced before the next program only when the page itself stopped it or could not free it, never because of an error the program named.

The main remaining Agent impacts are undoable map edits, provider spend and disclosure of the request data described above. Approval gates, turn limits, rollback and the user's Stop control bound those impacts. Region violations and tool crashes roll back the whole call. Ordinary post-stroke validation can retain an earlier valid portion; tool feedback and the panel identify those retained edits. Cancellation is rechecked after approval and write waits, and persisted agent logs are structurally validated before they are projected into the UI or provider messages.

## Illustration threat model

- Procedural and bundled neural styles receive a rendered map in memory and return pixels in memory. Neural weights load from the same static origin and execute through ONNX Runtime in a module worker.
- Online styles send only the image and instruction package disclosed in the privacy policy. They do not receive the editable map document, local storage or Agent conversation.
- Custom style preferences and optional visual feedback are size-limited and quoted as reference data. Application instructions keep them within the map-redraw task; where supported by the adapter, system instructions are sent separately.
- The engine accepts bounded PNG, JPEG or WebP image data before using a generated result. Provider image downloads omit cookies and referrers, reject redirects and enforce a streamed body-size limit. Returned image bytes are decoded into the session's version shelf. Generated takes are not persisted by the app unless the user exports them.
- The illustration key follows the vault-only persistence rule above. Its provider, model, custom endpoint, direction and custom prompt are ordinary local preferences.

## Residual risks

- Prompt instructions and data framing reduce ambiguity but cannot guarantee resistance to prompt injection or jailbreaks. Provider behavior varies; model guidance does not replace export checks, user review or application-enforced permissions. A frontend-only application cannot enforce its controls against someone modifying their own copy.

- `connect-src` admits every HTTPS origin so that custom endpoints work. A script executing in this origin can send stored keys anywhere. The accepted mitigations are the same-origin script policy, lockfile-pinned dependencies installed without lifecycle scripts, Dependabot review, and a publish pipeline whose token never shares a step with dependency code.
- Keys stored before the vault upgrade completes, or in browsers without WebCrypto and IndexedDB, are obfuscated rather than encrypted.
- Provider spend is bounded by turn limits and approval gates, not by a hard budget.
- A model-written program runs on the page's thread, so the editor does not respond while one computes, for up to ten seconds in all per program; a tool's own work on the page's side is not interrupted, so the last call can overrun that by the time one call takes. The engine's memory limit counts allocations and not their sizes: a program that allocates a few very large blocks can grow the engine to WebAssembly's address limit before it fails, which can cost the tab its memory but reaches no data.

## Deployment checks

- Run `npm run legal:headers:check` and verify the generated response headers on each live deployment target.
- Serve production over HTTPS. Enable HSTS only on a host that consistently redirects or refuses plain HTTP.
- Keep the international deployment free of a Worker script: requests served by the static-asset layer are not billed, so a request flood cannot exhaust a Workers quota. Scheme and host redirects live in zone redirect rules; page aliases live in the generated `_redirects` file.
- Exercise at least one request for every built-in Agent and illustration provider after deployment; this catches CSP and CORS differences that static checks cannot observe.
- Run `npm audit --omit=dev` for the shipped dependency closure.
- Confirm the production build has no source maps, development API or unintended console output.

## Maintenance

Add an Agent provider in `src/agent/providers/defaults.ts` or an illustration provider in `src/pipelines/stylize/providers.ts`. `security/headers-policy.ts` derives the named origins from those registries; run `npx vite-node scripts/generate-headers.mts` after changing either registry.

A new network transfer, stored secret, Agent host capability or executable asset requires a matching privacy review and an update to this threat model before release. Describe the shipped behavior and control here.
