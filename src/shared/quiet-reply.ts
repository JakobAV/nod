export const isQuietReply = (value: string) =>
  /^\s*`?NO_REPLY`?(?!@)(?:\b|$)/i.test(value) ||
  (value.trim().length <= 200 && /\bNO_REPLY\b(?!@)/i.test(value));

export const isNoReplyMarker = (value: string) =>
  /^[\s`*_"'“”‘’]*NO_REPLY[\s`*_"'“”‘’.]*$/i.test(value);

export const endsWithNoReplyLine = (value: string) =>
  /^[ \t`*_"'“”‘’]*NO_REPLY[\s`*_"'“”‘’.]*(?![\s\S])/im.test(value);

export const mixesNoReply = (value: string) =>
  !isNoReplyMarker(value) &&
  (isQuietReply(value) || /[^\p{L}\p{N}]NO_REPLY[\s`*_"'“”‘’.]*$/iu.test(value));
