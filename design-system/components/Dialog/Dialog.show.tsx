import { useState, type ReactNode } from "react";
import { cx } from "../shared/cx";
import { Row, type Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { FormField } from "../FormField/FormField";
import { NavList } from "../NavList/NavList";
import { PasswordInput } from "../PasswordInput/PasswordInput";
import { Textarea } from "../Textarea/Textarea";
import { TextInput } from "../TextInput/TextInput";
import { Dialog } from "./Dialog";
import { DIALOG_PANEL, DialogBody, DialogContext, DialogFooter, DialogHeader, type DialogTone } from "./DialogParts";

interface StillDialogProps {
  title: string;
  subtitle?: ReactNode;
  description?: ReactNode;
  tone?: DialogTone;
  hideClose?: boolean;
  divided?: boolean;
  width?: string;
  children: ReactNode;
}

/** The dialog's look without its behavior, so several fit on one page and the page stays usable. */
function StillDialog({ title, subtitle, description, tone, hideClose = false, divided, width = "w-[400px]", children }: StillDialogProps) {
  const [scrolls, setScrolls] = useState(false);
  return (
    <DialogContext.Provider value={{ titleId: `still-${title}`, title, subtitle, description, tone, hideClose, onClose: () => {}, scrolls, onScrolls: setScrolls }}>
      <div className={cx(DIALOG_PANEL, width)}>
        <DialogHeader divided={divided} />
        {children}
      </div>
    </DialogContext.Provider>
  );
}

function Scrim({ children }: { children: ReactNode }) {
  return <div className="-m-5 self-stretch flex flex-wrap items-start gap-6 bg-(--c-scrim) p-8">{children}</div>;
}

function Questions() {
  return (
    <Scrim>
      <StillDialog title="Delete web-01?" hideClose>
        <DialogBody>
          <p>You can bring it back from Recently deleted in Settings, Sync.</p>
        </DialogBody>
        <DialogFooter>
          <Button>Cancel</Button>
          <Button variant="danger">Delete</Button>
        </DialogFooter>
      </StillDialog>
      <StillDialog title="Let agents use this vault?" tone="warn">
        <DialogBody>
          <p>Agents can open sessions to its assets and type its passwords into those assets.</p>
        </DialogBody>
        <DialogFooter>
          <Button>Cancel</Button>
          <Button variant="primary">Trust this vault</Button>
        </DialogFooter>
      </StillDialog>
      <StillDialog title="Use this vault here?" tone="warn">
        <DialogBody>
          <p>It is open on Office iMac. That computer will lock it when you take over.</p>
        </DialogBody>
        <DialogFooter>
          <Button>Not now</Button>
          <Button variant="primary">Take over</Button>
        </DialogFooter>
      </StillDialog>
      <StillDialog title="Erase this vault for good?" tone="danger">
        <DialogBody>
          <p>All 19 entries and every backup are deleted. Nobody can undo this.</p>
        </DialogBody>
        <DialogFooter>
          <Button>Keep it</Button>
          <Button variant="danger">Erase</Button>
        </DialogFooter>
      </StillDialog>
    </Scrim>
  );
}

function Forms() {
  return (
    <Scrim>
      <StillDialog title="Rename vault" description="Everyone who opens it sees the new name">
        <DialogBody>
          <FormField label="Vault name">
            <TextInput defaultValue="Acme Infrastructure" />
          </FormField>
        </DialogBody>
        <DialogFooter>
          <Button>Cancel</Button>
          <Button variant="primary">Rename</Button>
        </DialogFooter>
      </StillDialog>
      <StillDialog title="Password history" subtitle="Domain Admin">
        <DialogBody>
          <p>Changed 3 times. The last change was on December 12.</p>
        </DialogBody>
        <DialogFooter>
          <Button>Done</Button>
        </DialogFooter>
      </StillDialog>
    </Scrim>
  );
}

const LONG_NAME = "Northwind_Infrastructure_Production_and_Disaster_Recovery_Credentials_2026_EU_West";

function LongNames() {
  return (
    <Scrim>
      <StillDialog title={`Let agents use ${LONG_NAME}?`} tone="warn">
        <DialogBody>
          <p>{LONG_NAME} stays open until Conduit quits.</p>
        </DialogBody>
        <DialogFooter>
          <Button>Cancel</Button>
          <Button variant="primary">Trust this vault</Button>
        </DialogFooter>
      </StillDialog>
      <StillDialog title="Vault settings" subtitle={<span className="truncate">{LONG_NAME}</span>}>
        <DialogBody>
          <p>The title keeps its line and the name beside it is cut.</p>
        </DialogBody>
      </StillDialog>
      <StillDialog title="Rename vault" description={`Now it is called ${LONG_NAME}`}>
        <DialogBody>
          <FormField label={`New name for ${LONG_NAME}`}>
            <TextInput defaultValue={LONG_NAME} />
          </FormField>
        </DialogBody>
      </StillDialog>
    </Scrim>
  );
}

const PAGES = [
  { id: "general", label: "General", icon: "settings" },
  { id: "credentials", label: "Credentials", icon: "key" },
  { id: "information", label: "Information", icon: "infoCircle" },
] as const;

function WithPages() {
  const [page, setPage] = useState("general");
  return (
    <Scrim>
      <StillDialog title="New SSH entry" divided width="w-[720px]">
        <div className="flex border-y border-hairline">
          <NavList aria-label="Pages" items={PAGES} value={page} onChange={setPage} className="w-44 shrink-0 border-r border-hairline p-2" />
          <DialogBody divided>
            <FormField label="Name" required>
              <TextInput placeholder="Production server" />
            </FormField>
            <div className="grid grid-cols-[1fr_6rem] gap-3">
              <FormField label="Host">
                <TextInput placeholder="192.168.1.1" />
              </FormField>
              <FormField label="Port">
                <TextInput defaultValue="22" />
              </FormField>
            </div>
          </DialogBody>
        </div>
        <DialogFooter divided>
          <Button variant="ghost" className="mr-auto">
            Back
          </Button>
          <Button>Cancel</Button>
          <Button variant="primary">Create</Button>
        </DialogFooter>
      </StillDialog>
    </Scrim>
  );
}

function Schedule({ children }: { children?: ReactNode }) {
  return (
    <StillDialog title="New scheduled chat" description="Each run is a chat in your list" width="h-80 w-[400px]">
      <div className="flex min-h-0 flex-1 flex-col border-y border-hairline">
        <DialogBody divided>
          <FormField label="Name" required>
            <TextInput defaultValue="Night watch" />
          </FormField>
          <FormField label="Time">
            <TextInput type="time" defaultValue="02:30" />
          </FormField>
          {children}
        </DialogBody>
      </div>
      <DialogFooter divided>
        <Button>Cancel</Button>
        <Button variant="primary">Create</Button>
      </DialogFooter>
    </StillDialog>
  );
}

function KeptHere({ texts, footer = true }: { texts: readonly string[]; footer?: boolean }) {
  return (
    <StillDialog title="What Conduit keeps on this computer" width="max-h-80 w-[400px]">
      <DialogBody>
        {texts.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </DialogBody>
      {footer && (
        <DialogFooter>
          <Button>Done</Button>
        </DialogFooter>
      )}
    </StillDialog>
  );
}

function LongBody() {
  return (
    <Scrim>
      <KeptHere texts={KEPT_HERE.slice(0, 2)} />
      <KeptHere texts={KEPT_HERE} />
      <KeptHere texts={KEPT_HERE} footer={false} />
      <Schedule />
      <Schedule>
        <FormField label="Instructions" required description="Sent to the agent as the first message of each run">
          <Textarea rows={6} defaultValue="Check the shop and the servers behind it." />
        </FormField>
      </Schedule>
    </Scrim>
  );
}

/** What the long dialog says, a few lines each. */
const KEPT_HERE = [
  "Vaults are files on this computer, encrypted with your master password. The password itself never leaves this computer, so write it down somewhere safe.",
  "Your master password is kept only when you turn on a way to unlock without typing it. It is then sealed by this computer's own secure storage.",
  "Chats are saved as they go, each in an encrypted file of its own. In Settings you choose how long old ones stay. Pinned chats stay until you delete them.",
  "Screenshots that agents take are kept encrypted for 30 days. They can show anything that was on the screen, including secrets. Claude Code and Codex keep them in their own chat history too.",
  "Agent activity lists every request an agent sent to Conduit's tools. It is kept encrypted for 90 days and is never synced.",
  "Deleted entries wait in Recently deleted until you erase them for good. Local backups go to the folder you picked and open with your master password.",
] as const;

function Live() {
  const [open, setOpen] = useState<"none" | "unlock" | "long" | "stacked">("none");
  const [password, setPassword] = useState("");
  const close = () => setOpen("none");
  return (
    <Row>
      <Button onClick={() => setOpen("unlock")}>Open a form</Button>
      <Button onClick={() => setOpen("long")}>Open a long one</Button>
      <Button onClick={() => setOpen("stacked")}>Open one that asks</Button>
      <Dialog
        open={open === "unlock"}
        onClose={close}
        title="Unlock Acme Infrastructure"
        size="sm"
        onSubmit={close}
        footer={
          <>
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary">
              Unlock
            </Button>
          </>
        }
      >
        <FormField label="Master password">
          <PasswordInput autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
        </FormField>
      </Dialog>
      <Dialog open={open === "long"} onClose={close} closeOnScrim title="What Conduit keeps on this computer" size="sm" short footer={<Button onClick={close}>Done</Button>}>
        {KEPT_HERE.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </Dialog>
      <Dialog
        open={open === "stacked"}
        onClose={close}
        layer="stacked"
        tone="danger"
        title="Erase this vault for good?"
        size="sm"
        footer={
          <>
            <Button onClick={close}>Keep it</Button>
            <Button variant="danger" onClick={close}>
              Erase
            </Button>
          </>
        }
      >
        <p>All 19 entries and every backup are deleted. Nobody can undo this.</p>
      </Dialog>
    </Row>
  );
}

const show: Show = {
  group: "Overlays",
  summary: "Stops everything for one question or one short form. The page behind it waits.",
  examples: [
    { title: "Questions", note: "The title asks. The buttons answer with the same verb.", render: Questions },
    { title: "Forms", render: Forms },
    { title: "Long names", note: "A name of 80 letters without a space wraps, and nothing scrolls sideways.", render: LongNames },
    { title: "With pages", note: "layout=\"custom\": the screen puts the header, a list and the body together itself. Lines around the body: divided on the header, the body and the footer.", render: WithPages },
    { title: "A body that scrolls", note: "The header and the buttons stay, and lines appear around the body while it is too long. The fields end at the same place with and without the scrollbar.", render: LongBody },
    { title: "Try it", note: "Escape closes it, Tab stays inside, and focus goes back to the button. The long one is short: at most 60% of the window high.", render: Live },
  ],
};

export default show;
