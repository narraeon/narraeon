import type { AppLocale } from "../protocol/appPreferences.ts";

// Saved image operations retain the Runtime's original message. Resolve it at
// display time so reopening an operation also respects the current language.
const messages = {
  "Stability AI filtered this request (HTTP 403).":
    "Stability AI 因内容过滤拒绝了请求（HTTP 403）。",
  "Choose an image provider and name the connection.":
    "请选择生图服务，并给连接起一个名字。",
  "Enter an API key for this image service.": "请输入这个生图服务的 API 密钥。",
  "Configure an API key for the selected image service.":
    "请为所选生图服务配置 API 密钥。",
  "The image service credential is invalid.": "生图服务凭据无效。",
  "Enter a model for the image service.": "请填写生图模型。",
  "Enter a valid image model path for the selected service.":
    "请填写所选生图服务支持的模型路径。",
  "A fal model path must include its owner and app.":
    "fal 模型路径需要包含所有者和应用名。",
  "Use an HTTP(S) image service URL without credentials, a query or a fragment.":
    "请填写 HTTP(S) 生图服务地址，移除其中的凭据、查询参数和片段。",
  "A separate tool model is only used by the Responses image tool.":
    "只有 Responses 生图工具可以单独指定工具模型。",
  "A workflow is only used by a ComfyUI image connection.":
    "只有 ComfyUI 生图连接使用工作流。",
  "Invalid ComfyUI API workflow.": "ComfyUI API 工作流无效。",
  "ComfyUI requires a workflow, prompt node, input field and output node.":
    "请填写 ComfyUI 工作流、提示词节点、输入字段和输出节点。",
  "The ComfyUI workflow exceeds 2 MiB.": "ComfyUI 工作流超过 2 MiB 上限。",
  "Select a text input and an image output node from the ComfyUI API workflow.":
    "请从 ComfyUI API 工作流中选择提示词的文本输入字段与图片输出节点。",
  "ComfyUI could not complete the workflow.": "ComfyUI 未能执行完工作流。",
  "ComfyUI returned no usable image from the configured output node.":
    "设置的 ComfyUI 输出节点没有返回可用图片。",
  "The image connection is missing. Select or save an image connection.":
    "找不到生图连接，请选择或保存一个连接。",
  "The saved image connection no longer exists.": "已保存的生图连接不存在。",
  "The image connection no longer exists.": "生图连接不存在。",
  "The workspace already has 64 image connections.":
    "工作区已保存 64 个生图连接，已达上限。",
  "Enter an image prompt of at most 65,536 characters.":
    "请输入生图提示词，最多 65,536 个字符。",
  "The image operation does not exist.": "找不到这次生图操作。",
  "This image operation ID already belongs to a different request.":
    "这个生图操作编号已用于另一条请求。",
  "Restore this operation's original image provider and service URL to resume it.":
    "要继续这次任务，请恢复原来的生图服务和地址。",
  "The Runtime stopped. Resume the existing image task.":
    "Runtime 已停止，可继续查询已有的生图任务。",
  "The previous image submission could not be confirmed. A new submission can incur another charge.":
    "无法确认上次生图提交的结果，重新提交可能再次扣费。",
  "The image request could not be recorded locally.":
    "无法在本机保存这次生图请求。",
  "The image provider accepted the submission without returning a usable task ID.":
    "服务已接收请求，但没有返回可用的任务编号。",
  "The image provider accepted the job, but its task ID could not be saved.":
    "服务已接收请求，但本机未能保存任务编号。",
  "The image job has expired or was not found.": "生图任务已过期或不存在。",
  "The fal image job failed.": "fal 生图任务失败。",
  "The image provider returned an unrecognized job status.":
    "生图服务返回了无法识别的任务状态。",
  "The completed image job returned no image.":
    "生图任务已结束，但没有返回图片。",
  "The FLUX job is missing its regional polling URL.":
    "FLUX 任务缺少用于查询状态的区域地址。",
  "The image provider filtered the generated image.":
    "生成的图片已被服务过滤。",
  "The image request failed.": "生图请求失败。",
  "The image format is unsupported.": "不支持这个图片格式。",
  "The image service reported a generation failure.": "生图服务报告生成失败。",
  "The image service reported an error for the generated image.":
    "生图服务报告图片生成失败。",
  "The image service filtered this output.": "生图服务过滤了本次图片输出。",
  "The chat model did not return a generated image.":
    "聊天模型回复中没有生成的图片。",
  "The service has not returned the final image tool result.":
    "服务尚未交回最终的生图工具结果。",
  "The image generation tool did not finish successfully.":
    "生图工具未正常完成。",
  "Gemini has not returned a final image.": "Gemini 尚未交回最终图片。",
  "Gemini could not complete image generation.": "Gemini 生图未正常完成。",
  "The Gemini reply did not contain a final image.":
    "Gemini 回复中没有最终图片。",
  "The final Gemini candidate did not contain an image.":
    "Gemini 的最终候选回复没有图片。",
  "DashScope rejected or could not complete image generation.":
    "百炼服务拒绝或未能完成生图。",
  "DashScope returned no image.": "百炼回复中没有图片。",
  "The image service returned no image.": "服务没有返回图片。",
  "The image service returned no data.": "图片服务没有返回数据。",
  "The image data transfer was interrupted.": "图片数据接收中断。",
  "The image service response exceeded the size limit.":
    "图片服务返回的数据超过大小上限。",
  "The image exceeds the 32 MiB limit.": "图片超过 32 MiB 上限。",
  "The service did not return a complete PNG, JPEG, WebP, or GIF image.":
    "服务返回的文件不是完整的 PNG、JPEG、WebP 或 GIF 图片。",
  "The image's declared type does not match the file contents.":
    "服务声明的图片类型与文件内容不符。",
  "The service returned an invalid image data URL.":
    "服务返回的图片 data URL 无效。",
  "The service returned invalid Base64 image data.":
    "服务返回的图片 Base64 数据无效。",
  "The image service supplied an invalid URL.": "图片服务提供了无效地址。",
  "Use an HTTP(S) image service URL without embedded credentials.":
    "图片服务地址必须是没有内嵌凭据的 HTTP(S) 地址。",
  "The image download from another local service was blocked.":
    "已阻止下载其他本地服务的文件。",
  "The image download failed. Retry the saved download.":
    "图片下载失败，可使用已保存的结果地址重试。",
  "The image download redirected too many times.": "图片下载重定向过多。",
  "The image service request to another origin was blocked.":
    "已阻止向其他来源发送生图服务请求。",
  "The image request was sent, but generation and billing could not be confirmed.":
    "已发送生图请求，但未能确认服务是否生成或扣费。",
  "Could not read the image service's status response.":
    "未能读取生图服务的查询结果。",
  "The image was submitted, but the transfer was interrupted. The outcome is unknown.":
    "生图已提交，但图片传输中断，无法确认结果。",
  "The image request was sent, but its response was invalid, incomplete, or too large. The outcome is unknown.":
    "生图已提交，但回复无效、不完整或超过上限，无法确认结果。",
  "The image query response was invalid, incomplete, or too large.":
    "图片查询回复无效、不完整或超过上限。",
};

const chinese = new Map(Object.entries(messages));
const english = new Map(Object.entries(messages).map(([en, zh]) => [zh, en]));
const jobStates = new Map(
  Object.entries({
    aborted: "已中止",
    canceled: "已取消",
    cancelled: "已取消",
    error: "失败",
    failed: "失败",
    expired: "已过期",
    unknown: "状态未知",
    "task not found": "不存在",
    "no card generated": "未出图",
    "request moderated": "已被服务过滤",
    "content moderated": "已被服务过滤",
  }),
);

function serviceHint(status: number): readonly [string, string] {
  if (status === 401 || status === 403)
    return [
      "Check your API credentials and model access.",
      "请检查 API 凭据或模型权限。",
    ];
  if (status === 429)
    return [
      "Check the rate limit and remaining quota.",
      "请求受到限流或额度不足。",
    ];
  if (status === 400 || status === 422)
    return [
      "Check the model and request parameters.",
      "请检查模型和请求参数。",
    ];
  if (status === 404)
    return ["Check the service URL and model.", "请检查服务地址和模型。"];
  if (status >= 300 && status < 400)
    return [
      "Check the service URL. Generation requests cannot follow redirects.",
      "生成请求不跟随重定向，请检查服务地址。",
    ];
  return ["", ""];
}

export function imageRuntimeErrorText(
  message: string,
  locale: AppLocale,
): string | undefined {
  const en = locale === "en";
  const translated = (en ? english : chinese).get(message);
  if (translated !== undefined) return translated;

  const rejected =
    /^(?:生图服务拒绝请求（HTTP |The image service rejected the request \(HTTP )(\d{3})(?:）。|\)\.)/u.exec(
      message,
    );
  if (rejected) {
    const code = Number(rejected[1]);
    const [englishHint, chineseHint] = serviceHint(code);
    const suffix = message.slice(rejected[0].length).trim();
    if (suffix && suffix !== englishHint && suffix !== chineseHint)
      return undefined;
    if (en)
      return [
        `The image service rejected the request (HTTP ${code}).`,
        englishHint,
      ]
        .filter(Boolean)
        .join(" ");
    return `生图服务拒绝请求（HTTP ${code}）。${chineseHint}`;
  }
  const unknown =
    /^(?:生图服务返回 HTTP |The image service returned HTTP )(\d{3})(?:，无法确认生成结果。|\. The generation outcome is unknown\.)$/u.exec(
      message,
    );
  if (unknown)
    return en
      ? `The image service returned HTTP ${unknown[1]}. The generation outcome is unknown.`
      : `生图服务返回 HTTP ${unknown[1]}，无法确认生成结果。`;
  const download =
    /^(?:图片下载失败（HTTP |The image download failed \(HTTP )(\d{3})(?:）。|\)\.)$/u.exec(
      message,
    );
  if (download)
    return en
      ? `The image download failed (HTTP ${download[1]}).`
      : `图片下载失败（HTTP ${download[1]}）。`;
  const job =
    /^(?:The image job ended with status |生图任务[^（]*（服务状态 )([A-Za-z_ ]+)(?:\.|）。)$/u.exec(
      message,
    );
  const status = job?.[1];
  if (status)
    return en
      ? `The image job ended with status ${status}.`
      : `生图任务${jobStates.get(status.toLowerCase()) ?? "已结束"}（服务状态 ${status}）。`;
  return undefined;
}
