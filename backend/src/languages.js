export const RUNNABLE_LANGUAGES = Object.freeze(["python", "cpp"]);

const runnableLanguageSet = new Set(RUNNABLE_LANGUAGES);

export function isRunnableLanguage(language) {
  return runnableLanguageSet.has(language);
}
