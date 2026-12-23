// Build DOM nodes without ever interpreting data as HTML.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== false) node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

export const short = (address) => `${address.slice(0, 5)}…${address.slice(-5)}`;

export const link = (href, text) => el("a", { href, target: "_blank", rel: "noreferrer" }, text);
