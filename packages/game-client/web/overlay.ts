/**
 * Entry for every overlay page (/overlay/<name>.html). The page's <body data-overlay="..."> picks what to show.
 * Each overlay is its own TikTok LIVE Studio Link source (owner request), transparent, scaled to the source size.
 */
import { mount, type Component } from 'svelte';
import './overlay/overlay.css';
import ActionQueue from './overlay/ActionQueue.svelte';
import SuperMeter from './overlay/SuperMeter.svelte';
import SuperPopup from './overlay/SuperPopup.svelte';
import GiftAlert from './overlay/GiftAlert.svelte';
import Leaderboard from './overlay/Leaderboard.svelte';
import AllQueues from './overlay/AllQueues.svelte';
import GiftRules from './overlay/GiftRules.svelte';

const pages: Record<string, { c: Component<any>; props?: Record<string, unknown> }> = {
  'action-queue': { c: ActionQueue },
  'super-attack-meter': { c: SuperMeter },
  'super-attack-popup': { c: SuperPopup },
  'gift-alert': { c: GiftAlert },
  'leaderboard': { c: Leaderboard, props: { scope: 'session' } },
  'leaderboard-daily': { c: Leaderboard, props: { scope: 'daily' } },
  'leaderboard-alltime': { c: Leaderboard, props: { scope: 'alltime' } },
  'all-queues': { c: AllQueues },
  'gift-rules': { c: GiftRules },
};

const name = document.body.dataset.overlay ?? '';
const page = pages[name];
const target = document.getElementById('app')!;
if (page) mount(page.c, { target, props: page.props ?? {} });
else target.textContent = `Unknown overlay "${name}"`;
