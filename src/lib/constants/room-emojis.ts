/**
 * Curated emoji catalog for DuoVerse in-game room chat.
 * Zero extra bundle dependencies; keyword-searchable and grouped for fast in-match use.
 */

export type EmojiCategoryId =
  | "recent"
  | "quick"
  | "faces"
  | "gaming"
  | "hands"
  | "hearts";

export interface EmojiEntry {
  char: string;
  label: string;
  keywords: readonly string[];
  category: Exclude<EmojiCategoryId, "recent" | "quick">;
}

export const QUICK_REACTIONS = ["🔥", "😂", "👏", "😮", "❤️", "🎯"] as const;

export const ROOM_EMOJI_CATALOG: readonly EmojiEntry[] = [
  // Faces & reactions
  { char: "😄", label: "Grin", keywords: ["happy", "smile", "joy", "glhf"], category: "faces" },
  { char: "😂", label: "Laugh", keywords: ["lol", "haha", "funny", "lmao"], category: "faces" },
  { char: "🤣", label: "Rofl", keywords: ["laugh", "haha", "funny"], category: "faces" },
  { char: "😊", label: "Warm smile", keywords: ["nice", "kind", "thanks"], category: "faces" },
  { char: "😎", label: "Cool", keywords: ["pro", "win", "chill", "clutch"], category: "faces" },
  { char: "🤩", label: "Starstruck", keywords: ["wow", "amazing", "awesome"], category: "faces" },
  { char: "🥳", label: "Party", keywords: ["celebrate", "win", "gg", "yay"], category: "faces" },
  { char: "😏", label: "Smirk", keywords: ["cheeky", "trap", "move"], category: "faces" },
  { char: "🤔", label: "Thinking", keywords: ["hmm", "wait", "strategy"], category: "faces" },
  { char: "🤨", label: "Raised eyebrow", keywords: ["sus", "really", "wait"], category: "faces" },
  { char: "😮", label: "Surprised", keywords: ["wow", "whoa", "oh", "shock"], category: "faces" },
  { char: "🤯", label: "Mind blown", keywords: ["insane", "crazy", "genius"], category: "faces" },
  { char: "😅", label: "Close call", keywords: ["whew", "lucky", "sweat", "oops"], category: "faces" },
  { char: "😬", label: "Nervous", keywords: ["uhoh", "oops", "yikes", "tight"], category: "faces" },
  { char: "😱", label: "Gasp", keywords: ["no", "omg", "panic", "shock"], category: "faces" },
  { char: "😭", label: "Crying", keywords: ["sad", "loss", "rip", "funny"], category: "faces" },
  { char: "😤", label: "Determined", keywords: ["focus", "rematch", "ready"], category: "faces" },
  { char: "😴", label: "Sleepy", keywords: ["tired", "brb", "slow"], category: "faces" },
  { char: "🫡", label: "Salute", keywords: ["respect", "gg", "yes", "ok"], category: "faces" },
  { char: "🫣", label: "Peeking", keywords: ["shy", "scared", "watch"], category: "faces" },
  { char: "😇", label: "Innocent", keywords: ["who me", "oops", "angel"], category: "faces" },
  { char: "🫠", label: "Melting", keywords: ["oops", "rip", "over"], category: "faces" },
  { char: "😉", label: "Wink", keywords: ["nice", "hint", "playful"], category: "faces" },
  { char: "🙃", label: "Upside down", keywords: ["silly", "oof", "classic"], category: "faces" },
  { char: "😈", label: "Mischievous", keywords: ["evil", "trap", "checkmate"], category: "faces" },
  { char: "🥸", label: "Incognito", keywords: ["bluff", "secret", "sneaky"], category: "faces" },
  { char: "😵‍💫", label: "Dizzy", keywords: ["confused", "memory", "lost"], category: "faces" },
  { char: "🤗", label: "Hug", keywords: ["friend", "duo", "thanks"], category: "faces" },

  // Gaming & tabletop
  { char: "🎮", label: "Controller", keywords: ["game", "play", "gg"], category: "gaming" },
  { char: "🎲", label: "Dice", keywords: ["luck", "board", "roll", "random"], category: "gaming" },
  { char: "♟️", label: "Chess", keywords: ["strategy", "board", "move"], category: "gaming" },
  { char: "🎯", label: "Bullseye", keywords: ["target", "perfect", "clutch", "hit"], category: "gaming" },
  { char: "🏆", label: "Trophy", keywords: ["win", "champ", "victory", "gg"], category: "gaming" },
  { char: "🥇", label: "Gold medal", keywords: ["first", "win", "best"], category: "gaming" },
  { char: "👑", label: "Crown", keywords: ["king", "queen", "boss", "win"], category: "gaming" },
  { char: "⚡", label: "Bolt", keywords: ["fast", "quick", "speed", "zap"], category: "gaming" },
  { char: "🔥", label: "Fire", keywords: ["lit", "streak", "hot", "amazing"], category: "gaming" },
  { char: "💥", label: "Boom", keywords: ["clutch", "slam", "win", "pow"], category: "gaming" },
  { char: "🧠", label: "Big brain", keywords: ["smart", "genius", "strategy", "iq"], category: "gaming" },
  { char: "⏱️", label: "Timer", keywords: ["wait", "hurry", "time", "fast"], category: "gaming" },
  { char: "🎉", label: "Confetti", keywords: ["party", "win", "gg", "yay"], category: "gaming" },
  { char: "🚀", label: "Rocket", keywords: ["go", "fast", "lets go"], category: "gaming" },
  { char: "🛡️", label: "Shield", keywords: ["block", "defend", "save"], category: "gaming" },
  { char: "⚔️", label: "Swords", keywords: ["duel", "rematch", "vs", "battle"], category: "gaming" },
  { char: "🧩", label: "Puzzle", keywords: ["memory", "match", "think"], category: "gaming" },
  { char: "🎪", label: "Showtime", keywords: ["fun", "play"], category: "gaming" },
  { char: "☕", label: "Coffee", keywords: ["brb", "break", "chill", "wait"], category: "gaming" },
  { char: "🎧", label: "Headset", keywords: ["voice", "call", "mic", "party"], category: "gaming" },
  { char: "🌙", label: "Moon", keywords: ["night", "memory", "chill"], category: "gaming" },
  { char: "⭐", label: "Star", keywords: ["nice", "memory", "best", "pro"], category: "gaming" },

  // Hands & gestures
  { char: "👋", label: "Wave", keywords: ["hi", "hello", "hey", "bye"], category: "hands" },
  { char: "👏", label: "Clap", keywords: ["gg", "nice", "bravo", "well played"], category: "hands" },
  { char: "🙌", label: "Celebrate", keywords: ["yay", "yes", "win", "lets go"], category: "hands" },
  { char: "👍", label: "Thumbs up", keywords: ["ok", "yes", "good", "nice"], category: "hands" },
  { char: "👎", label: "Thumbs down", keywords: ["no", "oof", "bad"], category: "hands" },
  { char: "🤝", label: "Handshake", keywords: ["gg", "respect", "deal", "fair"], category: "hands" },
  { char: "🙏", label: "Please", keywords: ["thanks", "lucky", "rematch", "pls"], category: "hands" },
  { char: "✌️", label: "Peace", keywords: ["gg", "bye", "chill", "two"], category: "hands" },
  { char: "🤞", label: "Fingers crossed", keywords: ["luck", "hope", "glhf"], category: "hands" },
  { char: "💪", label: "Strong", keywords: ["power", "lets go", "ready", "clutch"], category: "hands" },
  { char: "🫶", label: "Heart hands", keywords: ["love", "duo", "thanks", "friend"], category: "hands" },
  { char: "👊", label: "Fist bump", keywords: ["bro", "duo", "respect", "gg"], category: "hands" },
  { char: "👌", label: "OK", keywords: ["perfect", "clean", "nice", "good"], category: "hands" },
  { char: "🫡", label: "Respect", keywords: ["sir", "yes", "ready"], category: "hands" },

  // Hearts & sparks
  { char: "❤️", label: "Heart", keywords: ["love", "duo", "thanks", "like"], category: "hearts" },
  { char: "🧡", label: "Amber heart", keywords: ["love", "brass", "warm"], category: "hearts" },
  { char: "🩵", label: "Teal heart", keywords: ["love", "cyan", "duo"], category: "hearts" },
  { char: "💗", label: "Pink heart", keywords: ["love", "duo", "cute"], category: "hearts" },
  { char: "💯", label: "100", keywords: ["perfect", "facts", "agree", "gg"], category: "hearts" },
  { char: "✨", label: "Sparkles", keywords: ["clean", "nice", "wow", "shine"], category: "hearts" },
  { char: "🌟", label: "Glow star", keywords: ["star", "win", "amazing"], category: "hearts" },
  { char: "💎", label: "Diamond", keywords: ["gem", "rare", "memory", "clutch"], category: "hearts" },
  { char: "🍀", label: "Clover", keywords: ["luck", "glhf", "lucky", "memory"], category: "hearts" },
  { char: "💫", label: "Dizzy star", keywords: ["wow", "magic", "clutch"], category: "hearts" },
  { char: "🎶", label: "Vibe", keywords: ["music", "chill", "fun"], category: "hearts" },
  { char: "🫡", label: "GG", keywords: ["gg", "salute"], category: "hearts" },
];

const EMOJI_CHAR_SET = new Set(ROOM_EMOJI_CATALOG.map((item) => item.char));
const PICTOGRAPH_REGEX = /\p{Extended_Pictographic}/u;

/**
 * Returns true when a message consists solely of 1–3 emoji graphemes (whitespace ignored),
 * allowing chat bubbles to render oversized "jumbo emoji" stickers cleanly.
 */
export function isPureEmojiMessage(text: string): boolean {
  const compact = text.replace(/\s+/g, "");
  if (!compact) return false;

  const segments: string[] = [];
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    for (const part of segmenter.segment(compact)) {
      segments.push(part.segment);
      if (segments.length > 3) return false;
    }
  } else {
    for (const ch of Array.from(compact)) {
      segments.push(ch);
      if (segments.length > 3) return false;
    }
  }

  return (
    segments.length >= 1 &&
    segments.length <= 3 &&
    segments.every((seg) => EMOJI_CHAR_SET.has(seg) || PICTOGRAPH_REGEX.test(seg))
  );
}

export function searchRoomEmojis(query: string): readonly EmojiEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return ROOM_EMOJI_CATALOG;
  const seen = new Set<string>();
  return ROOM_EMOJI_CATALOG.filter((entry) => {
    if (seen.has(entry.char)) return false;
    const hit =
      entry.char === q ||
      entry.label.toLowerCase().includes(q) ||
      entry.category.includes(q) ||
      entry.keywords.some((kw) => kw.includes(q));
    if (hit) seen.add(entry.char);
    return hit;
  });
}

export function getEmojisByCategory(
  category: Exclude<EmojiCategoryId, "recent">,
): readonly EmojiEntry[] {
  if (category === "quick") {
    return QUICK_REACTIONS.map((char) => {
      const match = ROOM_EMOJI_CATALOG.find((item) => item.char === char);
      return match ?? { char, label: char, keywords: [], category: "gaming" };
    });
  }
  const seen = new Set<string>();
  return ROOM_EMOJI_CATALOG.filter((item) => {
    if (item.category !== category || seen.has(item.char)) return false;
    seen.add(item.char);
    return true;
  });
}
