/**
 * career-pdf.js: real-text PDFs for the Resume Builder and Cover Letter Builder.
 *
 * Every word is written as text (never a picture of the page), so applicant tracking
 * systems can read it and people can select, search and copy it. Reading order in the
 * file is the order on the page, top to bottom, in one column.
 *
 * Fonts: Helvetica when the text fits the standard Western set (nothing extra to
 * download), otherwise the bundled Arimo files, which add Central European, Vietnamese,
 * Greek and Cyrillic letters. Scripts neither can set correctly (Arabic, Hebrew, Hindi,
 * Chinese...) throw UnsupportedTextError and the page falls back to its image export.
 *
 * Sizes mirror the on-screen preview: 1 CSS pixel = 0.75 pt on an A4 page.
 */
(function (root) {
  'use strict';

  var PAGE_W = 595.28, PAGE_H = 841.89, PX = 0.75;
  var INK = '#111827', BODY = '#374151', MUTED = '#4b5563', FAINT = '#6b7280', LINK = '#4f46e5';

  // Windows-1252 characters above Latin-1, all present in the built-in Helvetica.
  var WESTERN_EXTRA = '\u20AC\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u017D\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u017E\u0178';

  function UnsupportedTextError(chars) {
    this.name = 'UnsupportedTextError';
    this.chars = chars;
    this.message = 'No embedded font for: ' + chars.join(' ');
  }
  UnsupportedTextError.prototype = Object.create(Error.prototype);

  function isWestern(ch) {
    var c = ch.codePointAt(0);
    return (c >= 0x20 && c <= 0x7E) || (c >= 0xA1 && c <= 0xFF) || WESTERN_EXTRA.indexOf(ch) !== -1;
  }

  // Invisible characters pasted from Word or the web would end up inside words and break keyword matching.
  function clean(text) {
    return String(text == null ? '' : text)
      .normalize('NFC')
      .replace(/\r\n?/g, '\n')
      .replace(/[\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g, '')
      .replace(/[\t\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
      .replace(/[\u2010\u2011]/g, '-')
      .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, '');
  }

  // ---------- Loading ----------
  var loading = {};
  function loadScript(src) {
    if (!loading[src]) {
      loading[src] = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = src;
        s.onload = function () { resolve(); };
        s.onerror = function () { delete loading[src]; s.remove(); reject(new Error('Could not load ' + src)); };
        document.head.appendChild(s);
      });
    }
    return loading[src];
  }

  var FONT_FILES = { normal: 'arimo-regular.ttf', bold: 'arimo-bold.ttf', italic: 'arimo-italic.ttf' };
  var fontData = null;
  function loadFonts() {
    if (!fontData) {
      fontData = Promise.all(Object.keys(FONT_FILES).map(function (style) {
        return fetch('/fonts/' + FONT_FILES[style]).then(function (res) {
          if (!res.ok) throw new Error('Font download failed: ' + res.status);
          return res.arrayBuffer();
        }).then(function (buf) {
          var bytes = new Uint8Array(buf), bin = '';
          for (var i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
          return { style: style, file: FONT_FILES[style], base64: btoa(bin) };
        });
      })).catch(function (err) { fontData = null; throw err; });
    }
    return fontData;
  }

  // ---------- Document writer ----------
  /** sample = every string that will be printed; it decides which font is needed. */
  async function createWriter(sample, margins) {
    if (!(root.jspdf && root.jspdf.jsPDF)) await loadScript('/jspdf.umd.min.js?v=4.2.1');
    var open = function () { return new root.jspdf.jsPDF({ unit: 'pt', format: 'a4', compress: true, putOnlyUsedFonts: true }); };
    var doc = open();
    var used = Array.from(new Set(Array.from(clean(sample).replace(/\n/g, ''))));
    var family = 'helvetica';
    var dropped = new Set();

    if (!used.every(isWestern)) {
      (await loadFonts()).forEach(function (f) {
        doc.addFileToVFS(f.file, f.base64);
        doc.addFont(f.file, 'Arimo', f.style);
      });
      family = 'Arimo';
      doc.setFont(family, 'normal');
      var cmap = doc.getFont().metadata;
      var missing = used.filter(function (ch) { return ch.length > 1 || !cmap.characterToGlyph(ch.codePointAt(0)); });
      // Emoji, icons and Word's private bullet symbols carry no words: leave them out. A missing LETTER is never dropped.
      var letters = missing.filter(function (ch) { return !/[\p{S}\p{P}\p{Co}\p{Cf}\uFE00-\uFE0F\u20E3]/u.test(ch); });
      if (letters.length) throw new UnsupportedTextError(letters);
      missing.forEach(function (ch) { dropped.add(ch); });
      if (used.every(function (ch) { return isWestern(ch) || dropped.has(ch); })) { family = 'helvetica'; doc = open(); }
    }

    function prep(text) {
      var t = clean(text);
      if (dropped.size) t = Array.from(t).filter(function (ch) { return !dropped.has(ch); }).join('');
      return t.replace(/ {2,}/g, ' ');
    }

    // Widths are summed per character because that is how the file places them (no kerning).
    var widths = {};
    function measure(text, style, size) {
      var table = widths[style] || (widths[style] = {});
      var total = 0;
      for (var i = 0; i < text.length; i++) {
        var ch = text[i];
        if (table[ch] === undefined) { doc.setFont(family, style); doc.setFontSize(1000); table[ch] = doc.getTextWidth(ch); }
        total += table[ch];
      }
      return total * size / 1000;
    }

    /** Split into lines that fit; a single over-long word (a URL) is broken by character. */
    function wrap(text, style, size, width) {
      var lines = [];
      prep(text).split('\n').forEach(function (para) {
        var line = '';
        para.trim().split(' ').forEach(function (word) {
          var candidate = line ? line + ' ' + word : word;
          if (measure(candidate, style, size) <= width) { line = candidate; return; }
          if (line) lines.push(line);
          line = word;
          while (measure(line, style, size) > width) {
            var n = line.length - 1;
            while (n > 1 && measure(line.slice(0, n), style, size) > width) n--;
            lines.push(line.slice(0, n));
            line = line.slice(n);
          }
        });
        lines.push(line);
      });
      return lines;
    }

    var w = {
      doc: doc, y: margins.top, left: margins.left, right: PAGE_W - margins.right,
      width: PAGE_W - margins.left - margins.right, dropped: dropped,
      prep: prep, measure: measure, wrap: wrap,
      put: function (text, x, baseline, o) {
        if (!text) return;
        doc.setFont(family, o.style || 'normal');
        doc.setFontSize(o.size);
        doc.setTextColor(o.color || BODY);
        doc.text(text, x, baseline);
      },
      rule: function (y, thickness, color) {
        doc.setDrawColor(color); doc.setLineWidth(thickness);
        doc.line(w.left, y, w.right, y);
      },
      /**
       * Print blocks, keeping each `keep` group on one page when it can fit.
       * A block is { height, draw(top) } or { space }.
       */
      flow: function (blocks) {
        var total = blocks.reduce(function (sum, b) { return sum + (b.space || b.height); }, 0);
        var bottom = PAGE_H - margins.bottom;
        if (w.y + total > bottom && total <= bottom - margins.next && w.y > margins.next) w.page();
        blocks.forEach(function (b) {
          if (b.space) { w.y += b.space; return; }
          if (w.y + b.height > bottom) w.page();
          b.draw(w.y);
          w.y += b.height;
        });
      },
      page: function () { doc.addPage(); w.y = margins.next; },
    };

    /** Blocks for wrapped text: { size, lead, style, color, align, x, width, bullet }. */
    w.lines = function (text, o) {
      var x = o.x === undefined ? w.left : o.x;
      var width = o.width || w.right - x;
      var lead = o.size * (o.lead || 1.6);
      return wrap(text, o.style || 'normal', o.size, width).map(function (line, i) {
        return {
          height: lead,
          draw: function (top) {
            // Centre the letters in the line box, as the browser does.
            var base = top + lead / 2 + o.size * 0.346;
            var lw = measure(line, o.style || 'normal', o.size);
            var lx = o.align === 'center' ? x + (width - lw) / 2 : o.align === 'right' ? x + width - lw : x;
            if (o.bullet && i === 0) w.put('\u2022', x - 9.5, base, { size: o.size, color: o.color });
            w.put(line, lx, base, o);
          },
        };
      });
    };
    return w;
  }

  function collect(value) {
    if (typeof value === 'string') return value + '\n';
    if (Array.isArray(value)) return value.map(collect).join('');
    return value && typeof value === 'object' ? Object.keys(value).map(function (k) { return collect(value[k]); }).join('') : '';
  }

  function finish(w, title) {
    w.doc.setProperties({ title: w.prep(title), creator: 'Best Answer Hub' });
    var bytes = new Uint8Array(w.doc.output('arraybuffer'));
    // jsPDF names the character collection "Identity-H"; the PDF standard says "Identity", and strict
    // readers complain. Same byte length, so no offset in the file moves.
    var wrong = '(Identity-H)', right = '(Identity)  ';
    for (var i = bytes.indexOf(40); i !== -1; i = bytes.indexOf(40, i + 1)) {
      var k = 0;
      while (k < wrong.length && bytes[i + k] === wrong.charCodeAt(k)) k++;
      if (k === wrong.length) for (k = 0; k < right.length; k++) bytes[i + k] = right.charCodeAt(k);
    }
    return { blob: new Blob([bytes], { type: 'application/pdf' }), pages: w.doc.getNumberOfPages(), dropped: Array.from(w.dropped) };
  }

  // ---------- Resume ----------
  /** photo: square JPEG data URL, or '' for none. */
  async function resume(data, photo) {
    var p = data.personal;
    var name = [p.firstName, p.lastName].filter(Boolean).join(' ') || 'Your Name';
    var sample = collect(Object.assign({}, data, { photo: '' })) + name.toUpperCase();
    var w = await createWriter(sample, { top: 52, left: 48 * PX, right: 48 * PX, bottom: 42, next: 42 });
    var contact = [p.title, p.email, p.phone, p.location].filter(Boolean).join(' | ');
    var links = [p.linkedin && 'LinkedIn: ' + p.linkedin, p.website && 'Portfolio: ' + p.website].filter(Boolean).join(' | ');

    // Header
    var pos = (data.photo && data.photo.position) || 'top-center';
    var beside = photo && pos !== 'top-center';
    var side = (beside ? 72 : 80) * PX;
    var x = w.left + (beside && pos === 'top-left' ? side + 12 : 0);
    var width = w.width - (beside ? side + 12 : 0);
    var align = beside ? 'left' : 'center';
    var head = w.lines(name.toUpperCase(), { size: 22 * PX, lead: 1.35, style: 'bold', color: INK, x: x, width: width, align: align });
    head.push({ space: 3 });
    if (contact) head = head.concat(w.lines(contact, { size: 9, color: MUTED, x: x, width: width, align: align }));
    if (links) head = head.concat(w.lines(links, { size: 8.25, color: FAINT, x: x, width: width, align: align }));
    var top = w.y;
    if (photo && !beside) {
      w.doc.addImage(photo, 'JPEG', w.left + (w.width - side) / 2, top, side, side);
      w.y += side + 6;
    } else if (beside) {
      w.doc.addImage(photo, 'JPEG', pos === 'top-left' ? w.left : w.right - side, top, side, side);
      var h = head.reduce(function (sum, b) { return sum + (b.space || b.height); }, 0);
      w.y += Math.max(0, (side - h) / 2);
    }
    w.flow(head);
    if (beside) w.y = Math.max(w.y, top + side);
    w.y += 9;
    w.rule(w.y, 1.5, '#e5e7eb');
    w.y += 12;

    function heading(text) {
      return w.lines(text.toUpperCase(), { size: 9, style: 'bold', color: INK }).concat([
        { space: 2 },
        { height: 5, draw: function (t) { w.rule(t, 0.75, '#d1d5db'); } },
      ]);
    }
    function bullets(list) {
      return (list || []).filter(function (b) { return b && w.prep(b).trim(); }).map(function (b) {
        return w.lines(b.replace(/\s*\n\s*/g, ' ').trim(), { size: 9.75, x: w.left + 13.5, bullet: true }).concat([{ space: 0.75 }]);
      });
    }
    /**
     * Bold name followed by a detail (dates, link, issuer) on the same line; it drops below when both
     * do not fit. Dates are not pushed to the right edge: some PDF readers take that for a second
     * column and separate every date from its job.
     */
    function nameRow(title, detail, o) {
      var t = w.prep(title).trim(), d = w.prep(detail).trim();
      var tw = w.measure(t + ' ', 'bold', 9.75) + (o.gap || 0);
      var rows = w.lines(t, { size: 9.75, style: 'bold', color: INK });
      if (d && tw + w.measure(d, 'normal', o.size) <= w.width) {
        var draw = rows[0].draw;
        rows[0].draw = function (top) {
          draw(top);
          w.put(d, w.left + tw, top + rows[0].height / 2 + 9.75 * 0.346, o);
        };
      } else if (d) rows = rows.concat(w.lines(d.replace(/^\u2014 /, ''), o));
      return rows;
    }
    /** entries: [{ lead: blocks that stay together, rest: [blocks...] }] */
    function section(title, entries) {
      if (!entries.length) return;
      entries.forEach(function (e, i) {
        var first = (i === 0 ? heading(title) : []).concat(e.lead, (e.rest || [])[0] || []);
        w.flow(first);
        (e.rest || []).slice(1).forEach(function (b) { w.flow(b); });
        w.y += e.gap;
      });
      w.y += 10.5;
    }
    var DATE = { size: 8.25, color: FAINT, gap: 4 };
    function range(a, b) { return [a, b].filter(Boolean).join(' \u2013 '); }

    if (w.prep(data.summary).trim()) {
      var lines = w.lines(data.summary, { size: 9.75 });
      section('Professional Summary', [{ lead: lines.slice(0, 2), rest: [[]].concat(lines.slice(2).map(function (l) { return [l]; })), gap: 0 }]);
    }
    section('Work Experience', (data.experience || []).map(function (job) {
      return {
        lead: nameRow(job.role || 'Role', range(job.startDate, job.current ? 'Present' : job.endDate), DATE)
          .concat(w.lines(job.company || 'Company', { size: 9, style: 'italic', color: MUTED }), [{ space: 3 }]),
        rest: bullets(job.bullets), gap: 7.5,
      };
    }));
    section('Education', (data.education || []).map(function (edu) {
      var degree = [edu.degree, edu.field].filter(Boolean).join(', ');
      return {
        lead: nameRow(edu.school || 'School', range(edu.startDate, edu.endDate), DATE)
          .concat(degree ? w.lines(degree, { size: 9, color: MUTED }) : []),
        gap: 6,
      };
    }));
    var skills = String(data.skills || '').split(/[\n,]/).map(function (s) { return w.prep(s).trim(); }).filter(Boolean);
    if (skills.length) section('Skills', [{ lead: w.lines(skills.join(' \u2022 '), { size: 9.75 }), gap: 0 }]);
    section('Projects', (data.projects || []).map(function (proj) {
      return {
        lead: nameRow(proj.name || 'Project', proj.link ? '(' + proj.link + ')' : '', { size: 8.25, color: LINK }).concat([{ space: 1.5 }]),
        rest: bullets(proj.bullets), gap: 6,
      };
    }));
    section('Certifications', (data.certifications || []).map(function (c) {
      return {
        lead: nameRow(c.name || 'Certification', '\u2014 ' + (c.issuer || 'Issuer') + (c.date ? ' (' + c.date + ')' : ''), { size: 9.75, color: BODY }),
        gap: 3,
      };
    }));
    return finish(w, name + ' - Resume');
  }

  // ---------- Cover letter ----------
  /** letter: { sender, email, phone, address, linkedin, date, to, company, companyAddress, subject, salutation, body[], closing, signature } */
  async function coverLetter(letter) {
    var w = await createWriter(collect(letter), { top: 59, left: 42, right: 42, bottom: 48, next: 48 });
    var S = 9.75, L = 1.7;
    function para(text, o, gap) {
      if (!w.prep(text).trim()) return;
      var lines = w.lines(text.trim(), Object.assign({ size: S, lead: L }, o));
      // Never strand a single line of a paragraph at the foot or head of a page.
      if (lines.length <= 3) w.flow(lines);
      else {
        w.flow(lines.slice(0, 2));
        lines.slice(2, -2).forEach(function (l) { w.flow([l]); });
        w.flow(lines.slice(-2));
      }
      w.y += gap;
    }
    var right = { align: 'right', color: MUTED };
    para(letter.sender, { size: 11.25, style: 'bold', color: INK, align: 'right' }, 1.5);
    para(letter.email, right, 0);
    para(letter.phone, right, 0);
    para(letter.address, right, 0);
    para(letter.linkedin, { align: 'right', color: LINK }, 0);
    w.y += 18;
    para(letter.date, {}, 12);
    para(letter.to, {}, 0);
    para(letter.company, {}, 0);
    para(letter.companyAddress, {}, 0);
    w.y += 12;
    para(letter.subject, { style: 'bold', color: INK }, 12);
    para(letter.salutation, {}, 9);
    letter.body.forEach(function (text) { para(text, {}, 9); });
    // Keep the sign-off and the name together.
    var end = [];
    if (w.prep(letter.closing).trim()) end = end.concat([{ space: 3 }], w.lines(letter.closing, { size: S, lead: L }), [{ space: 3 }]);
    if (w.prep(letter.signature).trim()) end = end.concat([{ space: 12 }], w.lines(letter.signature, { size: S, lead: L, style: 'bold', color: INK }));
    w.flow(end);
    return finish(w, letter.sender ? letter.sender + ' - Cover Letter' : 'Cover Letter');
  }

  function save(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }

  /** Picture-of-the-page export, only for scripts the text writer cannot set. */
  async function saveImage(content, filename) {
    if (typeof root.html2pdf === 'undefined') await loadScript('/html2pdf.bundle.min.js');
    var clone = content.cloneNode(true);
    clone.removeAttribute('id');
    clone.style.maxWidth = 'none';
    clone.style.width = '210mm';
    clone.style.margin = '0';
    clone.style.boxSizing = 'border-box';
    document.body.appendChild(clone);
    try {
      await root.html2pdf().set({
        margin: [8, 0, 8, 0],
        filename: filename,
        image: { type: 'jpeg', quality: 0.95 },
        html2canvas: { scale: 2, useCORS: true, logging: false, scrollX: 0, scrollY: 0 },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak: { mode: ['css', 'legacy'], avoid: 'p, li, div, h1, h2, h3, h4, h5, h6, ul' },
      }).from(clone).save();
    } finally {
      clone.remove();
    }
  }

  /**
   * Full download: text PDF, or the image version when a script is unsupported.
   * Returns a message for the user, or '' when there is nothing to say.
   */
  async function download(build, content, filename) {
    var result;
    try {
      result = await build();
    } catch (err) {
      if (!(err instanceof UnsupportedTextError)) throw err;
      await saveImage(content, filename);
      return 'This PDF was saved as a picture of the page, because it uses letters the text PDF does not support yet (' +
        err.chars.slice(0, 5).join(' ') + '). For online applications, use Download Word, which keeps your text readable by software.';
    }
    save(result.blob, filename);
    return result.dropped.length
      ? 'Emoji and icon symbols were left out of the PDF, because hiring software often cannot read them. All of your words are included.'
      : '';
  }

  root.CareerPdf = { resume: resume, coverLetter: coverLetter, download: download, UnsupportedTextError: UnsupportedTextError };
})(window);
