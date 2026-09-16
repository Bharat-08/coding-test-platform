import React from "react";
import ReactMarkdown from "react-markdown";

const ALLOWED_ELEMENTS = [
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "ul",
  "ol",
  "li",
  "strong",
  "em",
  "a",
  "code",
  "pre",
  "blockquote",
  "hr",
  "br",
  "img"
];

export default function MarkdownPreview({ markdown = "", className = "" }) {
  return (
    <div className={["markdown-preview", className].filter(Boolean).join(" ")}>
      <ReactMarkdown
        allowedElements={ALLOWED_ELEMENTS}
        skipHtml
        urlTransform={transformUrl}
        components={{
          a: SafeLink,
          img: SafeImage
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}

function SafeImage({ node: _node, src, alt = "", ...props }) {
  if (!isAbsoluteHttpsUrl(src)) return <span>{alt}</span>;

  return (
    <img
      {...props}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      src={src}
    />
  );
}

function SafeLink({ node: _node, href, children, ...props }) {
  if (!isSafeLink(href)) return <span>{children}</span>;

  return (
    <a {...props} href={href} rel="noreferrer noopener">
      {children}
    </a>
  );
}

function transformUrl(url, key) {
  if (key === "src") return isAbsoluteHttpsUrl(url) ? url : "";
  if (key === "href") return isSafeLink(url) ? url : "";
  return "";
}

function isAbsoluteHttpsUrl(value) {
  if (!value) return false;

  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function isSafeLink(value) {
  if (!value) return false;
  if (value.startsWith("//")) return false;
  if (value.startsWith("/")) return true;
  if (value.startsWith("#")) return true;

  if (!/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(value)) return true;

  try {
    const protocol = new URL(value).protocol;
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}
