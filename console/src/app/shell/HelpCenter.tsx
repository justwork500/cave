import {
  Button, DrawerBody, DrawerHeader, DrawerHeaderTitle, OverlayDrawer,
} from "@fluentui/react-components";
import { DismissRegular, QuestionCircleRegular } from "@fluentui/react-icons";

/** Where the FAQ lives. Until its own page exists this is the project on GitHub; change it here only. */
export const FAQ_URL = "https://github.com/justwork500/cave";

const QUESTIONS = [
  "How do I add a Kasa plug?",
  "How do I test an automation safely?",
  "How do I let someone use one dashboard?",
  "How do I back up and restore?",
];

/** The Help Center: a short list of common questions and a link to the full FAQ. */
export function HelpCenter({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <OverlayDrawer position="end" open={open} onOpenChange={(_, d) => !d.open && onClose()} aria-label="Help Center">
      <DrawerHeader>
        <DrawerHeaderTitle action={<Button appearance="subtle" icon={<DismissRegular />} aria-label="Close Help Center"
                                           onClick={onClose} />}>
          Help Center
        </DrawerHeaderTitle>
      </DrawerHeader>
      <DrawerBody>
        <div className="stack">
          <p>Answers to common questions are in the CAVE FAQ on GitHub. It covers setup, devices, automations, scripts, access and backups.</p>
          <h3>Popular questions</h3>
          <ul className="help-list">{QUESTIONS.map((q) => <li key={q}>{q}</li>)}</ul>
          <h3>On this page</h3>
          <p>Look for the <span className="hint-sample" aria-hidden="true">?</span> circles next to settings. They explain that setting where you use it.</p>
          <h3>Report a problem</h3>
          <p>Open an issue on GitHub with what you did and what you expected.</p>
          <div>
            <a className="mode-link" href={FAQ_URL} target="_blank" rel="noopener noreferrer">Open the FAQ on GitHub</a>
          </div>
        </div>
      </DrawerBody>
    </OverlayDrawer>
  );
}

export { QuestionCircleRegular };
