interface Node {
  type: string
  value?: string
  name?: string
  attributes?: []
  children?: Node[]
}

// The Markdown compiler drops raw HTML, so keep native disclosures as JSX nodes.
export function remarkDetails() {
  return (tree: Node) => {
    if (!tree.children) return
    const output: Node[] = []
    const stack: Node[] = []
    const append = (node: Node) => (stack.at(-1)?.children ?? output).push(node)
    for (const node of tree.children) {
      if (node.type !== 'html' || !/^<\/?(?:details|summary)\b/.test(node.value ?? '')) {
        append(node)
        continue
      }
      for (const tag of node.value!.trim().split(/\n+/)) {
        if (tag === '<details>') {
          const details: Node = {
            type: 'mdxJsxFlowElement',
            name: 'details',
            attributes: [],
            children: [],
          }
          append(details)
          stack.push(details)
        } else if (tag === '</details>') {
          if (!stack.pop()) throw new Error('Unmatched closing details tag')
        } else {
          const summary = tag.match(/^<summary>(.+)<\/summary>$/)
          if (!summary || !stack.length) throw new Error(`Invalid disclosure markup: ${tag}`)
          append({
            type: 'mdxJsxFlowElement',
            name: 'summary',
            attributes: [],
            children: [{ type: 'text', value: summary[1] }],
          })
        }
      }
    }
    if (stack.length) throw new Error('Unclosed details tag')
    tree.children = output
  }
}
