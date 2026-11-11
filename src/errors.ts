export class PanelError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
