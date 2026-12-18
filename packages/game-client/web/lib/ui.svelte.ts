/** UI-only state shared by screens: selection for targeting, busy flag and the last error toast. */
class Ui {
  selectedCard = $state<number | null>(null);
  selectedPotion = $state<number | null>(null);
  busy = $state(false);
  error = $state('');
  showDeck = $state(false);
  showLog = $state(true);
  showNewRun = $state(false);
  #t: ReturnType<typeof setTimeout> | null = null;

  clearSelection() { this.selectedCard = null; this.selectedPotion = null; }

  async run(p: Promise<{ ok: boolean; error?: string }>): Promise<boolean> {
    this.busy = true;
    try {
      const r = await p;
      if (!r.ok) this.toast(r.error ?? 'Not allowed');
      return r.ok;
    } finally { this.busy = false; }
  }

  toast(msg: string) {
    this.error = msg;
    if (this.#t) clearTimeout(this.#t);
    this.#t = setTimeout(() => { this.error = ''; }, 3500);
  }
}

export const ui = new Ui();
