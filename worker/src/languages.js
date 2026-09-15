const languages = Object.freeze({
  python: freezeLanguage({
    id: "python",
    image: "coding-runner-python:3.13",
    filename: "solution.py",
    compile: null,
    run: ["python3", "/workspace/solution.py"]
  }),
  cpp: freezeLanguage({
    id: "cpp",
    image: "coding-runner-cpp:14",
    filename: "solution.cpp",
    compile: [
      "g++",
      "/workspace/solution.cpp",
      "-O2",
      "-std=c++20",
      "-o",
      "/workspace/solution"
    ],
    run: ["/workspace/solution"]
  })
});

export class UnsupportedLanguageError extends Error {
  constructor(language) {
    super(`Unsupported language: ${language}`);
    this.name = "UnsupportedLanguageError";
    this.code = "UNSUPPORTED_LANGUAGE";
  }
}

export function getLanguage(language) {
  const configuration = languages[language];
  if (!configuration) {
    throw new UnsupportedLanguageError(language);
  }
  return configuration;
}

function freezeLanguage(configuration) {
  if (configuration.compile) {
    Object.freeze(configuration.compile);
  }
  Object.freeze(configuration.run);
  return Object.freeze(configuration);
}
