/** Match explicit source tags, never renderer/source ordinal coincidence. */
export function collectBounds(operatorList, reader, prefix, pageNumber, OPS) {
  if (!reader)
    throw Object.assign(new Error("missingBounds"), { uiKey: "missingBounds" });
  const frames = [],
    path = [`p${pageNumber}`],
    counts = new Map(),
    result = new Map();
  for (let i = 0; i < operatorList.fnArray.length; i++) {
    const fn = operatorList.fnArray[i],
      args = operatorList.argsArray[i];
    if (fn === OPS.beginMarkedContent || fn === OPS.beginMarkedContentProps) {
      const tag = typeof args[0] === "string" ? args[0] : args[0]?.name;
      if (tag?.startsWith(prefix + "_")) {
        const sid = tag.slice(prefix.length + 1);
        const base = `${path.at(-1)}/${sid}`;
        const ordinal = (counts.get(base) || 0) + 1;
        counts.set(base, ordinal);
        const key = `${base}:${ordinal}`;
        path.push(key);
        frames.push(true);
        result.set(
          key,
          reader.isEmpty(i)
            ? null
            : [reader.minX(i), reader.minY(i), reader.maxX(i), reader.maxY(i)],
        );
      } else frames.push(false);
    } else if (fn === OPS.endMarkedContent) {
      if (frames.pop()) path.pop();
    }
  }
  return result;
}

export function pixelDifference(first, second) {
  const a = first
    .getContext("2d")
    .getImageData(0, 0, first.width, first.height).data;
  const b = second
    .getContext("2d")
    .getImageData(0, 0, second.width, second.height).data;
  let pixels = 0,
    maxChannel = 0;
  for (let i = 0; i < a.length; i += 4) {
    let differs = false;
    for (let c = 0; c < 4; c++) {
      const d = Math.abs(a[i + c] - b[i + c]);
      maxChannel = Math.max(maxChannel, d);
      differs ||= d !== 0;
    }
    pixels += +differs;
  }
  return { pixels, maxChannel, total: a.length / 4 };
}
