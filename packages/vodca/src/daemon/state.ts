import { EventEmitter } from "node:events";
import type { State } from "vodca-client";

export class StateStore extends EventEmitter {
  private state: State = {
    revision: 0,
    playback: {
      status: "idle",
      item_id: null,
      segment: 0,
      offset_cp: 0,
      frame: 0,
      rate: 1,
      paused_reason: null,
      error: null,
    },
    sink: { connected: false, client: null },
    helper: null,
    latest_item_id: null,
    queue: [],
    usage: { chars_today: 0, chars_month: 0, credits_today: 0, credits_month: 0 },
  };

  get(): State {
    return this.state;
  }

  update(patch: (s: State) => State): State {
    this.state = { ...patch(this.state), revision: this.state.revision + 1 };
    this.emit("change", this.state);
    return this.state;
  }
}
