// User help: a "?" that opens a help page, and hover tips for
// fields and column headings. The texts live in MFF-Module-Help-Documentation docs/help/mx/ (one page
// per tab: rawdata, registerplate; tips in tips.md under the same
// names).
import React from 'react';

const MODULE = 'mx';

// helpFor(coreApi, 'rawdata') gives:
//   icon(anchor, label)      a "?" opening page 'rawdata' at that anchor
//   tip(key, label, anchor)  the label with the tip `key` from tips.md "## rawdata"
export function helpFor(coreApi, page) {
  const { HelpIcon, HelpTip } = coreApi.ui;
  return {
    icon: (anchor, label) => <HelpIcon module={MODULE} page={page} anchor={anchor} label={label} />,
    tip: (key, label, anchor) => <HelpTip module={MODULE} tab={page} tipKey={key} anchor={anchor}>{label}</HelpTip>
  };
}
