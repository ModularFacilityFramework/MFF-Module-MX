// User help (core v0.1.303): a "?" that opens a help page, and hover tips for
// fields and column headings. The texts live in MFF-Module-Help-Documentation docs/help/mx/ (one page
// per tab: rawdata, registerplate, page-access; tips in tips.md under the same
// names). An older core has neither component: icons then draw nothing and
// tips show their label unchanged.
import React from 'react';

const MODULE = 'mx';

// helpFor(coreApi, 'rawdata') gives:
//   icon(anchor, label)      a "?" opening page 'rawdata' at that anchor
//   tip(key, label, anchor)  the label with the tip `key` from tips.md "## rawdata"
export function helpFor(coreApi, page) {
  const ui = (coreApi && coreApi.ui) || {};
  const HelpIcon = ui.HelpIcon;
  const HelpTip = ui.HelpTip;
  return {
    icon: (anchor, label) => (HelpIcon ? <HelpIcon module={MODULE} page={page} anchor={anchor} label={label} /> : null),
    tip: (key, label, anchor) => (HelpTip ? <HelpTip module={MODULE} tab={page} tipKey={key} anchor={anchor}>{label}</HelpTip> : label)
  };
}
