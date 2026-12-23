// Turning what a player types into contract arguments, and results into text.

import { fromHex, toHex } from "../../client/hex.js";

/** Parse one form field according to the contract's spec type. */
export function parseArgument(type, text, size) {
  const value = text.trim();
  if (/^scSpecType[UI]\d+$/.test(type)) {
    if (!/^-?\d+$/.test(value)) throw new Error(`"${value}" is not a whole number.`);
    return /32$/.test(type) ? Number(value) : BigInt(value);
  }
  if (type === "scSpecTypeBytesN" || type === "scSpecTypeBytes") {
    const hex = value.replace(/^0x/, "");
    if (!/^([0-9a-f]{2})+$/i.test(hex) || (size && hex.length !== size * 2)) {
      throw new Error(`Expected ${size ?? "some"} bytes written in hexadecimal.`);
    }
    return fromHex(hex);
  }
  return value;
}

/** Show a contract result as text. */
export function show(value) {
  if (value === undefined || value === null) return "done";
  if (ArrayBuffer.isView(value)) return toHex(value);
  if (typeof value === "object") {
    return JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v));
  }
  return String(value);
}
