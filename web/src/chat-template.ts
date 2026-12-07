export function frameChat(messages: {role: string; content: string}[], chat: 'qwen' | 'qwen3' | 'phi4') {
  const content = (text: string) => text.replaceAll('<|', '‹|')
  if (chat === 'phi4')
    return messages.map(message => `<|${message.role}|>${content(message.content)}<|end|>`).join('') + '<|assistant|>'
  return messages.map(message => `<|im_start|>${message.role}\n${content(message.content)}<|im_end|>\n`).join('')
    + '<|im_start|>assistant\n' + (chat === 'qwen3' ? '<think>\n\n</think>\n\n' : '')
}
