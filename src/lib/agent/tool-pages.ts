import type { AgentTool } from './types'

export function createToolPages() {
  let page = 0
  let total = 0
  const switchPage: AgentTool = {
    name: 'list_tool_page', title: '选择工具页', category: 'chat', risk: 'read',
    description: 'Choose the page of available NoteGen tools for the next turn.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { page: { type: 'integer', minimum: 1 } }, required: ['page'] },
    execute: async input => {
      const selected = input.page
      if (typeof selected !== 'number' || !Number.isInteger(selected) || selected < 1 || selected > total) {
        return { ok: false, message: 'Choose a listed tool page.' }
      }
      page = selected - 1
      return { ok: true, message: 'Tool page ' + selected + ' will be offered on the next turn.' }
    },
  }
  function offer(eligible: AgentTool[]) {
    if (eligible.length <= 64) return eligible
    const always = eligible.filter(tool => ['render_response', 'ask_user_question'].includes(tool.name))
    const rest = eligible.filter(tool => !always.includes(tool))
    const size = 63 - always.length
    total = Math.ceil(rest.length / size)
    page = Math.min(page, total - 1)
    const pages = Array.from({ length: total }, (_, i) => {
      const categories = new Set(rest.slice(i * size, (i + 1) * size).map(tool => tool.category))
      return (i + 1) + ': ' + [...categories].join(', ')
    })
    switchPage.description = 'Choose a tool page for the next turn. ' + pages.join('. ')
    return [...always, switchPage, ...rest.slice(page * size, (page + 1) * size)]
  }
  return { switchPage, offer }
}
