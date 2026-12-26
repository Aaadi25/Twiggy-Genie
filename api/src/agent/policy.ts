import type { Allergen, Diet } from '../lib/rules.js';
import { readQuery } from '../services/catalog.js';

/**
 * Decisions that must not depend on a language model: did the user say yes, and is the request
 * clear enough to act on? Plain word lists, so they are easy to test and explain.
 */
const words = (text: string) =>
  text.toLowerCase().normalize('NFKC').replace(/['’]/g, '').split(/[^\p{L}\p{M}\p{N}👍]+/u).filter(Boolean);

const YES = new Set(('yes yeah yep yup ya sure ok okay confirm confirmed proceed done haan han haa ha ji bilkul theek thik '
  + 'pakka हाँ हां जी ठीक 👍').split(' '));
const YES_PHRASES = /\b(go ahead|do it|place (it|the order|my order|order)|order it|book it|kar ?do|kardo|mangwa ?do|laga ?do)\b/;
const NEUTRAL = new Set(('please pls it the my this that order place now go ahead do book kar kardo mangwa laga dijiye do hai '
  + 'thanks thank you bhai yaar i am im want to really absolutely definitely and of course sounds good great perfect again '
  + 'है कर दो').split(' '));

/** True only if every word fits a plain yes. "Yes, but make it two" is a change, not a yes. */
export function isYes(text: string): boolean {
  if (text.includes('?')) return false;
  const list = words(text);
  // Hinglish "do" is both "give" and "two": "do kar do" means "make it two", not "do it".
  if (/\bdo (kar|kardo|mangwa|laga|order|book)\b/.test(list.join(' '))) return false;
  return list.length > 0 && list.length <= 12
    && (list.some((w) => YES.has(w)) || YES_PHRASES.test(list.join(' ')))
    && list.every((w) => YES.has(w) || NEUTRAL.has(w));
}

export const wantsCancel = (text: string) => /\b(cancel|cancelled|radd)\b|रद्द|कैंसल/i.test(text);

/** Points at past orders, so the user's order history says what is meant. */
const USUAL = /\b(usual|same as (last|before)|last (time|order)|order again|hamesha wala|wahi wala|phir se wahi|pichl[ai])\b/i;

export type Decision = 'confirm' | 'ask' | 'act';

/** Words that point at something said before. */
const REFERENCE = /^\s*(and\s+)?(make (it|that|them)|change (it|that)|same|one more|another|double|swap|replace|remove (it|that)|less|more|(ek|do|teen) kar)\b/i;

/** Ask versus act. See "Ask or act" in ARCHITECTURE.md. */
export function decide(text: string, now: { pending: boolean; cartItems: number; hasHistory: boolean; justAsked: boolean; hasUsual?: boolean }): Decision {
  if (now.pending && isYes(text)) return 'confirm';
  if (now.justAsked) return 'act'; // one question is enough: work with whatever the user answered
  if (USUAL.test(text)) return now.hasUsual ? 'act' : 'ask';
  const nothingBefore = now.cartItems === 0 && !now.hasHistory;
  if (nothingBefore && REFERENCE.test(text)) return 'ask'; // "make it two": two of what?
  const q = readQuery(text);
  const hasFilter = q.avoid.length > 0 || q.maxPrice !== undefined || q.maxEta !== undefined || q.spicy || q.veg || q.jain;
  if (nothingBefore && q.tokens.length === 0 && !hasFilter) return 'ask'; // "something nice"
  return 'act';
}

export interface Limits { avoid: Allergen[]; diet?: Diet; budget?: number }

/** Limits the user states in chat are remembered here and added to tool calls by code. */
export function mergeLimits(old: Limits, text: string): Limits {
  const q = readQuery(text);
  const diet = /\b(?:i am|i'?m|im|main|mai|mein)\s+(?:a\s+|an\s+)?(?:pure\s+|strict\s+)?(vegetarian|veg|shakahari|jain|eggetarian)\b/i.exec(text)?.[1]?.toLowerCase();
  return {
    avoid: [...new Set([...old.avoid, ...(q.avoid as Allergen[])])],
    diet: diet === 'jain' || diet === 'eggetarian' ? diet : diet ? 'veg' : old.diet,
    budget: q.maxPrice ?? old.budget,
  };
}

/**
 * True if a reply does not end like a finished answer, for example "I found" or "What are you craving? You".
 * Closing quotes and markdown after the last sentence are fine, and so is an emoji or a bracket at the end.
 */
export const looksCut = (text: string) => !/[.!?…।)\]\p{Extended_Pictographic}][\s"'”’*_`\u200d\ufe0f]*$/u.test(text);

export type Language = 'English' | 'Hinglish' | 'Hindi';

/** Words that also exist in English ("do", "main", "me", "to", "hi") prove nothing, so they are left out. */
const HINGLISH = new Set(('kuch kuchh chahiye chaiye mujhe mujhko muje nahi nahin nai mat hai hain hoon hu ho hoga tha thi kar karo kardo karna kijiye '
  + 'haan han haa ji bilkul theek thik accha acha achha andar khila khilao khana khana khaunga mangwa mangwao mangao laga lagao dijiye '
  + 'dena dikhao dikha batao bata bhai yaar aur ya wala wali wale vala vali ka ki ke ko se mein kya kyu kyun kaise kitna kitne kitni '
  + 'kaunsa kab kahan abhi jaldi thoda thodi zyada jyada teekha tikha meetha bina hatao hata nikalo ek teen mera meri mere apna '
  + 'hamesha wahi pichla pichli phir bhook bhookh lagi sasta sasti raha rahi bhi sirf shakahari mungfali').split(' '));
const ENGLISH = new Set(('a an the i im my is are was it its that this these those something anything some any what which where when how can could '
  + 'would will want need get give show find make add remove change with without and or but not no in on at of for from under below '
  + 'less more than have has am you your').split(' '));

/** The language to answer in. Short neutral texts ("ok", "masala dosa") keep the language of the chat so far. */
export function replyLanguage(text: string, before: Language = 'English'): Language {
  if (/\p{Script=Devanagari}/u.test(text)) return 'Hindi';
  const list = words(text);
  if (list.some((w) => HINGLISH.has(w))) return 'Hinglish';
  return list.some((w) => ENGLISH.has(w)) ? 'English' : before;
}
