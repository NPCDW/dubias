import type { ApiFormat } from '@lmfpd/shared/types'
import { codexId } from '../../../worker/main.js'
import baseInstructions from '@/assets/codex/instructions.txt?raw'
import tools from '@/assets/codex/tools.json'

// Codex CLI 0.180.0 exec, gpt-6.3-astra, read-only, web search, skills and subagents off.
// See public/licenses/codex.txt. The installation ID lasts only for this page.
const instructions = baseInstructions.trimEnd()
const installationId = codexId(4)
const permissions = [
  '<permissions instructions>',
  'Filesystem sandboxing defines which files can be read or written. `sandbox_mode` is `read-only`: The sandbox only permits reading files. Network access is restricted.',
  'Approval policy is currently never. Do not provide the `sandbox_permissions` for any reason, commands will be rejected.',
  '</permissions instructions>',
].join('\n')
const deferredTools = [
  '<tools>',
  'Deferred tool namespaces:',
  '- goals: Tools in the goals namespace.',
  '- message_user: Ask the user questions.',
  '</tools>',
].join('\n')

function environment() {
  return `<environment_context>
  <cwd>/workspace</cwd>
  <shell>bash</shell>
  <current_date>${new Date().toISOString().slice(0, 10)}</current_date>
  <timezone>Etc/UTC</timezone>
  <filesystem><workspace_roots><root>/workspace</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>
</environment_context>`
}

const inputText = (text: string) => ({ type: 'input_text', text })

function message(role: string, content: unknown) {
  return {
    type: 'message', id: `msg_${codexId()}`, role,
    content: typeof content === 'string' ? [inputText(content)] : content,
  }
}

// Other protocols need flat function names and a JSON argument for the free-form exec tool.
const functions = tools.flatMap(namespace => namespace.tools.map(tool => ({
  name: namespace.name === 'functions' ? tool.name : `${namespace.name}__${tool.name}`,
  description: tool.description,
  parameters: 'parameters' in tool ? tool.parameters : {
    type: 'object', properties: { code: { type: 'string' } }, required: ['code'], additionalProperties: false,
  },
})))

/** Adapt the private copy made by browserBody. Tool schemas are request data only. */
export function applyCodexProfile(format: ApiFormat, body: Record<string, unknown>) {
  const context = environment()
  if (format === 'responses') {
    const messages = body.input as { role: string; content: unknown }[]
    // The CLI sends the default model's tools and instructions as Responses Lite input items.
    body.input = [
      { type: 'additional_tools', id: `at_${codexId()}`, role: 'developer', tools },
      message('developer', [instructions, body.instructions].filter(Boolean).join('\n\n')),
      message('developer', [inputText(permissions), inputText(deferredTools)]),
      message('user', context),
      ...messages.map(({ role, content }) => message(role, content)),
    ]
    delete body.instructions
    body.tool_choice = 'auto'
    body.parallel_tool_calls = false
    body.reasoning = { effort: 'low', ...body.reasoning as object, context: 'all_turns' }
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
    body.parallel_tool_calls = false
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
