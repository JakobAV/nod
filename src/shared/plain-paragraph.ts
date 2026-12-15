export function isPlainParagraph(text: string) {
  return /^\p{L}[\p{L}\p{M}\p{N} ,.!?;:'"’“”()…—-]*$/u.test(text) && !/www\./i.test(text);
}
