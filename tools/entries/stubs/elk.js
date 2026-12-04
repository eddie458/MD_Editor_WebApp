// Stands in for elkjs, Mermaid's optional ELK layout engine. ELK is not bundled: it is large
// and under EPL-2.0/GPL-3.0. Diagrams use Mermaid's standard layout instead; only a diagram
// that asks for `layout: elk` shows this message.
export default class ELK {
  layout() {
    return Promise.reject(new Error('This diagram asks for the ELK layout, which MD Editor does not include. Remove "layout: elk" to use the standard layout.'));
  }
}
