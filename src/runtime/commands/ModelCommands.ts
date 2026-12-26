import { chatGptMessage } from "./ChatGptMessages.ts";
import type { AppLocale } from "../../protocol/appPreferences.ts";
import type { ModelConnectionStore } from "../model/ModelConnectionStore.ts";
import type { CommandFor } from "./Command.ts";

export function handleModelCommand(
  request: CommandFor<"model">,
  models: ModelConnectionStore,
  locale: AppLocale,
): unknown {
  switch (request.type) {
    case "model.chatgpt.accounts":
      return models.requireChatGpt().listAccounts();
    case "model.chatgpt.sign-in":
      return models.requireChatGpt().startSignIn({
        ...(request.accountId === undefined
          ? {}
          : { accountId: request.accountId }),
        requestPlanConsent: request.requestPlanConsent,
      });
    case "model.chatgpt.sign-in-cancel":
      return models.requireChatGpt().cancelSignIn(request.attemptId);
    case "model.chatgpt.sign-in-status": {
      const result = models.requireChatGpt().signInStatus(request.attemptId);
      return result.error === undefined
        ? result
        : { ...result, message: chatGptMessage(result.error, locale) };
    }
    case "model.chatgpt.models":
      return models.requireChatGpt().listModels(request.accountId);
    case "model.chatgpt.refresh":
      return models.requireChatGpt().refresh(request.accountId);
    case "model.chatgpt.disconnect":
      return models.requireChatGpt().disconnect(request.accountId);
    case "model.read":
      return models.view();
    case "model.save":
      return models.save(request.connection, request.activate);
    case "model.copy":
      return models.copy(request.connectionId, request.name);
    case "model.select":
      return models.select(request.connectionId);
    case "model.delete":
      return models.delete(request.connectionId);
    case "model.models":
      return models.listModels(request);
    case "model.test":
      return models.test(request.connection, locale);
  }
}
