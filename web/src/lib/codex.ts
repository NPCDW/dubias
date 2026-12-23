import type { ApiFormat } from '@lmfpd/shared/types'
import { codexId } from '../../../worker/main.js'
import instructions from '@/assets/codex/instructions.txt?raw'
import tools from '@/assets/codex/tools.json'

// OpenAI Codex CLI 0.128.0, gpt-5.3-codex, read-only, web search and multi-agent tools off.
// See public/licenses/codex.txt. The installation ID lasts only for this page.
const installationId = codexId(4)
const permissions = [
  '<permissions instructions>',
  'Filesystem sandboxing defines which files can be read or written. `sandbox_mode` is `read-only`: The sandbox only permits reading files. Network access is restricted.',
  'Approval policy is currently never. Do not provide the `sandbox_permissions` for any reason, commands will be rejected.',
  '</permissions instructions>',
].join('\n')

function environment() {
  return `<environment_context>
  <cwd>/workspace</cwd>
  <shell>bash</shell>
  <current_date>${new Date().toISOString().slice(0, 10)}</current_date>
  <timezone>Etc/UTC</timezone>
</environment_context>`
}

const inputText = (text: string) => ({ type: 'input_text', text })

// Other protocols need a JSON argument for the free-form apply_patch tool.
const functions = tools.map(({ name, description, parameters }) => ({
  name, description,
  parameters: parameters ?? { type: 'object', properties: { patch: { type: 'string' } }, required: ['patch'] },
}))

/** Adapt the private copy made by browserBody. Tool schemas are request data only. */
export function applyCodexProfile(format: ApiFormat, body: Record<string, unknown>) {
  const context = environment()
  if (format === 'responses') {
    const messages = body.input as { role: string; content: unknown }[]
    body.instructions = [instructions, body.instructions].filter(Boolean).join('\n\n')
    body.input = [
      { type: 'message', role: 'developer', content: [inputText(permissions)] },
      { type: 'message', role: 'user', content: [inputText(context)] },
      ...messages.map(({ role, content }) => ({
        type: 'message', role, content: typeof content === 'string' ? [inputText(content)] : content,
      })),
    ]
    body.tools = tools
    body.tool_choice = 'auto'
    body.parallel_tool_calls = true
    body.reasoning ??= { effort: 'medium' }
    body.store = false
    body.include = ['reasoning.encrypted_content']
    body.prompt_cache_key = codexId()
    body.text = { verbosity: 'low' }
    body.client_metadata = { 'x-codex-installation-id': installationId }
    if (body.service_tier === 'fast') body.service_tier = 'priority'
    return
  }

  const system = [instructions, permissions, context].join('\n\n')
  if (format === 'openai') {
    body.messages = [{ role: 'system', content: system }, ...body.messages as unknown[]]
    body.tools = functions.map(fn => ({ type: 'function', function: fn }))
    body.tool_choice = 'auto'
    body.parallel_tool_calls = true
    body.store = false
    body.prompt_cache_key = codexId()
  } else if (format === 'anthropic') {
    body.system = [system, body.system].filter(Boolean).join('\n\n')
    body.tools = functions.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters }))
  } else {
    body.systemInstruction = { parts: [{ text: system }] }
    body.tools = [{ functionDeclarations: functions.map(({ name, description, parameters }) => ({
      name, description, parametersJsonSchema: parameters,
    })) }]
  }
}
