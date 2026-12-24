# data/word-frequency.txt

The 50,000 most frequent English words, one per line, most frequent first.
Rank is the line number.

**Source:** [hermitdave/FrequencyWords](https://github.com/hermitdave/FrequencyWords),
`content/2018/en/en_full.txt` — MIT licensed, derived from OpenSubtitles.

Subtitle-derived frequency measures words people *say aloud*, which is what
`src/quality.js` needs: the grader's job is to catch names built on words
nobody actually says. Print-corpus frequency would be a weaker proxy.

Regenerate with:

    curl -sSL "https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/en/en_full.txt" -o /tmp/en_full.txt
    awk 'NR<=50000 {print $1}' /tmp/en_full.txt > data/word-frequency.txt

The 50,000 cutoff is deliberate: `legwork` is rank 32,189 and `wend` is
65,808. It is the smallest round cutoff that keeps `legwork` attested while
leaving `wend` out — the exact discrimination the grader exists to make.
Changing it requires recalibrating the tier boundaries in `src/quality.js`
against the fixtures in `test/quality.test.js`.
