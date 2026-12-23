/** A publication raced a read. Keep the previous view and retry the read;
 * this is not an interrupted model command or a terminal observation failure. */
export class ConversationReadPending extends Error {
  constructor() {
    super("Conversation workspace is still being synchronized");
    this.name = "ConversationReadPending";
  }
}
