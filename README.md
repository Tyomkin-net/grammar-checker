# grammar-checker

GrammarFix is a small web page that checks English grammar and spelling (US and UK), suggests synonyms for repeated words, and shows writing statistics.

## Run it

Open `index.html` in a browser. There is nothing to install or build.

## How it works

- Grammar and spelling come from the public [LanguageTool](https://languagetool.org) API. The free service allows 20,000 characters per check and 20 checks per minute.
- Synonyms come from [Datamuse](https://www.datamuse.com/api/).
- The vocabulary score is the share of unique words, averaged over 50-word stretches. Readability is the Flesch Reading Ease score.

## Privacy

The text you check is sent to LanguageTool, and repeated words are sent to Datamuse. With **Auto-check** on, text is sent shortly after you stop typing.
