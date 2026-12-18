/** WebSocket topics the Live Runtime publishes (proposal §17, DATA_MODELS §10). */
export const TOPICS = [
  'game.state', 'game.log',
  'queues.gifts', 'queues.aggregation', 'queues.actions', 'queues.current', 'queues.completed', 'queues.superAttack',
  'leaderboard.session', 'leaderboard.daily', 'leaderboard.alltime',
  'alerts.gift', 'connection.tiktok', 'runtime.health', 'rules.gift',
] as const;

export type Topic = (typeof TOPICS)[number];

export const isTopic = (t: string): t is Topic => (TOPICS as readonly string[]).includes(t);
