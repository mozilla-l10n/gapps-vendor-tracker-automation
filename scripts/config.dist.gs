// LOCAL ONLY — this is your filled-in config.gs for the Apps Script project.
// It is delivered OUTSIDE the repo folder on purpose: it must NEVER be
// committed or uploaded to GitHub. In the Apps Script project it becomes the
// file named "config". In a local git checkout it would be
// scripts/config.gs, which .gitignore excludes.
 
// Jira Cloud base URL, e.g. https://<site>.atlassian.net (no trailing slash).
const JIRA_BASE = 'https://mozilla-hub.atlassian.net';
 
// Key of the Jira project used for vendor intake tickets, e.g. ABC.
const JIRA_PROJECT = 'L10NV';
 
// Jira custom field IDs from the intake form, e.g. customfield_12345.
const JIRA_CC_FIELD = 'customfield_10450';        // cost center
const JIRA_NAME_FIELD = 'customfield_10447';      // tracker row name
const JIRA_DEADLINE_FIELD = 'customfield_10451';  // deadline (yyyy-mm-dd)
const JIRA_LOCALE_FIELD = 'customfield_10454';    // target locales
const JIRA_INVOICED_FIELD = 'customfield_10814';  // invoiced amount
 
// Drive folder ID of the invoice folder for INVOICE_YEAR.
// Mother Tongue > Invoice > 2026
const INVOICE_FOLDER_ID = '1hm9sR2iCHiDERNdh8NKTZ_AvZQmrFX2p';
 
// Calendar year the invoice folder covers.
const INVOICE_YEAR = '2026';
 
// Jira assignee first name -> name used in the tracker's Mozilla PM column.
const PM_ALIAS = { 'Francesco': 'Flod' };

// --- Smartling ---
// Account UID, shown on Account Settings → API in Smartling.
const SMARTLING_ACCOUNT_UID = '3f16c2f8';

// Projects whose jobs have no Jira ticket: the sync creates rows for them.
// Every other project is read too, but only to fill rows the Jira sync made.
// contentType / cc / tone / rate / pm are the defaults written on new rows;
// leave any of them out to keep that cell empty.
const SMARTLING_CMS_PROJECTS = {
  '04e8a0b47': { contentType: 'firefox.com CMS',  cc: '25000', tone: 'de: informal', rate: 'Transcreation' },  // Firefox.com CMS Production
  '4d05e02e1': { contentType: 'mozilla.org CMS',  cc: '25000', tone: 'de: informal', rate: 'Transcreation' },  // Bedrock CMS Production
  '874b29536': { contentType: 'firefox.com',      cc: '25000', tone: 'de: informal', rate: 'Transcreation' },  // Firefox.com Site (GitHub)
  'cd488184f': { contentType: 'mozilla.org CMS',  cc: '25000', tone: 'de: informal', rate: 'Transcreation' }   // Mozilla.org Site (GitHub)
};

// Smartling locale id -> tracker spelling. Anything not listed is kept as is.
const SMARTLING_LOCALE_MAP = {
  'de-DE': 'de', 'fr-FR': 'fr', 'id-ID': 'id', 'it-IT': 'it', 'ja-JP': 'ja', 'nl-NL': 'nl',
  'pl-PL': 'pl', 'ru-RU': 'ru', 'tr-TR': 'tr', 'ar-SA': 'ar', 'hi-IN': 'hi', 'ms-MY': 'ms'
};
