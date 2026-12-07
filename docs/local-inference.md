# Running OpenSlate's AI features on a local model

OpenSlate's AI features default to the Anthropic API. They can instead be pointed
at a model you run yourself, which makes inference free at the point of use.
This document covers how, what it costs you in quality, and where it does not
work at all.

**If you set none of the variables below, nothing changes.** `AI_PROVIDER`
defaults to `anthropic` and every request is byte-for-byte what it was before
this feature existed.

---

## 1. What this covers, and why it is worth doing

Eight call sites route through the provider abstraction:

| Feature | Function | Typical Anthropic cost |
| --- | --- | --- |
| Meal planning | `generateMealPlan` | **~$0.12–0.14**, up to ~$0.25 |
| Grocery normalisation | `normalizeGroceryItems` | ~$0.02–0.10 |
| Recipe generation | `generateRecipe` | ~$0.01–0.02 |
| Recipe text import | `parseRecipeFromText` | ~$0.01–0.02 |
| Recipe photo import | `extractRecipeFromImage` | ~$0.01 |
| Magic import (text) | `extractFromText` | ~$0.01–0.02 |
| Magic import (image) | `extractFromImage` | ~$0.01–0.02 |
| Magic import (PDF) | `extractFromPdf` | ~$0.01–0.02 |

If cost is the motivation, **meal planning is the call that matters.** It runs
at a 14,336-token ceiling and costs roughly ten times what recipe generation
does. Moving only recipe generation local would save very little; the
abstraction deliberately covers all eight.

## 2. Supported runtimes

Any server exposing an OpenAI-compatible `/v1/chat/completions`:

| Runtime | Base URL | Schema support |
| --- | --- | --- |
| [Ollama](https://docs.ollama.com/api/openai-compatibility) | `http://localhost:11434/v1` | `response_format.json_schema.schema` → native `format` |
| [llama.cpp `llama-server`](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) | `http://localhost:8080/v1` | `response_format` → GBNF grammar |
| [LM Studio](https://lmstudio.ai/docs/app/api/structured-output) | `http://localhost:1234/v1` | `response_format.json_schema` |
| [vLLM](https://docs.vllm.ai/en/latest/features/structured_outputs/) | `http://localhost:8000/v1` | `response_format` → xgrammar / outlines |

There is deliberately **no Ollama-specific client**. One adapter covers all
four, so switching runtimes is a change of `AI_BASE_URL`.

## 3. Setup with Ollama

```bash
# 1. Install and start the server (it listens on 11434).
brew install ollama          # or: curl -fsSL https://ollama.com/install.sh | sh
ollama serve

# 2. Pull a model. See §5 before choosing.
ollama pull gemma4:e4b

# 3. Confirm it answers.
curl -s localhost:11434/api/tags | jq '.models[].name'
```

Then, in the `.env` **at the repo root** (not `.env.local`, not inside
`apps/web`):

```bash
AI_PROVIDER=openai-compatible
AI_BASE_URL=http://localhost:11434/v1
AI_MODEL=gemma4:e4b
```

Restart the Next.js server. Optional settings:

| Variable | Default | Notes |
| --- | --- | --- |
| `AI_API_KEY` | unset | Only if your runtime enforces auth. **Server-side only** — never give it a `NEXT_PUBLIC_` name. |
| `AI_JSON_MODE` | `json_schema` | `json_object` or `off` if your runtime rejects a schema. Downgrading costs reliability — see §4. |
| `AI_TIMEOUT_MS` | `300000` | 5 minutes. Meal planning genuinely needs this. |
| `AI_TEMPERATURE` | runtime default | `0` for deterministic extraction. Leave unset if you want variety in generated recipes. |

A value of `AI_PROVIDER` that is neither `anthropic` nor `openai-compatible`
throws at startup rather than falling back, so a typo cannot silently send your
traffic — and your money — to the paid API.

## 4. Structured output is the whole problem

Every one of those eight call sites does `JSON.parse` on the model's output and
then validates fields by hand. Claude is reliable enough at "return raw JSON
only" that the prompt alone carries it. **A small local model is not.** It wraps
output in prose, emits the markdown fences it was explicitly told not to emit,
and trails commas.

So when `AI_JSON_MODE=json_schema` (the default), each call ships a JSON Schema
derived from the shape the code already validates, and the runtime compiles it
into a decoding constraint. Malformed JSON stops being discouraged and becomes
*unrepresentable*. The meal-plan schema goes further and pins `days` to exactly
7 and each day's `meals` to exactly 4 — the same contract the prompt states in
prose, except a constrained sampler cannot violate it.

**This is not optional in practice.** Published measurements put valid-JSON
rates for unconstrained small models as low as 61.5%, and one 2026 benchmark
found a 4B-class model at Q4_K_M wrapped its JSON in conversational commentary
in *100%* of runs. Without constrained decoding this feature appears to work in
testing and then fails unpredictably in use.

### What a schema does not buy you

Constrained decoding guarantees the response **parses**. It does not guarantee
the response is **correct**, and there is evidence the trade runs the other way:

- *The Structured Output Benchmark* (arXiv 2604.25359, April 2026) measured 21
  models. Structural metrics — JSON validity, path recall, type safety —
  cluster **above 0.95 for nearly every model**. Value accuracy tops out at
  **83.0%** on text. That 15–25 point gap between "valid" and "right" is the
  real number to plan around.
- *The Constraint Tax* (arXiv 2605.26128, May 2026) found hard schema decoding
  raised validity from 61.5% to 100% — while dropping answer accuracy from
  19.7% to 11.0%, and raising the rate of **wrong-but-schema-valid** output
  from 49.5% to 88.9%. (Measured on 0.5B–1.7B models; extrapolate upward with
  caution.)

In other words: turning on a schema converts loud failures into quiet ones. A
malformed response threw an error you could see. A schema-valid but nonsensical
meal plan gets saved to the database.

## 5. Choosing a model

**Pick on JSON reliability at a size your hardware can run, not on brand.** With
constrained decoding on, well-formedness is handled by the sampler no matter
which model you use, so the differentiator is entirely *semantic*: does it fill
the fields sensibly.

Practical guidance:

- **Below ~4B: don't.** A 1.7B model at Q4_K_M has been measured at 26% parse
  success, and LM Studio's own docs warn that sub-7B models often cannot handle
  structured output well. Constrained decoding will make its output parse; it
  will not make the meal plan edible.
- **4B–8B is the usable floor.** Good enough for recipe generation and text
  extraction. This is where the measured run in §7 sits.
- **12B–32B is where it gets genuinely comfortable**, particularly for meal
  planning, which is the hardest prompt in the app — seven days, four meals
  each, a nested recipe in most slots, and a rule about when to reference an
  existing household recipe instead.
- **Quantization matters more than you'd think.** The 4B-class failures above
  were quantization-sensitive; the same families behaved far better above
  Q4_K_M. Prefer **Q8_0 or better** if you have the memory.
- **On vLLM, prefer the `xgrammar` backend.** On nested schemas with a 32B
  model, xgrammar measured 97.1% schema accuracy against outlines' 76.4% — and
  OpenSlate's meal-plan schema is deeply nested.

### On "gemma4"

Worth stating plainly, because it is easy to assume a version number is a typo:
**`gemma4` is correct.** Gemma 4 was announced by Google DeepMind on 2026-03-31
and is Apache 2.0 licensed, and `gemma4` is a real model in the *official*
Ollama library — not a community upload. Official tags include:

```
gemma4:e2b    gemma4:e4b    gemma4:12b    gemma4:26b    gemma4:31b
gemma4:latest → gemma4:e4b
```

One correction, though: if you have `batiai/gemma4-26b:q4` pulled, that is a
**community rehost** under a third-party namespace. The official
`gemma4:26b` is the same 26B MoE and is what you should be pulling.

This is not a recommendation of Gemma over anything else. No head-to-head
structured-output benchmark of the current Gemma, Qwen and Mistral releases
appears to exist, and the sources that claim one family has "clean structured
output" are vendor-adjacent blogs rather than measurements. Gemma 4 appears here
because it is what was installed and measurable — see §7. Check the
[Berkeley Function Calling Leaderboard](https://gorilla.cs.berkeley.edu/leaderboard.html)
for current per-model structured-output and argument-accuracy scores before
committing.

## 6. Limitations

**PDF import does not work on the local path.** The OpenAI chat-completions
format has no document content block, so `extractFromPdf` throws a clear error
rather than silently dropping the file and asking the model to extract events
from an empty prompt. Convert to images first, or keep `AI_PROVIDER=anthropic`.

**Vision needs a vision model.** `extractFromImage` and
`extractRecipeFromImage` send images as data URIs. A text-only model will fail
or hallucinate.

**The mobile recipe generator is a separate deployment.**
`supabase/functions/ai-recipe/` is a Deno edge function running on *Supabase's*
infrastructure, not yours. `AI_BASE_URL=http://localhost:11434/v1` there
resolves to the edge runtime's own loopback, and a LAN address like
`192.168.1.x` is not routable from it either. Neither fails at deploy time —
both fail at call time, on every recipe a mobile user generates. Local inference
on that path requires **either**:

- a public tunnel to the machine running the model (cloudflared, ngrok,
  tailscale funnel) — and then you must set `AI_API_KEY` and configure the
  runtime to enforce it, because that URL is otherwise an unauthenticated
  inference endpoint open to the internet; **or**
- self-hosting the whole Supabase stack on the same network as the model.

The web app has no such constraint: it runs on your server, so `localhost`
means what you expect.

**Ollama Cloud models do not support structured outputs.** Self-hosted only.

## 7. A measured run

Executed on this repo against a real Ollama install (Apple Silicon,
`gemma4:latest` = `gemma4:e4b`, Q4_K_M, `AI_TEMPERATURE=0`):

| Call | Wall clock | Result |
| --- | --- | --- |
| `generateRecipe` | **17.2 s** | Valid, sensible. A Mediterranean vegetarian lentil soup: 10 ingredients with correct quantity/unit splits, 6 coherent ordered steps, correct tags. |
| `generateMealPlan` | **229 s** | Passed every validation. Exactly 7 days, correct consecutive dates from the requested start, exactly 4 meals per day, and it correctly set `isExisting: true` with no nested recipe for the one household recipe it was given. |

Two things to take from that.

First, **it works** — including the meal plan, which is the call most likely to
fail and the most expensive to run on Claude.

Second, **look at the wall clock.** 229 seconds for a meal plan is not a
background job, it is a user staring at a spinner for nearly four minutes. That
is why `AI_TIMEOUT_MS` defaults to 5 minutes. On Vercel it would exceed the
function timeout well before it exceeded ours, which is another reason this path
is aimed at self-hosting.

And a representative quality defect, from that passing meal plan: one snack slot
had `title: "Italian Breadsticks and Dip"` while its nested `recipe.title` said
`"Quick Snack Combo"`. Schema-valid, saved without complaint, and wrong. That is
exactly the failure mode §4 describes, and it is what you are accepting.

## 8. Billing

Locally-hosted models are recorded as `local/<model>` and **priced at zero**.
They do not consume a household's monthly cost budget — you already paid for the
compute.

They *do* still consume per-call quotas. `reserveUsage` claims a call slot
before the call regardless of price, and the shared daily AI budget in
`households.settings.ai_generation_count` still applies. Local inference is
free, not unlimited. Token counts are still written to `usage_events`, so usage
history stays complete; only the dollar figure is zero.

> **One caveat worth being explicit about.** Zero pricing assumes `AI_BASE_URL`
> points at hardware you pay for. If you point it at a *paid* OpenAI-compatible
> hosted endpoint — Together, Groq, OpenRouter, an OpenAI-proper URL — that
> spend is real and the cost budget will not see it. That configuration is
> outside what this feature is for.

## 9. Reverting

Remove `AI_PROVIDER` (or set it to `anthropic`) and restart. There is no
migration, no stored state, and nothing to undo.
