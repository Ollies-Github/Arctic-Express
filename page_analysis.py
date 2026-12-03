"""Compute word frequencies over a specified publisher page."""

import hashlib
import re
import unicodedata
from collections import Counter
from html.parser import HTMLParser
from urllib.parse import parse_qs, unquote, urlencode, urlsplit


ARTICLE_METHOD = "Wikipedia article paragraphs and headings, excluding tables, citations and reference sections"
EXTRACTED_METHOD = "Keenable's complete main-text extraction, with link destinations and image markup removed"
TOKEN_METHOD = "Unicode letters and internal apostrophes, case-folded, with hyphens splitting words"
WORDS = re.compile(r"[^\W\d_]+(?:'[^\W\d_]+)*")


class ArticleText(HTMLParser):
    BLOCKS = {"p", "h2", "h3", "h4", "h5", "h6"}
    SKIP_TAGS = {"aside", "figure", "footer", "nav", "script", "style", "table"}
    SKIP_CLASSES = {
        "hatnote", "metadata", "mw-editsection", "mw-references-wrap", "navbox", "reference",
        "reflist", "shortdescription", "toc",
    }
    END_SECTIONS = {"bibliography", "external_links", "further_reading", "notes", "references", "see_also"}
    VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param",
                 "source", "track", "wbr"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.ignored = []
        self.block = None
        self.back_matter = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        hidden = set((attrs.get("class") or "").split()) & self.SKIP_CLASSES or "hidden" in attrs
        if self.ignored:
            if tag not in self.VOID_TAGS:
                self.ignored.append(tag)
            return
        if tag in self.SKIP_TAGS or hidden:
            if tag not in self.VOID_TAGS:
                self.ignored.append(tag)
            return
        if tag == "h2":
            self.back_matter = (attrs.get("id") or "").casefold() in self.END_SECTIONS
        if tag in self.BLOCKS and not self.back_matter:
            self.block = tag
            self.parts.append("\n")
        if tag == "br" and self.block:
            self.parts.append(" ")

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in self.VOID_TAGS:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if self.ignored:
            if tag in self.ignored:
                index = len(self.ignored) - 1 - self.ignored[::-1].index(tag)
                del self.ignored[index:]
            return
        if tag == self.block:
            self.block = None

    def handle_data(self, text):
        if self.block and not self.ignored:
            self.parts.append(text)


def wikipedia_endpoint(url):
    split = urlsplit(url)
    if not re.fullmatch(r"[a-z0-9-]+\.wikipedia\.org", split.hostname or ""):
        return None
    title = unquote(split.path.removeprefix("/wiki/"))
    if not split.path.startswith("/wiki/") or not title:
        return None
    query = parse_qs(split.query)
    oldid = query.get("oldid", [""])[0]
    target = {"oldid": oldid} if oldid.isdecimal() else {"page": title, "redirects": "1"}
    params = {"action": "parse", "prop": "text|revid", "format": "json", "formatversion": 2, **target}
    return f"https://{split.hostname}/w/api.php?{urlencode(params)}"


def article_text(markup):
    reader = ArticleText()
    reader.feed(markup)
    reader.close()
    return "".join(reader.parts)


def extract_plain_text(markdown):
    text = re.sub(r"!\[[^\]\n]*\]\([^\n]*?\)(?=\s|$)", " ", markdown)
    text = re.sub(r"\[([^\]\n]+)\]\([^\n]*?\)(?=\s|[.,;:!?)]|$)", r"\1", text)
    return re.sub(r"https?://[^\s<>]+", " ", text)


def rank_words(text, limit):
    normalized = unicodedata.normalize("NFC", text).replace("’", "'").casefold()
    counts = Counter(match.group() for match in WORDS.finditer(normalized))
    ranked = sorted(counts.items(), key=lambda item: (-item[1], item[0]))[:limit]
    rows = [{"rank": rank, "word": word, "frequency": count}
            for rank, (word, count) in enumerate(ranked, 1)]
    return rows, {
        "tokenization": TOKEN_METHOD,
        "tie_breaker": "alphabetical by normalized word",
        "tokens": counts.total(),
        "distinct_words": len(counts),
        "corpus_sha256": hashlib.sha256(text.encode()).hexdigest(),
    }
