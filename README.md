# Supplier qualification

A buyer wants to order 1,200 kg of blanched almond flour from a new supplier. The customer introduces a document that the purchasing desk has never seen before. Can a buyer or an agent place the order without it?

Try the [recorded decisions](examples/proof/results.json) first. Three callers received `MissingEvidence`, the uploaded document produced `PendingReview`, and the database held zero orders after Quality approved it. A new purchase attempt created `PO-1042`. Replaying that attempt after a restart returned the original receipt.

## Start with the blocked order

Use Bun 1.4.5 and a recent desktop browser. The prepared exercise uses a disposable SQLite database. It needs no API key, sign-in or cloud account.

```sh
git clone https://github.com/beep-effect/supplier-qualification.git
cd supplier-qualification
bun install --frozen-lockfile --ignore-scripts
bun run demo
```

Open the printed URL. In **Lineage**, compare RQ-1042 (almond flour) with RQ-1043 (sugar). Both come from Flint Ridge. Only the flour requires an approved Allergen Declaration.

1. Open **Ontology** to inspect the local class and the affected requests. **Knowledge** links the rule to the words that introduced it.
2. Open **Purchasing** on RQ-1042. As the buyer, try to create the order. As Quality, submit the example document and approve it.
3. Return as the buyer and retry. Open **Decision log** to trace the receipt back to the evidence and the rule in force.

The [Inventory Import project](https://github.com/beep-effect/inventory-import) supplies a saved item and vendor when the two applications are connected. This standalone exercise includes the same fictional sample. To review the technical boundary, start with [the impact query](examples/proof/impact.rq), [the purchase gate](src/purchasing/gate.ts) and [the order transaction](src/purchasing/create.ts).

### Open the desk inside Inventory

With the Purchasing service connected, Inventory can show Knowledge, Ontology, Purchasing, Lineage and the Decision log in its own sidebar. A selected request follows you between those pages. A receipt link opens the exact decision in the log. The guest exercise keeps its own navigation and works without a catalog account.

The [browser build](scripts/build.ts) produces two entry points from the same React application. The guest page loads `main.js`. The signed-in site loads `/purchasing/workspace.js` and `/purchasing/workspace.css` on demand, then mounts `<supplier-qualification>`. Both use the API beside the module under `/purchasing/api/`. The host retains its header, theme, navigation and account controls.

For a paired upgrade, publish the service assets before the website starts requesting them. The [Worker exercise checks](scripts/sandbox-proof.mjs) verify both paths. The standalone commands below still work independently of Inventory.

## Start with an empty desk

To introduce your own requirement, stop the prepared server and run the persistent version from the same checkout.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run start
```

Open the loopback URL the launcher prints, normally [the purchasing desk on port 4387](http://127.0.0.1:4387). It chooses a free port if the default is busy. Set `PORT` to request a specific port. The first install can fetch packages. On a machine with those packages in Bun’s cache, add `--offline` to the install command. The app serves its own code, fonts and synthetic fixtures over loopback. No API keys or external services are needed.

This mode uses `.local/desk.sqlite`. **New exercise** opens another file in that directory and leaves the earlier one in place. A page reload keeps your exercise while its host and session remain active. Restarting the server opens the original desk. Stop it with Ctrl+C.

## Try the one-hour Worker exercise

The Worker sandbox opens **Lineage** on **RQ-1042**. Trace the supplier and the installed rule back to the kickoff note. Expand the map to see other requests. **Ask this graph** shows the relationships used for each answer. The two-hop view changes when you change roles.

The prepared example uses fictional records. To follow a saved import on a connected website, sign in as an editor and choose **Use food_suppliers.csv**. Review three rows, confirm three items and choose **Open in Purchasing**. The website checks the exact batch and saved revisions. In **Purchasing**, expand **From Items**. The preferred supplier offers almond flour at $4.20 per kg, so 1,200 kg costs $5,040. The item’s catalog cost is $4.65 per kg. The offer, item revision and batch remain attached to the decision.

Each exercise has its own SQLite database. A member exercise requires the original signed-in member and organization. A guest can use the prepared example without an Inventory account. The one-hour clock and turn counter survive exercise resets. The saved sample is a snapshot at handoff. The exercise never writes back to Inventory.

When a saved exercise outlasts sign-in, the desk offers two choices. **Sign in** opens Inventory
in another tab. Return and choose **Reopen saved exercise** to continue with the same account.
**Start a fictional example** opens a separate guest exercise. It never sends saved items or an
order grant to the guest exercise. The website keeps the guest choice in its own HttpOnly cookie,
scoped to the saved exercise that was open when the choice started. A late guest response cannot
replace a newer confirmed import. Tabs also share a Web Lock for desk reads, guest choices, role
changes, resets and confirmed launches.

### Live tools and local mode

Review the question and permitted facts, the fictional kickoff note or the order details before choosing **Send to Haiku**. **Use local once** handles one question or extraction offline. **Use local only** keeps this tab offline until you select **Review live calls**. Local answers are labeled. A live purchase never falls back to a simulated model call.

1. Ask **Why is this PO blocked?** Inspect the cited links. The assistant can only read the current role’s graph.
2. In **Knowledge**, ingest a fictional note. Claude Haiku 5.5 via OpenRouter can suggest terms tied to the original text. The steward reviews meaning, approves the typed draft and installs the rule.
3. As buyer, authorize RQ-1042 and run the live agent. Review the request and send. Purchasing refuses the order. Submit the example document and approve it as Quality. As buyer, authorize a fresh attempt. The new receipt should show PO-1042.

Each exercise allows 12 live turns. A question can use two provider calls in a single turn. A shared ledger reserves $0.10 before each call against $20 per UTC day and settles reported usage. An unknown charge retains its reservation.

### Run the Worker privately

After the root install, run the following in order. The loopback host serves the prepared example. A signed-in import needs the Inventory website and its private service binding.

```sh
bun install --cwd tools/worker --frozen-lockfile --ignore-scripts
bun run build:worker
bun run test:sandbox
bun run sandbox
```

The [loopback exercise](http://127.0.0.1:4390/purchasing/#lineage/RQ-1042) is local by default. For a controlled live test, supply `OPENROUTER_API_KEY` to the host process through a secret manager and start `node scripts/sandbox-serve.mjs --live` after building. Keep the key out of the browser, test evidence, repository and website deployment. In a second terminal run `bun run test:guest` for local mode or `bun scripts/sandbox-browser.ts --live` for four live turns. The latter incurs model charges. The local host has its own ledger.

The [Worker configuration](wrangler.jsonc) disables public Worker URLs and version previews. [The runtime](src/worker/runtime.ts) accepts a restricted route set. [Exercise storage](src/worker/sandbox.ts) owns expiry, role changes and resets. [The spending ledger](src/worker/limits.ts) receives only reservation identifiers and amounts.

`bun run test:guest` also checks the three common dialogs using browser keystrokes and the
[UI SDK testing kit](https://ui-sdk.dev/llms.txt). It checks that focus wraps, Escape closes
only the top layer, and the opener gets focus back. The testing kit runs in the test browser
and is excluded from the assets served to visitors. `bun run test:lineage` covers keyboard
navigation through connected records, the enlarged map and the mobile assistant.

## Follow a kickoff conversation on the live graph

Open [Knowledge](http://127.0.0.1:4387/#knowledge) on the local host, or select **Knowledge** in the navigation. Use **New exercise** to start with a clean copy. Use fictional text only.

1. **Hear the requirement.** Morrow Foods opens with an editable conversation. Mira says “With new suppliers of nut ingredients, Quality has to approve an Allergen Declaration before we can send a PO.” Select **Ingest note**. Click the supplier or document in the source to see the exact span, extraction method and graph connections.
2. **Review the vocabulary.** Select **bin** and **Inspect suggestion**. In **Mappings**, make it more specific than **Storage location**. Reject **vendor** and approve **Allergen Declaration**. These decisions affect how the company reads words. The buyer can still order under the current policy.
3. **Create a typed draft.** Select **Draft purchase rule**. Compare the three original passages to the proposed document, material category, reference number, test date and supplier relationship. Select **Preview impact**. Inspect the SPARQL and the generated wording. The compiler renders the wording from the typed choices so a steward never has to rewrite a transcript.
4. **Compare before installing.** Select **Approve draft**. In **Graph**, dashed links connect the proposed class to RQ-1042 and RQ-1045. Switch between **Current only** and **With proposal**, then select **Compare requests**. This approval saves a proposal. The purchasing contract stays unchanged. Select **Review for installation** and **Install version 1** to change it.
5. **Inspect the model.** In the graph’s **Ontology** tab, compare **Platform** with **Morrow Foods**. Follow the new class, the two fields and the supplier link. In **Taxonomy**, follow almond flour up to nut ingredients. The top-level **Ontology** page shows the installed definition, RDF, OWL, SHACL, SPARQL and operation contract.
6. **Try to order.** In **Graph**, select **RQ-1042**, choose **Focus** and open **Activity**. Select **Open Purchasing**. Follow steps 3–6 in the order walkthrough below. The graph updates as the buyer, SDK and authorized agent receive refusals, Quality approves a document and the buyer retries. As steward, select **PO-1042 → Inspect receipt → Inspect original conversation** to recover the exact decision and its sources.
7. **Change company.** Juniper Bakery has a separate meaning for “bin” and an independent rule for sweeteners. Its installed class uses the same document name with a facility code. Morrow’s new constraint never applies there.

### What if the conversation is unclear?

Start a new exercise. Under **Examples**, select **Free conversation**, ingest it and select **Draft purchase rule**. “Please ask Quality whether we need a Batch Certificate or a lab report” leaves a question open. Choose **Batch Certificate** and **Nut ingredients**. Enter a **lot code** field of type **Text** and the relationship **issued for**. Preview remains disabled. In this fictional example, suppose Mira from Quality has since confirmed “Quality must approve a Batch Certificate before we send a PO to a new supplier of nut ingredients.” Record Mira as the source of that answer, enter the statement and check the confirmation. Preview and approve the draft. The graph separates the quote, the later clarification and the steward’s field choices. Selecting another document or category clears confirmation.

The offline reader recognizes a bounded set of English purchasing clauses, including approval before ordering and orders held until approval. It can suggest field types and relationships. Ambiguity, exceptions, missing scope and edits to a business fact require clarification. Review every suggestion. The app records the steward’s attribution and cannot authenticate an external speaker. Approval, installation and the buyer’s order are separate decisions. If an open request closes or a different rule is installed, preview again and approve the new impact.

**Other inputs.** Paste a short transcript, or select **Examples → Supplier kickoff** to reproduce the original structured example. **Mark a missed term** lets a steward select an exact occurrence. A reviewed meaning can be revised. **Use structured wording → Clarify wording** creates an editable copy while retaining the original conversation.

**Sessions.** Tabs in one browser profile share the selected role and company. Switching to buyer clears raw notes from the graph. For an independent steward view, use two browser profiles against the original desk before choosing **New exercise**. A new exercise is specific to the session that creates it.

**Offline replay.** After building, `bun run replay` uses temporary data, runs the graph walkthrough and tests the resulting `.local/knowledge-review/Graph-replay.html` without a network connection. The self-contained HTML opens at the proposed impact. Select any of the nine recorded checkpoints, inspect a node or follow a highlighted phrase. It reads only the captured fictional exercise and cannot change the desk.

## Walk through one order

1. **Model steward** · Start at Morrow Foods. The displayed note is a draft. Select the class, its fields and its supplier link to highlight their exact source. Select the locked expiry field to see the control supplied by the host.
2. **Impact** · Open **SPARQL**. RQ-1042 and RQ-1045 are in scope. Almond flour is a kind of nut flour, which is a kind of nut ingredient. Cane sugar and the established supplier stay outside the rule. Select **Approve and install**, review the consequences, then select **Install version 1**.
3. **Buyer** · Select **Continue as buyer** and **Create purchase order**. Compare **Run SDK** with **Authorize agent for RQ-1042** and **Run agent**. All three attempts should be blocked. Each call has its own receipt and uses the same contract.
4. **Evidence** · Select **Load example**, inspect the supplier statement and submit it. You can retry now to see the difference between missing evidence and a document awaiting review.
5. **Quality** · Switch to **Review as Quality**. Check the statement against the typed values, supplier, material, site and expiry. Approve the exact revision. The order count remains zero.
6. **Buyer** · Continue as buyer and retry with a fresh attempt. Replay that successful attempt and check that just one order exists. **Trace this order** shows the review, evidence, source offsets and downloadable PROV-O graph.
7. **Compare** · Return to Purchasing and select **Compare at Juniper Bakery**. The same request can proceed there. That company uses “Allergen Declaration” for new sweetener suppliers and requires a facility code. Try RQ-1043 there to see its independent refusal.

## Change what the customer means

Try a different class in **Knowledge**. Start a new exercise and replace the conversation with these two lines.

```text
Ari: For new suppliers of ingredients, QA needs to sign off on a Harvest Seal Attestation before we send a PO.
Lou: Record the lot code, the sample count and whether the seal is intact. This attestation covers the supplier.
```

Ingest the note, draft the rule and check the suggested lot code (text), sample count (integer), seal intact (boolean) and **covers** link. The broader category brings RQ-1043 into scope alongside RQ-1042 and RQ-1045. The [conversation test](test/conversation.test.ts) also checks that the original evidence fields fail validation against this class, the new evidence passes SHACL and the second company keeps its previous contract.

For the separate structured path, start a new exercise in **Ontology**. Edit the note and preview the changes. This example introduces another three-field class for the same three requests.

```text
For new suppliers of ingredients, Quality must approve a Tote Seal Record before we create a purchase order.
Record packing run (text), sample count (integer) and seal intact (boolean).
Link it to the supplier as covers.
```

Try **Examples → Ambiguous note** to see the clarification path. The offline grammar accepts three lines, one to five typed fields, one supplier relationship and one of three material categories. The wording guide lists the supported terms. No model infers missing requirements. Previewing cannot change what a buyer may do.

A company owns one versioned requirement in this exercise. The class identifier comes from company, category, field keys and types, and link key. Renaming a class can preserve its identifier. Installing any revision requires new evidence for open requests in scope and invalidates outstanding delegations. Old orders retain their original basis.

## Inspect the implementation

| Question | Entry point |
| --- | --- |
| How do ordinary words become suggestions? | [English NLP and record matching](src/knowledge/extract.ts), [manual marks and versioned reviews](src/knowledge/service.ts) and [knowledge schema](src/contract/knowledge.ts) |
| What is drawn and what can it change? | [Graph projection](src/web/knowledge/projection.ts), [network layout](src/web/knowledge/network.tsx), [live updates](src/web/knowledge/live.ts) and [isolation tests](test/knowledge.test.ts) |
| How does a conversation become a draft? | [Sentence and field suggestions](src/knowledge/reading.ts), [typed choices and clarification](src/contract/draft.ts), [steward review](src/web/knowledge/rule-review.tsx) and [examples](test/conversation.test.ts) |
| Which words did the operator approve? | [Approval and installation](src/knowledge/rule-drafts.ts), [generated wording](src/policy/wording.ts), [parser and source spans](src/policy/author.ts) and [proposal validation](src/policy/service.ts) |
| What does the definition generate? | [Effect Schema fields](src/quality/fields.ts), [RDF, OWL, SHACL and SPARQL](src/policy/graph.ts) and [model viewer](src/web/model.tsx) |
| Who can submit, approve or revoke evidence? | [Quality service](src/quality/service.ts) and [host session handling](src/server/http.ts) |
| Which code can create an order? | [Purchase operation](src/purchasing/create.ts), [gate](src/purchasing/gate.ts) and [SQLite constraints](src/server/storage.ts) |
| How do other callers discover the contract? | [Effect Schema operation](src/contract/operation.ts), [typed client](src/contract/sdk.ts), [agent tool](src/server/agent.ts) and [stdio adapter](src/server/stdio.ts) |
| Can I trace a historical order? | [PROV-O export](src/contract/provenance.ts), [SPARQL join](scripts/trace.ts) and [revision test](test/provenance.test.ts) |

The graph answers which lines the rule covers. Effect Schema and SHACL validate the shape of submitted data. A person reviews its meaning. The purchase operation rechecks authority, scope, expiry, revision and review inside one immediate SQLite transaction. Its decision, event and any new order commit together. A unique key prevents a second order for the same company and request. Reusing an attempt ID with different input is refused.

The agent receives a buyer’s delegation for one request and one contract for 15 minutes. The demo exposes one ordering tool over a small MCP JSON-RPC subset. The proof harness passes its temporary grant to a separate stdio process. There is no tool to approve evidence.

### How the graph stays current

The local English model supplies tokenization, part-of-speech tags and recognized entities. Explicit rules match naming phrases, supported document patterns and the selected company’s purchasing records. Saved offsets index the original text in UTF-16. Ingestion stores the source, extraction and ready stages separately. Repeating the same text within the same company and engine reopens the note. Manual annotations are stored separately. Reviewing one suggestion preserves the other suggestions and the original source. Rejecting a new suggestion leaves an existing approved meaning in place. A stale review or a stale rule preview cannot overwrite another decision.

Only a steward can read raw notes and review mappings. The server uses the role and company in the session. It sends revision identifiers over a server-sent event stream after committed writes and checks the same database once a second for separate processes. The browser fetches a newly authorized snapshot after updates and reconnects. Rapid stages can share a repaint. **Activity** preserves the separate events.

The live graph is a view of those records. The shared catalog includes storage locations and reviewer roles. A customer adds its own reviewed vocabulary and installed classes. Aliases and related terms stay out of the hierarchy. A local class links to an accepted document term only when both identify the same source passage. Preview runs the proposed SPARQL query against the current requests. Only the installed definition governs purchase attempts.

For a spoken rule, the steward approves a hash over the interpretation, typed choices, clarification and impact. Installation resolves the saved source in the same company, checks its hash, runs the preview again and verifies that the approval is still current. The installer and the link to the draft commit together. Purchasing receipts identify the approved wording and carry the draft identifier. Only a steward can resolve that identifier to quotes or a recorded answer. The network draws up to 150 nodes around the selection. The selector, focused links and **Data** export retain the full current projection. A steward’s export can contain source text. Use fictional examples throughout.

## Reproduce the proof

```sh
bun run prove
bun run verify
```

**Prove** uses a fixed clock and a disposable SQLite database. It exercises the buyer HTTP endpoint, the SDK over HTTP and the stdio tool, reopens the database, then compares all 11 outputs with [the recorded run](examples/proof/). To write a separate run use `bun run prove --out ./my-run` with a new directory.

**Verify** adds strict TypeScript checking, the test suite, a release build and a headless walkthrough. It needs Chromium from Playwright, the system or `CHROMIUM_PATH`. The process-interruption test uses a Unix signal. The browser test checks the real buyer screen, responsive layouts, keyboard controls and automated accessibility rules.

To check just the graph, run `bun run test:knowledge`, `bun run build` and `bun run test:graph` in order. The last command exercises the browser against disposable databases, including independent sessions, role changes, corrections, manual annotations and the order trace.

- [Definition and impact](examples/proof/projections.json) contains both companies and a second proposed class.
- [OWL vocabulary](examples/proof/ontology.ttl) and [request facts](examples/proof/requests.ttl) are the inputs to the [impact query](examples/proof/impact.rq).
- [SHACL shapes](examples/proof/shapes.ttl) describe the class. Submission also binds validation to the exact [evidence node](examples/proof/evidence.ttl) and supplier for this request.
- [Contracts](examples/proof/contracts.json) and [results](examples/proof/results.json) let you compare the callers, refusal reasons, database rows and replay results.
- [Provenance](examples/proof/provenance.json) includes the original text and a portable event summary. Load [the order graph](examples/proof/order.jsonld) and the OWL vocabulary into one RDF store, then run [the trace query](examples/proof/trace.rq) to recover the quote, class, document hash and reviewer.

## Scope of the demonstration

Use fictional records and documents throughout. Anyone with access to the exercise can switch its fictional roles. The server enforces the selected role. Orders stay in the exercise. The host does not independently verify supplier claims or certify compliance. The ontology uses explicit subclass paths and focused validation, with no general OWL reasoner. Event hashes allow consistency checks within this database. An independent audit authority would require separate custody.

## License

[MIT](LICENSE). Dependencies, including fonts and the English language model, retain their respective licenses.
