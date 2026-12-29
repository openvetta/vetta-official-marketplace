import type { ContainerSummary } from "../../../domain/docker-types";

function stateText(container: ContainerSummary, zh: boolean): string {
  const health = container.health ? (zh ? `，健康状态：${container.health}` : `, health: ${container.health}`) : "";
  const restarts = container.restartCount > 0 ? (zh ? `，已重启 ${container.restartCount} 次` : `, restarted ${container.restartCount} times`) : "";
  return `${container.state}${health}${restarts}`;
}

/** Request for the agent. Deliberately carries no log text and no secrets. */
export function buildHandoffPrompt(container: ContainerSummary, locale: string): string {
  const zh = locale.toLowerCase().startsWith("zh");
  const project = container.compose
    ? zh
      ? `\n所属 Compose 项目：${container.compose.project} / 服务 ${container.compose.service}。`
      : `\nCompose project: ${container.compose.project} / service ${container.compose.service}.`
    : "";
  if (zh) {
    return [
      `请接手处理 Docker 容器「${container.name}」。`,
      "",
      `当前状态：${stateText(container, true)}。`,
      `退出码：${container.exitCode}。${project}`,
      "我想要的结果：查清它是否正常、有没有隐患；如果有问题就找出原因并修复，让它可以稳定运行。不要改动其他容器。",
      "",
      "请使用插件的 docker_* 工具：先用 docker_inspect 和 docker_logs 了解情况，需要改动时用 docker_operate，最后说明你发现了什么、做了什么。"
    ].join("\n");
  }
  return [
    `Please take over the Docker container "${container.name}".`,
    "",
    `Current state: ${stateText(container, false)}.`,
    `Exit code: ${container.exitCode}.${project}`,
    "What I want: find out whether it is healthy, find the cause of any problem and fix it so it runs reliably. Do not touch other containers.",
    "",
    "Use the plugin's docker_* tools: start with docker_inspect and docker_logs, use docker_operate for any change, then explain what you found and what you changed."
  ].join("\n");
}
