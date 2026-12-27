/**
 * Draftsman's side panel in Google Docs.
 *
 * @OnlyCurrentDoc
 *
 * Only this Doc: the panel asks Google for nothing else. The checks are in
 * Panel.js (DraftsmanPanel), bundled from Draftsman's own source.
 */

function onOpen() {
  DocumentApp.getUi().createAddonMenu().addItem('Check document', 'showSidebar').addToUi();
}

function onInstall() {
  onOpen();
}

function showSidebar() {
  DocumentApp.getUi().showSidebar(HtmlService.createHtmlOutputFromFile('Sidebar').setTitle('Draftsman'));
}

/** What the sidebar shows: the metrics strip and how many findings there are. */
function panelState() {
  return DraftsmanPanel.panelState(DocumentApp.getActiveDocument().getBody());
}
