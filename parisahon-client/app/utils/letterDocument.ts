import DOMPurify from 'dompurify';

/**
 * A received letter as a page of its own, for an <iframe srcdoc> with sandbox (no scripts): the letter keeps
 * its design (its <style> blocks and style attributes, which the page of the CRM could not take without
 * the letter's CSS breaking the CRM, so they used to be cut away and newsletters fell apart), and nothing of
 * it can reach the CRM. Still cleaned with DOMPurify: no scripts, forms, frames, objects, event handlers.
 *
 * Pictures from the internet are shown only when asked (`images`): they tell the sender that the letter
 * was opened, and when. A Content-Security-Policy in the page itself stops them, the CSS backgrounds too.
 * Pictures of the letter itself (cid:) come from the API as data: URLs (`inline`).
 */
export type LetterDocumentOptions = {
    images: boolean;
    inline?: Record<string, string>;
    /** printing: the header of the letter above it (already escaped HTML) */
    header?: string;
};

const CONFIG = {
    USE_PROFILES: { html: true },
    // the letter's own CSS stays (it is the design); the page is sandboxed, so it cannot reach the CRM
    FORCE_BODY: true,
    ADD_TAGS: ['style', 'center', 'font'],
    ADD_ATTR: ['target', 'bgcolor', 'background', 'align', 'valign', 'cellpadding', 'cellspacing', 'border', 'color', 'face', 'size'],
    FORBID_TAGS: ['script', 'form', 'input', 'button', 'textarea', 'select', 'option', 'iframe', 'frame', 'frameset', 'object', 'embed', 'base', 'meta', 'link', 'svg', 'math', 'audio', 'video', 'source', 'track'],
    FORBID_ATTR: ['formaction', 'action', 'srcset', 'ping'],
};

/**
 * A DOMPurify of its own (its hook must not touch the other cleaning of the CRM): links of a letter open
 * in a new tab without a way back to the CRM (noopener: the page opened cannot navigate the CRM's tab).
 */
let purifier: ReturnType<typeof DOMPurify> | null = null;
function letterPurifier(): ReturnType<typeof DOMPurify> {
    if (purifier) return purifier;
    purifier = DOMPurify(window);
    purifier.addHook('afterSanitizeAttributes', (node) => {
        const element = node as Element;
        if (element?.tagName === 'A' && element.hasAttribute('href')) {
            element.setAttribute('target', '_blank');
            element.setAttribute('rel', 'noopener noreferrer nofollow');
        }
    });
    return purifier;
}

/** The page of the letter has pictures, backgrounds or fonts from the internet (they are held back first). */
export function hasRemoteImages(html?: string | null): boolean {
    const text = String(html ?? '');
    return /<img\b[^>]*\bsrc\s*=\s*["']?\s*(https?:)?\/\//i.test(text)
        || /\bbackground\s*=\s*["']?\s*(https?:)?\/\//i.test(text)
        || /url\(\s*["']?\s*(https?:)?\/\//i.test(text);
}

const BASE_CSS = `
html, body { margin: 0; padding: 0; }
/* the margins of the first and last paragraph stay inside the body: MailBody sizes the frame by the body's height */
body { display: flow-root !important; }
body { font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; font-size: 14px; line-height: 1.45; color: #1f2937; background: #fff; overflow-wrap: break-word; }
img:not([height]) { max-width: 100%; height: auto; }
pre { white-space: pre-wrap; }
blockquote { margin: 0 0 0 .8ex; border-left: 2px solid #d1d5db; padding-left: 1ex; color: #4b5563; }
.crm-letter-body { min-width: 0; }
.crm-print-header { font: 13px/1.5 Arial, sans-serif; border-bottom: 1px solid #d1d5db; padding: 0 0 8px; margin: 0 0 12px; }
.crm-print-header h1 { font-size: 18px; margin: 0 0 6px; }
@media print { body { background: #fff; } }
`;

/**
 * The parts of a whole HTML document a letter page needs: the <style> blocks of its <head> (DOMPurify
 * keeps only the <body> of a document) and its <body> inside a <div> with the body's own look.
 */
function bodyWithStyles(html: string): string {
    if (typeof DOMParser === 'undefined') return html;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const styles = [...doc.querySelectorAll('head style')].map((style) => style.outerHTML).join('');
    const body = doc.body;
    if (!body) return styles + html;
    const attributes = ['style', 'bgcolor', 'background']
        .filter((name) => body.hasAttribute(name))
        .map((name) => `${name}="${(body.getAttribute(name) ?? '').replace(/"/g, '&quot;')}"`)
        .join(' ');
    return `${styles}<div class="crm-letter-body" ${attributes}>${body.innerHTML}</div>`;
}

/** The letter's HTML cleaned (its design kept), the cid: pictures put in. */
export function cleanLetterHtml(html: string, inline: Record<string, string> = {}): string {
    const clean = String(letterPurifier().sanitize(bodyWithStyles(String(html ?? '')), CONFIG));
    return clean.replace(/(["'(]\s*)cid:([^"')\s>]+)/gi, (match, before: string, id: string) => {
        let key = id;
        try { key = decodeURIComponent(id); } catch { /* as it is */ }
        const url = inline[key] ?? inline[id];
        return url ? `${before}${url}` : match;
    });
}

/** The whole page for <iframe srcdoc>. */
export function letterDocument(html: string, options: LetterDocumentOptions): string {
    const remote = options.images ? ' https: http:' : '';
    const csp = [
        "default-src 'none'",
        `img-src data:${remote}`,
        `style-src 'unsafe-inline'${remote}`,
        `font-src data:${remote}`,
    ].join('; ');
    return '<!DOCTYPE html><html><head><meta charset="utf-8">'
        + `<meta http-equiv="Content-Security-Policy" content="${csp}">`
        + '<meta name="referrer" content="no-referrer">'
        + `<base target="_blank"><style>${BASE_CSS}</style></head><body>`
        + (options.header ?? '')
        + cleanLetterHtml(html, options.inline)
        + '</body></html>';
}

/** Text as HTML (a text letter in the print page): escaped, line breaks kept. */
export function textAsHtml(text?: string | null): string {
    const escaped = String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
    return `<div style="white-space: pre-wrap">${escaped}</div>`;
}

/**
 * Prints a letter: its page in a hidden frame of our own (no sandbox: print() needs it; the letter is
 * cleaned, no scripts in it), then the frame goes.
 */
export function printLetter(html: string, header: string, inline: Record<string, string> = {}): void {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(frame);
    const done = () => setTimeout(() => frame.remove(), 1000);
    frame.onload = () => {
        const win = frame.contentWindow;
        if (!win) return done();
        // the pictures first (a print without them is half a letter), at most 3 s
        const images = [...(frame.contentDocument?.images ?? [])].filter((img) => !img.complete);
        const ready = Promise.race([
            Promise.all(images.map((img) => new Promise((resolve) => { img.onload = img.onerror = resolve; }))),
            new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
        ready.then(() => {
            win.focus();
            win.print();
            done();
        });
    };
    frame.srcdoc = letterDocument(html, { images: true, inline, header });
}
