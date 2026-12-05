/**
 * Read a picked XML file as text without losing anything.
 *
 * `File.text()` silently drops a byte order mark and replaces invalid bytes
 * with U+FFFD. The relocation tool promises a file that is identical apart from
 * the paths that were asked for, so both of those have to be prevented: the
 * mark is kept, and bytes that could not be handed back unchanged are refused.
 *
 * FileReader rather than `Blob.arrayBuffer()`: older Safari lacks the latter,
 * and this tool is meant to work on whatever phone is to hand.
 */
export function readXmlExactly(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
    reader.onload = () => {
      try {
        resolve(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(reader.result as ArrayBuffer));
      } catch (error) {
        reject(error);
      }
    };
    reader.readAsArrayBuffer(file);
  });
}

/** The download is named so it cannot be mistaken for the original. */
export function relocatedName(name: string): string {
  const dot = name.toLowerCase().endsWith('.xml') ? name.length - 4 : name.length;
  return `${name.slice(0, dot)}-relocated.xml`;
}
