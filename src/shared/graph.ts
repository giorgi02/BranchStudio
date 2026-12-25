/** A line between the centres of two neighbouring rows. */
export interface Segment {
  from: number;
  to: number;
  color: number;
}

export interface GraphRow {
  lane: number;
  color: number;
  /** Lines arriving from the row above. */
  top: Segment[];
  /** Lines leaving to the row below. */
  bottom: Segment[];
}

interface Lane {
  /** The commit this lane is waiting for. */
  hash: string;
  color: number;
  /** Lane position the line starts from in the previous row. */
  from: number;
}

/**
 * Assigns commits to lanes. Commits must arrive children first (`git log`
 * order). Rows can be added in batches; earlier rows never change except for
 * the last one's `bottom`.
 */
export class GraphBuilder {
  readonly rows: GraphRow[] = [];
  private lanes: (Lane | undefined)[] = [];
  /** Lines from a merge into a lane that already existed. */
  private joins: { from: number; lane: number }[] = [];
  private nextColor = 0;

  add(commits: Iterable<{ hash: string; parents: string[] }>): void {
    for (const commit of commits) this.addCommit(commit.hash, commit.parents);
    const last = this.rows.at(-1);
    if (last) last.bottom = this.segments();
  }

  private addCommit(hash: string, parents: string[]): void {
    let lane = this.lanes.findIndex(l => l?.hash === hash);
    const color = lane >= 0 ? this.lanes[lane]!.color : this.nextColor++;
    if (lane < 0) lane = this.freeLane();

    const top = this.segments(hash, lane);
    const previous = this.rows.at(-1);
    if (previous) previous.bottom = top;
    this.rows.push({ lane, color, top, bottom: [] });

    this.joins = [];
    this.lanes.forEach((l, i) => {
      if (l?.hash === hash) this.lanes[i] = undefined;
      else if (l) l.from = i;
    });

    parents.forEach((parent, i) => {
      if (i === 0) {
        this.lanes[lane] = { hash: parent, color, from: lane };
        return;
      }
      const existing = this.lanes.findIndex(l => l?.hash === parent);
      if (existing >= 0) this.joins.push({ from: lane, lane: existing });
      else this.lanes[this.freeLane()] = { hash: parent, color: this.nextColor++, from: lane };
    });
  }

  /** Lines from the last row to the next; lanes waiting for `hash` end in `target`. */
  private segments(hash?: string, target = 0): Segment[] {
    const end = (i: number) => (hash !== undefined && this.lanes[i]!.hash === hash ? target : i);
    const result: Segment[] = [];
    this.lanes.forEach((l, i) => l && result.push({ from: l.from, to: end(i), color: l.color }));
    for (const j of this.joins) result.push({ from: j.from, to: end(j.lane), color: this.lanes[j.lane]!.color });
    return result;
  }

  private freeLane(): number {
    const free = this.lanes.findIndex(l => !l);
    return free >= 0 ? free : this.lanes.length;
  }
}
