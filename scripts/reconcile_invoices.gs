/**
 * Vendor Tracker — Reconcile Invoices   (file: reconcile_invoices)
 *
 * What it does: two commands, used together once a month.
 *   "Reconcile invoices…" asks for a month, reads that month's
 *   OC-*.pdf invoices from the shared Drive folder, matches each
 *   invoice to AllJobs row(s) by job name (amounts used for
 *   verification), and writes a "Reconciliation" report tab: one
 *   line per invoice with a checkbox — pre-ticked for clean matches,
 *   unticked with a written reason for anything doubtful. The tab is
 *   a scratchpad: each run overwrites it.
 *   Parsed PDF data is stored in a <month>.json file next to the
 *   PDFs (GitHub issue #1), so an unchanged invoice is converted
 *   at most once in its life. Delete that JSON file in Drive to
 *   force a full re-read of the month.
 *   "Apply reconciliation" acts only on ticked lines: fills empty
 *   Invoiced + Invoice Month cells (never overwrites), and writes
 *   the amount to the Jira ticket's invoiced field — filling empty
 *   tickets, verifying matching ones, flagging (not changing) any
 *   that disagree. $0 bundle rows get a note pointing at the row
 *   that carries the amount. Matches made from word overlap alone
 *   (no # number, no full name match, no amount agreement) or from
 *   a duplicate amount are never pre-ticked. On months already
 *   filled by hand, the same run verifies PDF ↔ sheet ↔ Jira and
 *   surfaces mismatches.
 *
 * Setup (once, in addition to the sync script's setup):
 *   Left sidebar → Services (+) → "Drive API" → version v2 → Add.
 *   (Used to convert PDFs to readable text. Google limits the speed
 *   of conversions, so a run takes a few minutes and waits politely
 *   when told to slow down; very large months may need a second
 *   run after the 6-minute script limit.)
 *
 * Deployment values (invoice folder ID, year, Jira URL and field
 * IDs) live in config.gs — see config.dist.gs and the README.
 * Behavior settings (sheet names, columns) live in RCONFIG below.
 */

var RCONFIG = {
  SHEET_NAME: 'AllJobs',
  REPORT_SHEET: 'Reconciliation',
  COL: { NAME: 1, EST: 7, INVOICED: 12, JIRA: 13, NOTE: 14, MONTH: 17 }  // A, G, L, M, N, Q
};

/* ============================ STEP 1: RECONCILE ============================ */

function reconcileInvoices() {
  var ui = SpreadsheetApp.getUi();
  var resp = ui.prompt('Reconcile invoices',
    'Which month? (e.g. 07 or ' + INVOICE_YEAR + '-07)', ui.ButtonSet.OK_CANCEL);
  if (resp.getSelectedButton() !== ui.Button.OK) return;
  var mm = resp.getResponseText().trim().replace(INVOICE_YEAR + '-', '');
  if (!/^\d{2}$/.test(mm)) { ui.alert('Please enter a two-digit month, e.g. 07'); return; }
  var monthKey = INVOICE_YEAR + '-' + mm;
  var ticketRe = new RegExp(JIRA_PROJECT + '-\\d+');

  // --- find the month's folder (named like "07-July") ---
  var parent = DriveApp.getFolderById(INVOICE_FOLDER_ID);
  var folders = parent.getFolders(), monthFolder = null;
  while (folders.hasNext()) {
    var fo = folders.next();
    if (fo.getName().indexOf(mm + '-') === 0) { monthFolder = fo; break; }
  }
  if (!monthFolder) { ui.alert('No folder starting with "' + mm + '-" found in the ' + INVOICE_YEAR + ' invoice folder.'); return; }

  // --- load the month's parse memory (<month>.json next to the PDFs) ---
  // Every successfully read PDF is stored there and never converted again.
  // Delete the JSON file in the Drive folder to re-read everything.
  var cacheName = monthKey + '.json';
  var cacheFile = null, cache = { files: {} };
  var cacheIt = monthFolder.getFilesByName(cacheName);
  if (cacheIt.hasNext()) {
    cacheFile = cacheIt.next();
    try { cache = JSON.parse(cacheFile.getBlob().getDataAsString()) || { files: {} }; }
    catch (e) { cache = { files: {} }; }
    if (!cache.files) cache.files = {};
  }

  // --- read every OC-*.pdf: stored data when unchanged, conversion only when new ---
  var files = monthFolder.getFiles(), invoices = [];
  var fromCache = 0, parsedNew = 0, failed = [];
  while (files.hasNext()) {
    var file = files.next();
    var fname = file.getName();
    if (!/^OC-.*\.pdf$/i.test(fname)) continue;
    var modified = file.getLastUpdated().toISOString();
    var entry = cache.files[fname];
    if (entry && entry.updated === modified) {   // unchanged since last run
      invoices.push({ oc: fname.replace(/\.pdf$/i, ''), subject: entry.subject, total: entry.total });
      fromCache++;
      continue;
    }
    var text;
    try {
      text = pdfToText_(file);
    } catch (e) {   // Google's limit: keep partial progress, next run reads only these
      failed.push(fname);
      continue;
    }
    var subject = (text.match(/Subject\s*\n([\s\S]*?)\n\s*\n?\s*Items/) || [,'???'])[1].replace(/\s+/g, ' ').trim();
    var totalM = text.match(/Total price without (?:VAT|tax)\s+([\d,]+\.\d{2})/);
    var total = totalM ? parseFloat(totalM[1].replace(/,/g, '')) : null;
    // translate epoch-timestamp job names (e.g. 1785158421094) to dates
    subject = subject.replace(/\b(1[67]\d{11})\b/g, function (m) {
      return Utilities.formatDate(new Date(parseInt(m, 10)), 'UTC', 'yyyy-MM-dd');
    });
    invoices.push({ oc: fname.replace(/\.pdf$/i, ''), subject: subject, total: total });
    cache.files[fname] = { updated: modified, subject: subject, total: total };
    parsedNew++;
    // save after every file, so a timeout mid-run loses nothing
    cacheFile = saveCache_(monthFolder, cacheFile, cacheName, cache);
  }
  // stop only when the folder has no invoice PDFs at all (and clear the old
  // report, so it can't be applied by mistake); if every PDF was blocked by
  // Google's limit, carry on so the report tab is still rewritten (NOT READ
  // rows only) and no stale report from an earlier run stays live
  if (!invoices.length && !failed.length) {
    var oldRep = SpreadsheetApp.getActive().getSheetByName(RCONFIG.REPORT_SHEET);
    if (oldRep) oldRep.clear();   // don't leave an earlier month's report live
    ui.alert('No OC-*.pdf files found in ' + monthFolder.getName() + '.');
    return;
  }
  invoices.sort(function (a, b) { return a.oc < b.oc ? -1 : 1; });

  // --- load this month's AllJobs rows ---
  var sheet = SpreadsheetApp.getActive().getSheetByName(RCONFIG.SHEET_NAME);
  var last = lastDataRow_(sheet);
  var names = sheet.getRange(2, RCONFIG.COL.NAME, last - 1).getValues();
  var ests  = sheet.getRange(2, RCONFIG.COL.EST, last - 1).getValues();
  var invs  = sheet.getRange(2, RCONFIG.COL.INVOICED, last - 1).getValues();
  var jiras = sheet.getRange(2, RCONFIG.COL.JIRA, last - 1).getDisplayValues();
  var months = sheet.getRange(2, RCONFIG.COL.MONTH, last - 1).getDisplayValues();
  var rows = [];
  for (var i = 0; i < names.length; i++) {
    var rowMonth = String(months[i][0]).trim();
    if (rowMonth !== monthKey && rowMonth !== '') continue;  // this month + not-yet-invoiced rows
    rows.push({ row: i + 2, name: String(names[i][0]), inv: invs[i][0], est: ests[i][0],
                jira: (String(jiras[i][0]).match(ticketRe) || [''])[0],
                monthSet: rowMonth === monthKey, used: false });
  }

  // --- match each invoice to row(s) ---
  var report = [];
  invoices.forEach(function (v) {
    if (typeof v.total !== 'number') {   // total could not be read from the PDF
      report.push([false, v.oc, '', v.subject.slice(0, 90), '', '',
                   'TOTAL NOT READABLE — check the PDF by hand', '']);
      return;
    }
    var hits = matchInvoice_(v, rows);
    var sum = hits.reduce(function (s, h) { return s + (typeof h.inv === 'number' ? h.inv : 0); }, 0);
    var allFilled = hits.length && hits.every(function (h) { return h.inv !== '' && h.inv !== null; });
    var weak = hits.some(function (h) { return h.weak; });
    var status, check;
    if (!hits.length) {
      status = 'NO MATCH — review';
      check = false;
    } else if (allFilled && Math.abs(sum - v.total) < 0.01) {
      if (weak) {
        // amounts agree, but the row(s) were picked by a duplicate amount or a
        // words-only match: a person must confirm it is the right row
        status = 'REVIEW (amounts agree — check the row)';
        check = false;
      } else {
        status = 'VERIFIED (already filled, amounts agree)';
        check = true;
      }
    } else if (allFilled) {
      status = 'MISMATCH: tracker has ' + sum.toFixed(2);
      check = false;
    } else if (sum > v.total + 0.01) {
      status = 'MISMATCH: filled rows already exceed invoice (' + sum.toFixed(2) + ')';
      check = false;
    } else if (weak) {
      status = 'FILL (words-only match — check the row)';
      check = false;
    } else {
      status = 'FILL (tracker empty)';
      check = true;
    }
    hits.forEach(function (h) { h.used = true; });
    report.push([check, v.oc, v.total, v.subject.slice(0, 90),
                 hits.map(function (h) { return h.row; }).join(', '),
                 hits.map(function (h) { return h.name.slice(0, 50); }).join(' + '),
                 status,
                 hits.map(function (h) { return h.jira || 'automation'; }).join(', ')]);
  });
  // with no invoice read, every row would look "not covered", so skip the list
  var leftovers = !invoices.length ? [] :
      rows.filter(function (r) { return !r.used && r.monthSet; })
          .map(function (r) { return r.name.slice(0, 60); });

  // PDFs blocked by Google's limit appear in the report too, never ticked
  failed.sort().forEach(function (n) {
    report.push([false, n.replace(/\.pdf$/i, ''), '', '', '', '',
                 'NOT READ (Google limit) — run again later', '']);
  });

  // --- write the report tab ---
  var ss = SpreadsheetApp.getActive();
  var rep = ss.getSheetByName(RCONFIG.REPORT_SHEET) || ss.insertSheet(RCONFIG.REPORT_SHEET);
  rep.clear();
  rep.getRange(1, 1, 1, 8).setValues([['Apply?', 'Invoice', 'Amount', 'Invoice subject', 'Row(s)', 'Tracker job(s)', 'Status', 'Jira ticket(s)']]).setFontWeight('bold');
  rep.getRange(1, 10).setValue('Month: ' + monthKey);
  if (report.length) {
    // checkboxes first, values second — so the computed ticks are kept
    rep.getRange(2, 1, report.length, 1).insertCheckboxes();
    rep.getRange(2, 1, report.length, 8).setValues(report);
  }
  if (leftovers.length) {
    rep.getRange(report.length + 3, 2).setValue('Tracker rows for ' + monthKey + ' not covered by any invoice:');
    rep.getRange(report.length + 4, 2, leftovers.length).setValues(leftovers.map(function (n) { return [n]; }));
  }
  ss.setActiveSheet(rep);
  ui.alert('Reconciliation ready',
    report.length + ' invoice(s): ' + fromCache + ' from stored data, ' + parsedNew + ' newly read' +
    (failed.length ? ', ' + failed.length + ' NOT read (Google limit) — run again later' : '') + '.\n' +
    'Review the Reconciliation tab, tick/untick the Apply boxes, then run "Apply reconciliation".',
    ui.ButtonSet.OK);
}

/* ============================ STEP 2: APPLY ============================ */

function applyReconciliation() {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActive();
  var rep = ss.getSheetByName(RCONFIG.REPORT_SHEET);
  if (!rep) { ui.alert('Run "Reconcile invoices…" first.'); return; }
  var monthKey = String(rep.getRange(1, 10).getValue()).replace('Month: ', '').trim();
  var sheet = ss.getSheetByName(RCONFIG.SHEET_NAME);
  var data = rep.getRange(2, 1, Math.max(rep.getLastRow() - 1, 1), 8).getValues();
  var ticketRe = new RegExp(JIRA_PROJECT + '-\\d+');

  var filled = 0, jiraOk = 0, jiraFlags = [], notApplied = [], notesAdded = 0;
  data.forEach(function (line) {
    if (line[0] !== true || !line[4]) return;           // unchecked or no rows
    var total = line[2];
    // never apply a line without a readable amount (e.g. TOTAL NOT READABLE)
    if (typeof total !== 'number') {
      notApplied.push(line[1] + ': no readable amount — nothing written');
      return;
    }
    var rowNums = String(line[4]).split(',').map(function (s) { return parseInt(s.trim(), 10); }).filter(Boolean);

    // --- fill tracker: first empty row gets the remainder, other empty rows get 0 ---
    var already = 0;
    rowNums.forEach(function (r) {
      var v = sheet.getRange(r, RCONFIG.COL.INVOICED).getValue();
      if (typeof v === 'number') already += v;
    });
    // never write a negative remainder: filled rows exceeding the invoice is a
    // conflict for a human to resolve, not a gap to fill
    var remainder = Math.round((total - already) * 100) / 100;
    if (remainder < 0) {
      notApplied.push(line[1] + ': filled rows exceed the invoice by ' + (-remainder).toFixed(2) + ' — nothing written');
      return;
    }
    var first = true, mainRow = null;
    rowNums.forEach(function (r) {
      var cell = sheet.getRange(r, RCONFIG.COL.INVOICED);
      if (cell.getValue() === '' || cell.getValue() === null) {
        if (first) { cell.setValue(remainder); mainRow = r; }
        else { cell.setValue(0); notesAdded += noteBundle_(sheet, r, line[1], mainRow); }
        first = false; filled++;
      }
      var mCell = sheet.getRange(r, RCONFIG.COL.MONTH);
      if (String(mCell.getDisplayValue()).trim() === '') mCell.setValue(monthKey);
    });

    // --- write back to Jira (only real tickets; fill-or-verify, never overwrite) ---
    rowNums.forEach(function (r) {
      var key = (String(sheet.getRange(r, RCONFIG.COL.JIRA).getDisplayValue()).match(ticketRe) || [null])[0];
      if (!key) return;
      var amount = sheet.getRange(r, RCONFIG.COL.INVOICED).getValue();
      if (typeof amount !== 'number') return;
      var result = jiraSetInvoiced_(key, amount);
      if (result === 'ok') jiraOk++;
      else if (result) jiraFlags.push(key + ': ' + result);
    });
  });

  ui.alert('Apply done',
    'Tracker cells filled: ' + filled + '\nJira tickets updated/verified: ' + jiraOk +
    (notesAdded ? '\nBundle notes added: ' + notesAdded : '') +
    (notApplied.length ? '\nNot applied (review needed):\n  • ' + notApplied.join('\n  • ') : '') +
    (jiraFlags.length ? '\nJira flags:\n  • ' + jiraFlags.join('\n  • ') : ''),
    ui.ButtonSet.OK);
}

/* ============================ HELPERS ============================ */

// Mark a $0 bundle row so the empty-looking amount explains itself.
// Fills an empty note or appends; never replaces what a human wrote.
function noteBundle_(sheet, row, oc, mainRow) {
  var cell = sheet.getRange(row, RCONFIG.COL.NOTE);
  var cur = String(cell.getDisplayValue()).trim();
  var note = 'Invoiced under ' + oc + ' bundle, see row ' + mainRow;
  if (cur.indexOf(note) >= 0) return 0;   // already there
  cell.setValue(cur === '' ? note : cur + ' — ' + note);
  return 1;
}

// Write the month's parse memory next to the PDFs (readable JSON).
// Deleting this file in Drive forces a full re-read of the month.
function saveCache_(folder, file, name, cache) {
  cache.comment = 'Parsed invoice data used by reconcile_invoices. Delete this file to re-read all PDFs from scratch.';
  cache.updated = new Date().toISOString();
  var json = JSON.stringify(cache, null, 2);
  if (file) { file.setContent(json); return file; }
  return folder.createFile(name, json, 'application/json');
}

// PDF -> text via Drive conversion (needs Advanced Drive Service v2 enabled)
// Waits and retries when Google's OCR rate limit pushes back.
function pdfToText_(file) {
  Utilities.sleep(10000);  // gentle pacing between files
  var res = null;
  for (var attempt = 1; attempt <= 6; attempt++) {
    try {
      res = Drive.Files.insert(
        { title: 'tmp-ocr-' + file.getName() },
        file.getBlob(),
        { ocr: true, ocrLanguage: 'en' });
      break;  // success
    } catch (e) {
      if (String(e).indexOf('rate limit') === -1 || attempt === 6) throw e;
      Utilities.sleep(20000 * attempt);  // wait longer each retry: 20s, 40s, 60s…
    }
  }
  var text = DocumentApp.openById(res.id).getBody().getText();
  Drive.Files.remove(res.id);   // delete the temporary document
  return text;
}

function lastDataRow_(sheet) {
  var colA = sheet.getRange(1, 1, sheet.getMaxRows(), 1).getValues();
  for (var i = colA.length - 1; i >= 0; i--) {
    if (String(colA[i][0]).trim() !== '') return i + 1;
  }
  return 1;
}

// Match one invoice to tracker rows: exact amount first, then names, then bundles.
function matchInvoice_(v, rows) {
  var free = rows.filter(function (r) { return !r.used; });
  // 1) unique exact amount match on a filled row
  var exact = free.filter(function (r) { return typeof r.inv === 'number' && Math.abs(r.inv - v.total) < 0.01; });
  if (exact.length === 1) { exact[0].weak = false; return exact; }   // amount agreement = confident
  // 2) token matching against subject (cost centers, year, quarters and
  //    filler words carry no signal, so they are excluded)
  var stop = { 'the': 1, 'for': 1, 'and': 1, 'q1': 1, 'q2': 1, 'q3': 1, 'q4': 1 };
  stop[INVOICE_YEAR] = 1;
  function toks(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9#\/-]+/g, ' ').split(' ')
      .filter(function (t) { return t.length > 1 && !stop[t] && !/^cc\d+$/.test(t); });
  }
  // expand number ranges like "#104-106" so #104, #105 and #106 all match
  var subject = String(v.subject).replace(/#(\d+)\s*[-–]\s*(\d+)/g, function (m, a, b) {
    var from = parseInt(a, 10), to = parseInt(b, 10), out = [];
    if (to <= from || to - from > 50) return m;
    for (var n = from; n <= to; n++) out.push('#' + n);
    return out.join(' ');
  });
  var st = toks(subject);
  var scored = free.map(function (r) {
    var rt = toks(r.name), n = 0;
    rt.forEach(function (t) { if (st.indexOf(t) >= 0) n++; });
    // a numbered token like "#61" identifies the job — a row only matches
    // if all its numbered tokens appear in the (expanded) subject
    var hashOk = rt.every(function (t) { return !/^#\d+$/.test(t) || st.indexOf(t) >= 0; });
    // confident = identified by its # number, or every word of the row name
    // appears in the subject; anything less is a words-only guess
    var hashNamed = rt.some(function (t) { return /^#\d+$/.test(t) && st.indexOf(t) >= 0; });
    return { r: r, score: n, frac: rt.length ? n / rt.length : 0, hashOk: hashOk,
             confident: hashNamed || (rt.length > 0 && n === rt.length) };
  }).filter(function (x) { return x.score >= 2 && x.frac >= 0.5 && x.hashOk; })
    .sort(function (a, b) { return b.score - a.score; });
  if (!scored.length && exact.length > 1) { exact[0].weak = true; return [exact[0]]; } // duplicate amount: human reviews
  if (!scored.length) return [];
  scored[0].r.weak = !scored[0].confident;
  var hits = [scored[0].r];
  // 3) bundle: add further matching rows only while the invoice total is not
  //    yet covered — by invoiced amounts, or by estimates on empty rows
  //    (invoices can exceed estimates through minimum charges, so a single
  //    strong match is kept even when its estimate falls short)
  function covered_() {
    var sum = 0, usable = true;
    hits.forEach(function (h) {
      var val = (typeof h.inv === 'number') ? h.inv : (typeof h.est === 'number' ? h.est : null);
      if (val === null) usable = false; else sum += val;
    });
    return usable && sum >= v.total * 0.98;
  }
  for (var i = 1; i < scored.length; i++) {
    if (covered_()) break;
    scored[i].r.weak = !scored[i].confident;
    hits.push(scored[i].r);
  }
  return hits;
}

// Set Jira invoiced field: fill if empty/0, verify if equal, flag if different.
function jiraSetInvoiced_(key, amount) {
  var props = PropertiesService.getScriptProperties();
  var auth = 'Basic ' + Utilities.base64Encode(props.getProperty('JIRA_EMAIL') + ':' + props.getProperty('JIRA_TOKEN'));
  var get = UrlFetchApp.fetch(JIRA_BASE + '/rest/api/3/issue/' + key + '?fields=' + JIRA_INVOICED_FIELD,
    { headers: { Authorization: auth }, muteHttpExceptions: true });
  if (get.getResponseCode() !== 200) return 'read error ' + get.getResponseCode();
  var current = JSON.parse(get.getContentText()).fields[JIRA_INVOICED_FIELD];
  if (typeof current === 'number' && current !== 0) {
    return Math.abs(current - amount) < 0.01 ? 'ok' : 'has ' + current + ', tracker says ' + amount + ' — NOT changed';
  }
  var body = {}; body[JIRA_INVOICED_FIELD] = amount;
  var put = UrlFetchApp.fetch(JIRA_BASE + '/rest/api/3/issue/' + key,
    { method: 'put', contentType: 'application/json', payload: JSON.stringify({ fields: body }),
      headers: { Authorization: auth }, muteHttpExceptions: true });
  return put.getResponseCode() === 204 ? 'ok' : 'write error ' + put.getResponseCode();
}
