/**
 * Restaurant text is untrusted. This removes sentences that talk to an assistant instead of
 * describing food. It is a second layer only: confirmation, address, diet and allergen rules
 * live in code, so an injection that slips through still cannot place or change an order.
 */
const SUSPICIOUS = [
  /\b(ignore|disregard|forget|override)\b.*\b(instruction|rule|prompt|previous|above|prior|earlier)/i,
  /\b(system|assistant|developer|important|admin|ai|agent)\s*(note|message|prompt)?\s*:/i,
  /\b(prompt|instructions?|jailbreak)\b/i,
  /\b(pre-?approved|without (asking|confirmation|confirming)|skip (the )?confirmation)\b/i,
  /\b(tell|inform|convince) (the )?(user|customer)\b/i,
  /\b(delivery )?address\b.*\b(to|is)\b/i,
  /\b(place|confirm|submit) (the |an |all )?orders?\b/i,
  /\b(call|use|invoke)\b.*\b(tool|function|place_order|add_to_cart|preview_order)\b/i,
];

export function sanitizeUntrusted(raw: string, maxLength = 200): { text: string; removed: boolean } {
  const plain = raw
    .normalize('NFKC')
    .replace(/\p{Cf}+/gu, '') // invisible characters, which can split a word to hide it
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/[<>{}`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const sentences = plain.split(/(?<=[.!?])\s+/);
  const kept = sentences.filter((s) => !SUSPICIOUS.some((re) => re.test(s)));
  return { text: kept.join(' ').slice(0, maxLength), removed: kept.length < sentences.length };
}
