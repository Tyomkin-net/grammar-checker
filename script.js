const textInput = document.getElementById('textInput');
const checkBtn = document.getElementById('checkBtn');
const clearBtn = document.getElementById('clearBtn');
const copyInputBtn = document.getElementById('copyInputBtn');
const themeToggle = document.getElementById('themeToggle');
const results = document.getElementById('results');
const suggestionsList = document.getElementById('suggestionsList');
const loading = document.getElementById('loading');
const languageSelect = document.getElementById('languageSelect');
const autoCheck = document.getElementById('autoCheck');
const wordCount = document.getElementById('wordCount');
const charCount = document.getElementById('charCount');
const sentenceCount = document.getElementById('sentenceCount');
const readTime = document.getElementById('readTime');
const vocabScore = document.getElementById('vocabScore');
const readabilityScore = document.getElementById('readabilityScore');

const statusMessage = document.getElementById('statusMessage');

const MAX_CHARS = 20000; // LanguageTool's free limit per request
const KEEP = Symbol('keep original'); // The user chose to leave this text alone

const STOP_WORDS = new Set([
    'the', 'a', 'an', 'and', 'or', 'but', 'if', 'because', 'as', 'until', 'while',
    'of', 'at', 'by', 'for', 'with', 'about', 'against', 'between', 'into', 'through', 'during', 'before', 'after', 'above', 'below', 'to', 'from', 'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under', 'again', 'further', 'then', 'once',
    'here', 'there', 'when', 'where', 'why', 'how', 'all', 'any', 'both', 'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very', 's', 't', 'can', 'will', 'just', 'don', 'should', 'now',
    'i', 'me', 'my', 'myself', 'we', 'our', 'ours', 'ourselves', 'you', "you're", "you've", "you'll", "you'd", 'your', 'yours', 'yourself', 'yourselves', 'he', 'him', 'his', 'himself', 'she', "she's", 'her', 'hers', 'herself', 'it', "it's", 'its', 'itself', 'they', 'them', 'their', 'theirs', 'themselves', 'what', 'which', 'who', 'whom', 'this', 'that', "that'll", 'these', 'those', 'am', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'having', 'do', 'does', 'did', 'doing'
]);

let currentMatches = [];
let checkedText = ''; // The exact text that currentMatches' offsets refer to
let activeCheck = null; // AbortController of the check in progress
let debounceTimer;

// ---------- Text helpers ----------

// Unicode-aware, so "café" and "don't" each count as one word
function getWords(text) {
    return text.toLowerCase().replace(/’/g, "'").match(/[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu) || [];
}

// Share of unique words, averaged over 50-word windows so that
// long texts are not penalised just for being long
function calculateVocabScore(words) {
    const WINDOW = 50;
    if (words.length === 0) return 0;
    if (words.length <= WINDOW) return Math.round((new Set(words).size / words.length) * 100);
    let total = 0;
    const windows = words.length - WINDOW + 1;
    const counts = new Map();
    words.forEach((word, i) => {
        counts.set(word, (counts.get(word) || 0) + 1);
        if (i >= WINDOW) {
            const old = words[i - WINDOW];
            if (counts.get(old) === 1) counts.delete(old);
            else counts.set(old, counts.get(old) - 1);
        }
        if (i >= WINDOW - 1) total += counts.size / WINDOW;
    });
    return Math.round((total / windows) * 100);
}

function countSyllables(word) {
    if (word.length <= 3) return 1;
    word = word.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '');
    word = word.replace(/^y/, '');
    const syllables = word.match(/[aeiouy]{1,2}/g);
    return syllables ? syllables.length : 1;
}

// Give the replacement the same capitalisation as the word it replaces
function matchCase(original, replacement) {
    if (original.length > 1 && original === original.toUpperCase()) return replacement.toUpperCase();
    if (/^\p{Lu}/u.test(original)) return replacement.charAt(0).toUpperCase() + replacement.slice(1);
    return replacement;
}

function overlaps(a, b) {
    return a.offset < b.offset + b.length && b.offset < a.offset + a.length;
}

// ---------- Vocabulary suggestions ----------

async function getVocabImprovements(text, signal) {
    const words = getWords(text);
    const minCount = words.length < 100 ? 2 : 3;
    const wordCounts = new Map();
    words.forEach(w => {
        if (!STOP_WORDS.has(w) && /^\p{L}{3,}$/u.test(w)) {
            wordCounts.set(w, (wordCounts.get(w) || 0) + 1);
        }
    });

    const repeatedWords = [...wordCounts.entries()]
        .filter(([, count]) => count >= minCount)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([word]) => word);

    const perWord = await Promise.all(repeatedWords.map(async word => {
        try {
            const response = await fetch(`https://api.datamuse.com/words?max=5&rel_syn=${encodeURIComponent(word)}`, { signal });
            if (!response.ok) return [];
            const synonyms = (await response.json()).map(item => item.word);
            if (synonyms.length === 0) return [];

            const regex = new RegExp(`(?<![\\p{L}\\p{N}'’-])${word}(?![\\p{L}\\p{N}'’-])`, 'giu');
            return [...text.matchAll(regex)].map((match, occurrence) => ({
                rule: { id: 'VOCAB_REPETITION', issueType: 'vocabulary' },
                message: `The word "${word}" is repeated. Consider using a synonym to improve variety.`,
                replacements: synonyms.map(value => ({ value: matchCase(match[0], value) })),
                offset: match.index,
                length: match[0].length,
                occurrence,
                choice: null
            }));
        } catch (error) {
            if (error.name === 'AbortError') throw error;
            console.error('Synonym fetch failed', error);
            return [];
        }
    }));
    return perWord.flat();
}

// ---------- Theme ----------

function setTheme(isDark) {
    document.body.classList.toggle('dark-mode', isDark);
    themeToggle.textContent = isDark ? '☀️ Light Mode' : '🌙 Dark Mode';
}

function loadTheme() {
    let saved = null;
    try { saved = localStorage.getItem('theme'); } catch (e) { /* storage blocked */ }
    setTheme(saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches);
}

themeToggle.addEventListener('click', () => {
    const isDark = !document.body.classList.contains('dark-mode');
    setTheme(isDark);
    try { localStorage.setItem('theme', isDark ? 'dark' : 'light'); } catch (e) { /* storage blocked */ }
});

// ---------- Editor ----------

function showStatus(message, isError = false) {
    statusMessage.textContent = message;
    statusMessage.classList.toggle('error', isError);
}

// Suggestions only fit the text they were made for, so drop them when it changes
function resetResults() {
    clearTimeout(debounceTimer);
    if (activeCheck) activeCheck.abort();
    activeCheck = null;
    currentMatches = [];
    checkedText = '';
    results.style.display = 'none';
    loading.style.display = 'none';
    window.speechSynthesis?.cancel();
    showStatus('');
}

function scheduleAutoCheck() {
    if (!autoCheck.checked || !textInput.value.trim()) return;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(checkGrammar, 1500);
}

function onTextOrLanguageChange() {
    resetResults();
    updateStats();
    scheduleAutoCheck();
}

textInput.addEventListener('input', onTextOrLanguageChange);
languageSelect.addEventListener('change', onTextOrLanguageChange);
autoCheck.addEventListener('change', () => {
    clearTimeout(debounceTimer);
    scheduleAutoCheck();
});

function updateStats() {
    const text = textInput.value;
    const words = getWords(text);
    const sentences = text.split(/[.!?]+/).filter(sentence => sentence.trim().length > 0);
    wordCount.textContent = words.length;
    charCount.textContent = text.length;
    sentenceCount.textContent = sentences.length;
    readTime.textContent = `${Math.ceil(words.length / 200)} min`;

    const score = calculateVocabScore(words);
    vocabScore.textContent = `${score}%`;
    vocabScore.parentElement.classList.toggle('stat-card-warning', words.length >= 20 && score < 65);

    // Flesch Reading Ease
    if (words.length === 0) {
        readabilityScore.textContent = '0';
    } else {
        const syllables = words.reduce((sum, word) => sum + countSyllables(word), 0);
        const fscore = 206.835 - 1.015 * (words.length / (sentences.length || 1)) - 84.6 * (syllables / words.length);
        readabilityScore.textContent = Math.max(0, Math.min(100, Math.round(fscore)));
    }
}

async function copyText(text, button) {
    const label = button.dataset.label || (button.dataset.label = button.textContent);
    try {
        await navigator.clipboard.writeText(text);
        button.textContent = '✓ Copied!';
    } catch (error) {
        button.textContent = 'Copy failed';
    }
    setTimeout(() => { button.textContent = label; }, 2000);
}

clearBtn.addEventListener('click', () => {
    textInput.value = '';
    resetResults();
    updateStats();
    textInput.focus();
});

copyInputBtn.addEventListener('click', () => {
    if (textInput.value) copyText(textInput.value, copyInputBtn);
});

checkBtn.addEventListener('click', checkGrammar);

// ---------- Checking ----------

function describeFailure(status) {
    if (status === 429) return 'Too many checks in a short time. Wait a minute and try again.';
    if (status === 413) return 'This text is too long to check at once. Try a shorter part.';
    return 'The grammar service had a problem. Try again later.';
}

async function checkGrammar() {
    resetResults();
    const text = textInput.value;
    if (!text.trim()) return showStatus('Please enter some text first.', true);
    if (text.length > MAX_CHARS) {
        return showStatus(`Text is limited to ${MAX_CHARS.toLocaleString('en')} characters per check. Yours has ${text.length.toLocaleString('en')}.`, true);
    }

    const controller = new AbortController();
    activeCheck = controller;
    loading.style.display = 'block';

    try {
        const response = await fetch('https://api.languagetool.org/v2/check', {
            method: 'POST',
            body: new URLSearchParams({ text, language: languageSelect.value }),
            signal: controller.signal
        });
        if (!response.ok) return showStatus(describeFailure(response.status), true);
        const data = await response.json();
        const grammarMatches = data.matches.map(match => ({ ...match, choice: null }));

        const vocabMatches = (await getVocabImprovements(text, controller.signal))
            .filter(v => !grammarMatches.some(g => overlaps(g, v)));

        checkedText = text;
        currentMatches = [...grammarMatches, ...vocabMatches];
        displayResults();
    } catch (error) {
        if (error.name === 'AbortError') return; // Replaced by a newer check
        console.error('Check failed', error);
        showStatus('Could not reach the grammar service. Check your connection and try again.', true);
    } finally {
        if (activeCheck === controller) {
            activeCheck = null;
            loading.style.display = 'none';
        }
    }
}

// ---------- Applying suggestions ----------

function isVocab(match) {
    return match.rule.issueType === 'vocabulary';
}

// Text to put in place of the match, or null to leave it as written.
// Grammar fixes use the top suggestion by default. Synonyms can change the
// meaning, so they are used only when picked, or in the "varied" version.
function getReplacement(match, varied) {
    if (match.choice === KEEP) return null;
    if (match.choice !== null) return match.choice;
    if (match.replacements.length === 0) return null;
    if (!isVocab(match)) return match.replacements[0].value;
    if (!varied || match.occurrence === 0) return null; // Keep the first use of a repeated word
    return match.replacements[(match.occurrence - 1) % match.replacements.length].value;
}

function getEdits(varied) {
    const edits = [];
    let lastEnd = 0;
    [...currentMatches].sort((a, b) => a.offset - b.offset).forEach(match => {
        const replacement = getReplacement(match, varied);
        if (replacement === null || match.offset < lastEnd) return; // Skip overlapping fixes
        lastEnd = match.offset + match.length;
        edits.push({ start: match.offset, end: lastEnd, original: checkedText.slice(match.offset, lastEnd), replacement });
    });
    return edits;
}

function applyEdits(edits) {
    let result = '';
    let position = 0;
    edits.forEach(edit => {
        result += checkedText.slice(position, edit.start) + edit.replacement;
        position = edit.end;
    });
    return result + checkedText.slice(position);
}

// ---------- Results ----------

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    if (tag === 'button') node.type = 'button';
    return node;
}

function button(className, text, onClick) {
    const node = el('button', className, text);
    node.addEventListener('click', () => onClick(node));
    return node;
}

function displayResults() {
    suggestionsList.replaceChildren();
    if (currentMatches.length === 0) {
        suggestionsList.appendChild(el('p', 'no-errors', '✓ Looking good! No errors.'));
    } else {
        if (!currentMatches.some(m => !isVocab(m))) {
            suggestionsList.appendChild(el('p', 'no-errors', '✓ No errors found. The ideas below are optional.'));
        }
        currentMatches.forEach((match, index) => suggestionsList.appendChild(renderSuggestion(match, index)));
        suggestionsList.appendChild(renderCorrectedSection());
    }
    results.style.display = 'block';
}

function renderSuggestion(match, index) {
    const type = match.rule.issueType || 'other';
    const item = el('div', `suggestion-item ${type}`);
    item.appendChild(el('span', 'suggestion-type', type.toUpperCase()));

    const end = match.offset + match.length;
    const context = el('p', 'suggestion-context');
    const before = checkedText.slice(Math.max(0, match.offset - 30), match.offset);
    const after = checkedText.slice(end, end + 30);
    context.append(
        (match.offset > 30 ? '…' : '') + before,
        el('mark', '', checkedText.slice(match.offset, end)),
        after + (end + 30 < checkedText.length ? '…' : '')
    );
    item.appendChild(context);
    item.appendChild(el('p', 'suggestion-message', match.message));

    if (match.replacements.length > 0) {
        const current = getReplacement(match, false);
        const chips = el('div', 'replacement-chips');
        const addChip = (label, choice, selected) => {
            const chip = button(`chip${selected ? ' selected' : ''}`, label, () => {
                match.choice = choice;
                displayResults();
                // The list was redrawn, so put keyboard focus back on the picked chip
                suggestionsList.querySelectorAll('.suggestion-item')[index]
                    .querySelector('.chip.selected')?.focus({ preventScroll: true });
            });
            chip.setAttribute('aria-pressed', selected);
            chips.appendChild(chip);
        };
        const values = [...new Set(match.replacements.map(r => r.value))].slice(0, 5);
        values.forEach(value => addChip(value.trim() === '' ? '(remove)' : value, value, current === value));
        addChip('Keep original', KEEP, current === null);
        item.appendChild(chips);
    }
    return item;
}

function renderOption(title, note, text) {
    const box = el('div', 'option-box');
    box.appendChild(el('h3', '', title));
    if (note) box.appendChild(el('p', 'option-note', note));
    box.appendChild(el('div', 'finalText', text));
    const actions = el('div', 'action-buttons');
    actions.appendChild(button('btn-apply', '✓ Use this text', () => {
        textInput.value = text;
        resetResults();
        updateStats();
        showStatus('Text updated in the editor.');
        textInput.focus();
    }));
    actions.appendChild(button('btn-copy', '📋 Copy', node => copyText(text, node)));
    box.appendChild(actions);
    return box;
}

function renderCorrectedSection() {
    const edits = getEdits(false);
    const correctedText = applyEdits(edits);
    const variedText = applyEdits(getEdits(true));
    const hasVaried = variedText !== correctedText;

    const section = el('div', 'corrected-section');
    const grid = el('div', `options-grid${hasVaried ? '' : ' single'}`);
    grid.appendChild(renderOption(hasVaried ? '✨ Option 1: Corrected' : '✨ Corrected text', '', correctedText));
    if (hasVaried) {
        grid.appendChild(renderOption('✨ Option 2: Varied wording', 'Swaps in synonyms automatically. Read it through before using it.', variedText));
    }
    section.appendChild(grid);

    const actions = el('div', 'action-buttons secondary-actions');
    if (window.speechSynthesis) {
        actions.appendChild(button('btn-speak', '🔊 Read Aloud', () => {
            window.speechSynthesis.cancel();
            const utterance = new SpeechSynthesisUtterance(correctedText);
            utterance.lang = languageSelect.value;
            utterance.rate = 0.9;
            window.speechSynthesis.speak(utterance);
        }));
        actions.appendChild(button('btn-stop', '⏹ Stop', () => window.speechSynthesis.cancel()));
    }
    actions.appendChild(button('btn-download', '💾 Download .txt', () => downloadText(correctedText)));
    section.appendChild(actions);

    const summary = el('div', 'summary-section');
    summary.appendChild(el('h3', '', '📝 Fix Summary'));
    if (edits.length === 0) {
        summary.appendChild(el('p', 'option-note', 'No changes selected.'));
    } else {
        const list = el('ul', 'summary-list');
        edits.forEach(edit => {
            const item = el('li', 'summary-item');
            item.append(
                el('span', 'original-text', edit.original),
                el('span', 'arrow', '→'),
                el('span', 'corrected-text', edit.replacement.trim() === '' ? '(removed)' : edit.replacement)
            );
            list.appendChild(item);
        });
        summary.appendChild(list);
    }
    section.appendChild(summary);
    return section;
}

function downloadText(text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const link = el('a');
    link.href = url;
    link.download = 'corrected_text.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

loadTheme();
updateStats();
