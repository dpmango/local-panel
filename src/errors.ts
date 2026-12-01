export class PanelError extends Error {
  constructor(
    message: string,
    public status = 400,
    public code?: 'revision_conflict',
  ) {
    super(message)
  }
}
