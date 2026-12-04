// Lets project write-ups mix text, images and video:
//   ![Caption](02.jpg)          → image from the project folder (no "./" needed), with a srcset
//   https://vimeo.com/123/abc   → on its own line, becomes a 16:9 player
//   LinkedIn post links         → one or more per paragraph, become a grid of posts
import { embedHtml, isVideoUrl, isLinkedInUrl, linkedInHtml } from './embed.mjs';

function walk(node, fn) {
  fn(node);
  node.children?.forEach((c) => walk(c, fn));
}

export default function remarkMedia() {
  return (tree) => {
    // ":::grid" … ":::" paragraphs wrap the images between them in a grid
    const wrap = (kids) => {
      const out = [];
      for (const k of kids) {
        const t = k.type === 'paragraph' && k.children?.length === 1 && k.children[0].type === 'text' ? k.children[0].value.trim() : '';
        if (t === ':::grid') out.push({ type: 'html', value: '<div class="img-grid">' });
        else if (t === ':::grid2') out.push({ type: 'html', value: '<div class="img-grid two">' });
        else if (t === ':::flush') out.push({ type: 'html', value: '<div class="img-flush">' });
        else if (t === ':::tall') out.push({ type: 'html', value: '<div class="img-tall">' });
        else if (t === ':::compare') out.push({ type: 'html', value: '<div class="compare">' });
        // ":::live" holds a poster image and a link; Detail.astro turns them into a click-to-load prototype
        else if (t === ':::live') out.push({ type: 'html', value: '<div class="live">' });
        else if (t === ':::') out.push({ type: 'html', value: '</div>' });
        else out.push(k);
      }
      return out;
    };
    tree.children = wrap(tree.children);
    walk(tree, (node) => {
      if (node.type === 'image' && !/^([a-z]+:|\/|\.)/i.test(node.url)) node.url = `./${node.url}`;
      // Write-up images sit in a column of at most 1100px, so size the srcset for that
      if (node.type === 'image') node.data = { ...node.data, hProperties: { sizes: '(max-width: 1100px) 100vw, 1100px', widths: [640, 1100, 1600, 2200] } };
      // "## Research / Headline" is a case-study section: small label, big headline, anchor named after the label
      const first = node.type === 'heading' && node.depth === 2 ? node.children[0] : null;
      if (first?.type === 'text' && first.value.includes(' / ')) {
        const [label, ...rest] = first.value.split(' / ');
        const span = (name, value) => ({ type: 'emphasis', data: { hName: 'span', hProperties: { className: [name] } }, children: [{ type: 'text', value }] });
        node.children = [span('sec-label', label), { type: 'text', value: ' ' }, span('sec-title', rest.join(' / ')), ...node.children.slice(1)];
        node.data = { ...node.data, hProperties: { id: label.toLowerCase().replace(/[^a-z0-9]+/g, '-') } };
      }
      if (node.type !== 'paragraph') return;
      // ![Alt](01.jpg "Caption") on its own line gets a visible caption
      const solo = node.children.length === 1 ? node.children[0] : null;
      if (solo?.type === 'image' && solo.title) {
        const caption = { type: 'emphasis', data: { hName: 'figcaption' }, children: [{ type: 'text', value: solo.title }] };
        solo.title = null;
        node.data = { ...node.data, hName: 'figure' };
        node.children.push(caption);
        return;
      }
      const parts = node.children.map((c) => (c.type === 'link' ? c.url : c.value ?? '')).join('\n').split(/\s+/).filter(Boolean);
      if (parts.length && parts.every(isLinkedInUrl)) {
        node.type = 'html';
        node.value = linkedInHtml([...new Set(parts)]);
        delete node.children;
        return;
      }
      if (node.children.length !== 1) return;
      const only = node.children[0];
      const url = only.type === 'link' ? only.url : only.type === 'text' ? only.value.trim() : '';
      if (/^https?:\/\/\S+$/.test(url) && isVideoUrl(url)) {
        node.type = 'html';
        node.value = embedHtml(url);
        delete node.children;
      }
    });
  };
}
