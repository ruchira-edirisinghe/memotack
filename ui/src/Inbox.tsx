import { FileText, Image, Mic, Plus, Trash2, Video } from "lucide-react";
import { fileUrl, type State, type Task } from "./bridge";
import { Player, type Option } from "./Pop";
import { name, Sorter, type Acts } from "./cards";
import { when } from "./useApp";

const KIND = { voice: Mic, photo: Image, video: Video, file: FileText } as const;

const ORDERS: Option[] = [["new", "Newest first", "What you caught last is on top."], ["old", "Oldest first", "What has waited longest is on top."], ["kind", "Type", "Voice, photo, video, then text"], ["name", "Name", "A to Z"]];

/** Notes that still need a place. Everything needed to decide is on the card itself. */
export function Inbox({ s, open, act, add }: { s: State; open: (id: string) => void; act: Acts; add: () => void }) {
  const list = s.tasks.filter((t) => t.status === "open" && !t.sorted), by: string = s.settings.sort_inbox ?? "new";
  const kind = (t: Task) => { const i = ["voice", "photo", "video", "file"].indexOf(s.files.find((f) => f.task === t.id)?.kind ?? ""); return i < 0 ? 9 : i; };
  list.sort((a, b) => (by === "old" ? a.created - b.created : by === "kind" ? kind(a) - kind(b) : by === "name" ? name(a, s).localeCompare(name(b, s), undefined, { numeric: true, sensitivity: "base" }) : 0) || b.created - a.created);
  return (
    <>
      <header className="bar"><h1>Inbox</h1>{list.length > 0 && <Sorter k="sort_inbox" value={by} options={ORDERS} title="Sort the inbox by" />}</header>
      {!list.length ? <div className="empty"><img src="./art/inbox.webp" alt="" /><h2>All sorted</h2><p>Quick notes, recordings and photos wait here until you give them a place.</p><button className="big" onClick={add}><Plus />Add a note</button></div>
        : <><p className="lead">{list.length === 1 ? "1 note needs a place." : `${list.length} notes need a place.`} Tap a space to file it.</p>{list.map((t) => {
          const file = s.files.find((f) => f.task === t.id), I = file ? KIND[file.kind] : FileText;
          return <article className="sort" key={t.id}>
            <div className="who"><button className="open" onClick={() => open(t.id)}>{file?.kind === "photo" && file.here ? <img src={fileUrl(file)} alt="" /> : <i><I /></i>}<span><b>{name(t, s)}</b><small>Added {when(t.created)}</small></span></button><button className="ib" aria-label={"Delete " + name(t, s)} onClick={() => act.remove(t)}><Trash2 /></button></div>
            {file?.kind === "voice" && file.here && <Player src={fileUrl(file)} seconds={file.seconds} />}
            <div className="chips">{s.spaces.map((x) => <button key={x.id} className={"chip c-" + x.colour} onClick={() => act.place(t, x)}><i className="dot" />{x.name}</button>)}</div>
          </article>;
        })}</>}
    </>
  );
}
