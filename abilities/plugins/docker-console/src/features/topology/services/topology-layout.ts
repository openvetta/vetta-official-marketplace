import type { ContainerSummary, PortBinding } from "../../../domain/docker-types";
import { containerTone } from "../../../shared/state/container-tone";

export const STANDALONE_PROJECT = "__standalone__";
export const ALL_PROJECTS = "__all__";

export const NODE_WIDTH = 192;
export const NODE_HEIGHT = 58;
export const COLUMN_GAP = 76;
export const ROW_GAP = 18;
export const PORT_WIDTH = 98;
export const PORT_HEIGHT = 22;
export const PORT_GAP = 40;
export const PORT_TOP_MARGIN = 14;
export const GROUP_PAD_X = 20;
export const GROUP_HEADER = 32;
export const TOP_CORRIDOR = 18;
export const GROUP_BOTTOM = 14;
export const GROUP_GAP = 20;
export const BUS_GAP = 12;
export const LANE_START = 7;
export const LANE_SPACING = 7;
export const LANE_TAIL = 4;
export const MAX_ROWS_PER_COLUMN = 3;
export const SUBCOLUMN_GAP = 44;
/** Groups are packed into shelves up to this width, so the overview stays landscape. */
export const SHELF_WIDTH = 1520;
export const LAYOUT_MARGIN = 24;

export interface TopologyPort {
  id: string;
  containerId: string;
  hostPort: number;
  containerPort: number;
  protocol: string;
  hostIp: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Short line from the port pill to its container. */
  path: string;
}

export interface TopologyNode {
  id: string;
  container: ContainerSummary;
  groupId: string;
  layer: number;
  column: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TopologyGroup {
  id: string;
  project: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  nodeIds: string[];
  networks: string[];
}

export interface TopologyEdge {
  id: string;
  kind: "depends" | "volume";
  from: string;
  to: string;
  label: string;
  path: string;
}

export interface TopologyBusLane {
  x: number;
  yTop: number;
  yBottom: number;
}

export interface TopologyBusTap {
  nodeId: string;
  fromX: number;
  toX: number;
  y: number;
}

export interface TopologyBus {
  id: string;
  groupId: string;
  network: string;
  label: string;
  /** Horizontal rail under the group. */
  y: number;
  x1: number;
  x2: number;
  labelX: number;
  lanes: TopologyBusLane[];
  taps: TopologyBusTap[];
}

export interface TopologyBridge {
  id: string;
  network: string;
  groupA: string;
  groupB: string;
  path: string;
}

export interface TopologyLayout {
  width: number;
  height: number;
  groups: TopologyGroup[];
  nodes: TopologyNode[];
  ports: TopologyPort[];
  edges: TopologyEdge[];
  buses: TopologyBus[];
  bridges: TopologyBridge[];
}

export interface TopologyFilter {
  showAll: boolean;
  /** Project name, `STANDALONE_PROJECT`, or `ALL_PROJECTS`/null for everything. */
  project: string | null;
}

interface GroupRoute {
  /** Vertical channels: 0 = left of the first column, i = between columns i-1 and i, n = right of the last. */
  channels: number[];
  corridorY: number;
  topLaneY: number;
}

export function projectKey(container: ContainerSummary): string {
  return container.compose?.project ?? STANDALONE_PROJECT;
}

/** Running containers and anything in a danger state; clean stopped and old failed exits stay hidden. */
export function isActiveOrProblematic(container: ContainerSummary): boolean {
  if (container.state === "running" || container.state === "paused" || container.state === "restarting") return true;
  return containerTone(container) === "danger";
}

export function visibleContainers(containers: readonly ContainerSummary[], filter: TopologyFilter): ContainerSummary[] {
  const scoped = filter.project && filter.project !== ALL_PROJECTS
    ? containers.filter((container) => projectKey(container) === filter.project)
    : containers;
  const visible = filter.showAll ? scoped : scoped.filter(isActiveOrProblematic);
  return [...visible].sort((left, right) => left.name.localeCompare(right.name));
}

export interface ProjectOption {
  key: string;
  project: string | null;
  count: number;
}

export function projectOptions(containers: readonly ContainerSummary[]): ProjectOption[] {
  const counts = new Map<string, number>();
  for (const container of containers) {
    const key = projectKey(container);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([key, count]) => ({ key, project: key === STANDALONE_PROJECT ? null : key, count }))
    .sort((left, right) => {
      if (left.key === STANDALONE_PROJECT) return 1;
      if (right.key === STANDALONE_PROJECT) return -1;
      return left.key.localeCompare(right.key);
    });
}

export function shortNetworkLabel(network: string, project: string | null): string {
  if (project && network.startsWith(`${project}_`)) return network.slice(project.length + 1);
  return network;
}

/**
 * Layer containers so a dependency sits to the right of the container that depends on it. Cycles are
 * broken by taking the first remaining container, so the result is finite and deterministic.
 */
function layerOf(ids: readonly string[], pairs: ReadonlyArray<{ from: string; to: string }>): Map<string, number> {
  const sorted = [...ids].sort();
  const outgoing = new Map<string, string[]>(sorted.map((id) => [id, []]));
  const incoming = new Map<string, string[]>(sorted.map((id) => [id, []]));
  const indegree = new Map<string, number>(sorted.map((id) => [id, 0]));
  for (const pair of pairs) {
    if (pair.from === pair.to || !outgoing.has(pair.from) || !outgoing.has(pair.to)) continue;
    outgoing.get(pair.from)!.push(pair.to);
    incoming.get(pair.to)!.push(pair.from);
    indegree.set(pair.to, (indegree.get(pair.to) ?? 0) + 1);
  }
  const layers = new Map<string, number>(sorted.map((id) => [id, 0]));
  const queue = sorted.filter((id) => (indegree.get(id) ?? 0) === 0);
  const processed = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    processed.add(id);
    for (const next of outgoing.get(id) ?? []) {
      layers.set(next, Math.max(layers.get(next) ?? 0, (layers.get(id) ?? 0) + 1));
      const remaining = (indegree.get(next) ?? 1) - 1;
      indegree.set(next, remaining);
      if (remaining === 0) queue.push(next);
    }
  }
  const remaining = new Set(sorted.filter((id) => !processed.has(id)));
  let guard = 0;
  while (remaining.size > 0 && guard <= sorted.length) {
    guard += 1;
    const candidates = [...remaining].sort();
    let picked = candidates.find((id) => (incoming.get(id) ?? []).every((from) => !remaining.has(from)));
    if (!picked) picked = candidates[0]!;
    const assigned = (incoming.get(picked) ?? []).filter((from) => !remaining.has(from));
    const highest = assigned.length ? Math.max(...assigned.map((from) => layers.get(from) ?? 0)) : -1;
    layers.set(picked, Math.max(layers.get(picked) ?? 0, highest + 1));
    remaining.delete(picked);
  }
  return layers;
}

function publishedPorts(container: ContainerSummary): PortBinding[] {
  const seen = new Set<string>();
  const ports: PortBinding[] = [];
  for (const port of container.ports) {
    if (port.hostPort === null || port.hostPort <= 0) continue;
    const key = `${port.hostPort}:${port.containerPort}:${port.protocol}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ports.push(port);
  }
  return ports.sort((left, right) => (left.hostPort ?? 0) - (right.hostPort ?? 0) || left.containerPort - right.containerPort);
}

function estimateTextWidth(text: string, charWidth = 5.8): number {
  return text.length * charWidth;
}

function polyline(points: ReadonlyArray<{ x: number; y: number }>): string {
  const unique: Array<{ x: number; y: number }> = [];
  for (const point of points) {
    const last = unique[unique.length - 1];
    if (last && Math.abs(last.x - point.x) < 0.05 && Math.abs(last.y - point.y) < 0.05) continue;
    unique.push(point);
  }
  return unique.map((point, index) => `${index === 0 ? "M" : "L"} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(" ");
}

export function layoutTopology(containers: readonly ContainerSummary[]): TopologyLayout {
  const sorted = [...containers].sort((left, right) => left.name.localeCompare(right.name));
  const byGroup = new Map<string, ContainerSummary[]>();
  for (const container of sorted) {
    const key = projectKey(container);
    const list = byGroup.get(key);
    if (list) list.push(container);
    else byGroup.set(key, [container]);
  }
  // Problem projects come first so they land on the first screen at the readable initial zoom.
  const groupHasProblem = (members: readonly ContainerSummary[]): boolean => members.some((container) => containerTone(container) === "danger");
  const groupEntries = [...byGroup.entries()].sort(([leftId, leftMembers], [rightId, rightMembers]) => {
    const leftProblem = groupHasProblem(leftMembers);
    const rightProblem = groupHasProblem(rightMembers);
    if (leftProblem !== rightProblem) return leftProblem ? -1 : 1;
    if (leftId === STANDALONE_PROJECT) return 1;
    if (rightId === STANDALONE_PROJECT) return -1;
    return leftId.localeCompare(rightId);
  });

  const nodes: TopologyNode[] = [];
  const groups: TopologyGroup[] = [];
  const buses: TopologyBus[] = [];
  const ports: TopologyPort[] = [];
  const nodeById = new Map<string, TopologyNode>();
  const groupRoutes = new Map<string, GroupRoute>();
  const dependsPairs: Array<{ from: string; to: string; label: string }> = [];

  let shelfX = LAYOUT_MARGIN;
  let shelfY = LAYOUT_MARGIN;
  let shelfHeight = 0;
  let layoutRight = 0;
  let layoutBottom = 0;

  for (const [groupId, members] of groupEntries) {
    const project = groupId === STANDALONE_PROJECT ? null : groupId;
    const sortedMembers = [...members].sort((left, right) => left.name.localeCompare(right.name));
    const byService = new Map<string, ContainerSummary>();
    for (const container of sortedMembers) {
      const service = container.compose?.service;
      if (service && !byService.has(service)) byService.set(service, container);
    }

    const pairs: Array<{ from: string; to: string; label: string }> = [];
    const seenPair = new Set<string>();
    for (const container of sortedMembers) {
      for (const dependency of container.compose?.dependsOn ?? []) {
        const target = byService.get(dependency);
        if (!target || target.id === container.id) continue;
        const key = `${container.id}>${target.id}`;
        if (seenPair.has(key)) continue;
        seenPair.add(key);
        pairs.push({ from: container.id, to: target.id, label: dependency });
      }
    }
    dependsPairs.push(...pairs);

    const layers = layerOf(sortedMembers.map((container) => container.id), pairs);
    const maxLayer = Math.max(0, ...[...layers.values()]);
    const layerMembers = new Map<number, ContainerSummary[]>();
    for (const container of sortedMembers) {
      const layer = layers.get(container.id) ?? 0;
      const list = layerMembers.get(layer);
      if (list) list.push(container);
      else layerMembers.set(layer, [container]);
    }
    // Tall layers wrap into sub-columns so one busy project does not make the whole page tiny.
    const subcolumns: ContainerSummary[][] = [];
    const subcolumnOf = new Map<string, number>();
    for (let layer = 0; layer <= maxLayer; layer += 1) {
      const membersOfLayer = (layerMembers.get(layer) ?? []).sort((left, right) => left.name.localeCompare(right.name));
      for (let start = 0; start < membersOfLayer.length; start += MAX_ROWS_PER_COLUMN) {
        const chunk = membersOfLayer.slice(start, start + MAX_ROWS_PER_COLUMN);
        const index = subcolumns.length;
        subcolumns.push(chunk);
        for (const container of chunk) subcolumnOf.set(container.id, index);
      }
    }
    let contentHeight = 0;
    for (const column of subcolumns) {
      contentHeight = Math.max(contentHeight, column.length * NODE_HEIGHT + (column.length - 1) * ROW_GAP);
    }

    const networkMembers = new Map<string, ContainerSummary[]>();
    for (const container of sortedMembers) {
      for (const network of container.networks) {
        const list = networkMembers.get(network.name);
        if (list) list.push(container);
        else networkMembers.set(network.name, [container]);
      }
    }
    const sharedNetworks = [...networkMembers.entries()]
      .filter(([, networkContainers]) => networkContainers.length >= 2)
      .sort(([left], [right]) => shortNetworkLabel(left, project).localeCompare(shortNetworkLabel(right, project)) || left.localeCompare(right));
    const sharedIndex = new Map(sharedNetworks.map(([network], index) => [network, index] as const));

    // Geometry starts at the local origin; the shelf placement below shifts it into place.
    const contentTop = GROUP_HEADER + TOP_CORRIDOR;
    const groupPorts = sortedMembers.flatMap((container) => publishedPorts(container).map((port) => ({ container, port })));
    const subcolumnHasPorts = subcolumns.map((chunk) => chunk.some((container) => publishedPorts(container).length > 0));
    const subcolumnLaneArea = subcolumns.map((chunk) => chunk.some((container) => container.networks.some((network) => sharedIndex.has(network.name)))
      ? LANE_START + sharedNetworks.length * LANE_SPACING + LANE_TAIL
      : 0);
    const subcolumnStart: number[] = [];
    const subcolumnNodeX: number[] = [];
    const subcolumnEnd: number[] = [];
    let cursorX = 0;
    let previousLayer = -1;
    for (let layer = 0; layer <= maxLayer; layer += 1) {
      const count = Math.max(1, Math.ceil((layerMembers.get(layer)?.length ?? 0) / MAX_ROWS_PER_COLUMN));
      for (let chunk = 0; chunk < count; chunk += 1) {
        if (previousLayer !== layer && chunk === 0 && previousLayer >= 0) cursorX += COLUMN_GAP - SUBCOLUMN_GAP;
        const index = subcolumnStart.length;
        const gutter = subcolumnHasPorts[index] ? PORT_WIDTH + PORT_GAP : 0;
        const startX = cursorX;
        const nodeX = startX + gutter;
        const endX = nodeX + NODE_WIDTH + subcolumnLaneArea[index]!;
        subcolumnStart.push(startX);
        subcolumnNodeX.push(nodeX);
        subcolumnEnd.push(endX);
        cursorX = endX + SUBCOLUMN_GAP;
      }
      previousLayer = layer;
    }
    const contentWidth = Math.max(cursorX - SUBCOLUMN_GAP, NODE_WIDTH);
    let groupWidth = GROUP_PAD_X * 2 + contentWidth;

    const localNodes = new Map<string, TopologyNode>();
    for (const container of sortedMembers) {
      const layer = layers.get(container.id) ?? 0;
      const column = subcolumnOf.get(container.id) ?? 0;
      const columnMembers = subcolumns[column] ?? [];
      const row = columnMembers.findIndex((item) => item.id === container.id);
      const columnHeight = columnMembers.length * NODE_HEIGHT + (columnMembers.length - 1) * ROW_GAP;
      const offset = (contentHeight - columnHeight) / 2;
      const node: TopologyNode = {
        id: container.id,
        container,
        groupId,
        layer,
        column,
        x: GROUP_PAD_X + (subcolumnNodeX[column] ?? 0),
        y: contentTop + offset + row * (NODE_HEIGHT + ROW_GAP),
        width: NODE_WIDTH,
        height: NODE_HEIGHT
      };
      localNodes.set(node.id, node);
    }

    // Port pills sit in the gutter directly left of their own column, starting below the top edge.
    const portsByColumn = new Map<number, Array<{ container: ContainerSummary; port: PortBinding; node: TopologyNode; desired: number }>>();
    for (const { container, port } of groupPorts) {
      const node = localNodes.get(container.id)!;
      const own = publishedPorts(container);
      const index = own.indexOf(port);
      const desired = node.y + PORT_TOP_MARGIN + index * (PORT_HEIGHT + 4);
      const column = subcolumnOf.get(container.id) ?? 0;
      const list = portsByColumn.get(column);
      const entry = { container, port, node, desired };
      if (list) list.push(entry);
      else portsByColumn.set(column, [entry]);
    }
    let portBottom = contentTop + contentHeight;
    const localPorts: TopologyPort[] = [];
    for (const [column, entries] of [...portsByColumn.entries()].sort(([left], [right]) => left - right)) {
      entries.sort((left, right) => left.desired - right.desired || left.container.name.localeCompare(right.container.name) || (left.port.hostPort ?? 0) - (right.port.hostPort ?? 0));
      let previousBottom = contentTop - 4;
      for (const item of entries) {
        const y = Math.max(item.desired, previousBottom + 4);
        previousBottom = y + PORT_HEIGHT;
        portBottom = Math.max(portBottom, previousBottom);
        localPorts.push({
          id: `${item.container.id}:${item.port.hostPort}:${item.port.containerPort}:${item.port.protocol}`,
          containerId: item.container.id,
          hostPort: item.port.hostPort ?? 0,
          containerPort: item.port.containerPort,
          protocol: item.port.protocol,
          hostIp: item.port.hostIp,
          x: GROUP_PAD_X + (subcolumnStart[column] ?? 0),
          y,
          width: PORT_WIDTH,
          height: PORT_HEIGHT,
          path: ""
        });
      }
    }
    contentHeight = Math.max(contentHeight, portBottom - contentTop);
    const contentBottom = contentTop + contentHeight;

    // Each shared network has its own lanes beside the columns, with taps only into member nodes.
    const localBuses: TopologyBus[] = sharedNetworks.map(([network], networkIndex) => {
      const railY = contentBottom + 14 + networkIndex * BUS_GAP;
      const membersOfNetwork = [...localNodes.values()]
        .filter((node) => node.container.networks.some((item) => item.name === network))
        .sort((left, right) => left.column - right.column || left.y - right.y || left.id.localeCompare(right.id));
      const taps: TopologyBusTap[] = membersOfNetwork.map((node) => ({
        nodeId: node.id,
        fromX: node.x + NODE_WIDTH,
        toX: node.x + NODE_WIDTH + LANE_START + networkIndex * LANE_SPACING,
        y: node.y + NODE_HEIGHT / 2
      }));
      const laneTopByColumn = new Map<number, { x: number; yTop: number }>();
      for (const node of membersOfNetwork) {
        const column = node.column;
        const x = node.x + NODE_WIDTH + LANE_START + networkIndex * LANE_SPACING;
        const tapY = node.y + NODE_HEIGHT / 2;
        const existing = laneTopByColumn.get(column);
        if (existing) existing.yTop = Math.min(existing.yTop, tapY - 4);
        else laneTopByColumn.set(column, { x, yTop: tapY - 4 });
      }
      const lanes: TopologyBusLane[] = [...laneTopByColumn.values()]
        .sort((left, right) => left.x - right.x)
        .map((lane) => ({ x: lane.x, yTop: lane.yTop, yBottom: railY }));
      const label = shortNetworkLabel(network, project);
      const x1 = Math.min(...lanes.map((lane) => lane.x));
      const x2 = Math.max(...lanes.map((lane) => lane.x));
      const labelX = x2 + 8;
      groupWidth = Math.max(groupWidth, labelX + estimateTextWidth(label) + GROUP_PAD_X);
      return {
        id: `${groupId}:${network}`,
        groupId,
        network,
        label,
        y: railY,
        x1,
        x2,
        labelX,
        lanes,
        taps
      };
    });

    const lastRail = sharedNetworks.length > 0 ? contentBottom + 14 + (sharedNetworks.length - 1) * BUS_GAP : contentBottom;
    const groupHeight = lastRail + 16;

    // Shelf packing: keep groups in reading order and wrap when the row is full.
    if (shelfX > LAYOUT_MARGIN && shelfX + groupWidth > SHELF_WIDTH + LAYOUT_MARGIN) {
      shelfY += shelfHeight + GROUP_GAP;
      shelfX = LAYOUT_MARGIN;
      shelfHeight = 0;
    }
    const dx = shelfX;
    const dy = shelfY;
    shelfX += groupWidth + GROUP_GAP;
    shelfHeight = Math.max(shelfHeight, groupHeight);
    layoutRight = Math.max(layoutRight, dx + groupWidth);
    layoutBottom = Math.max(layoutBottom, dy + groupHeight);

    for (const node of localNodes.values()) {
      node.x += dx;
      node.y += dy;
      nodes.push(node);
      nodeById.set(node.id, node);
    }
    for (const port of localPorts) {
      port.x += dx;
      port.y += dy;
      const node = nodeById.get(port.containerId)!;
      const startX = port.x + port.width;
      const startY = port.y + port.height / 2;
      const endX = node.x;
      const endY = Math.min(Math.max(startY, node.y + 8), node.y + node.height - 8);
      port.path = `M ${startX.toFixed(1)} ${startY.toFixed(1)} L ${endX.toFixed(1)} ${endY.toFixed(1)}`;
      ports.push(port);
    }
    for (const bus of localBuses) {
      bus.y += dy;
      bus.x1 += dx;
      bus.x2 += dx;
      bus.labelX += dx;
      for (const lane of bus.lanes) {
        lane.x += dx;
        lane.yTop += dy;
        lane.yBottom += dy;
      }
      for (const tap of bus.taps) {
        tap.fromX += dx;
        tap.toX += dx;
        tap.y += dy;
      }
      buses.push(bus);
    }
    const channels = [GROUP_PAD_X / 2];
    for (let index = 1; index < subcolumns.length; index += 1) {
      channels.push((subcolumnEnd[index - 1]! + subcolumnStart[index]!) / 2);
    }
    channels.push(subcolumnEnd[subcolumns.length - 1]! + GROUP_PAD_X / 2);
    groupRoutes.set(groupId, {
      channels: channels.map((x) => x + dx),
      corridorY: GROUP_HEADER + TOP_CORRIDOR / 2 + dy,
      topLaneY: dy - 10
    });
    groups.push({
      id: groupId,
      project,
      x: dx,
      y: dy,
      width: groupWidth,
      height: groupHeight,
      nodeIds: [...localNodes.keys()],
      networks: [...networkMembers.keys()].sort()
    });
  }

  const outerX = layoutRight + 14;
  const portedNodes = new Set(ports.map((port) => port.containerId));

  const routeEdge = (from: TopologyNode, to: TopologyNode): string => {
    const startX = from.x + from.width;
    const startY = from.y + from.height * 0.35;
    const entryY = to.y + (portedNodes.has(to.id) ? 6 : to.height * 0.6);
    const metaFrom = groupRoutes.get(from.groupId)!;
    const metaTo = groupRoutes.get(to.groupId)!;
    if (from.groupId === to.groupId) {
      if (to.column === from.column) {
        const channel = metaFrom.channels[from.column + 1]!;
        const rightEntryY = to.y + to.height * 0.65;
        return polyline([
          { x: startX, y: startY },
          { x: channel, y: startY },
          { x: channel, y: rightEntryY },
          { x: to.x + to.width, y: rightEntryY }
        ]);
      }
      if (to.column === from.column + 1) {
        const channel = metaFrom.channels[to.column]!;
        return polyline([
          { x: startX, y: startY },
          { x: channel, y: startY },
          { x: channel, y: entryY },
          { x: to.x, y: entryY }
        ]);
      }
      const leaveChannel = metaFrom.channels[from.column + 1]!;
      const arriveChannel = metaFrom.channels[to.column]!;
      return polyline([
        { x: startX, y: startY },
        { x: leaveChannel, y: startY },
        { x: leaveChannel, y: metaFrom.corridorY },
        { x: arriveChannel, y: metaFrom.corridorY },
        { x: arriveChannel, y: entryY },
        { x: to.x, y: entryY }
      ]);
    }
    const leaveChannel = metaFrom.channels[from.column + 1]!;
    const arriveChannel = metaTo.channels[to.column]!;
    const laneFrom = metaFrom.topLaneY;
    const laneTo = metaTo.topLaneY;
    if (laneFrom === laneTo) {
      return polyline([
        { x: startX, y: startY },
        { x: leaveChannel, y: startY },
        { x: leaveChannel, y: laneFrom },
        { x: arriveChannel, y: laneFrom },
        { x: arriveChannel, y: entryY },
        { x: to.x, y: entryY }
      ]);
    }
    return polyline([
      { x: startX, y: startY },
      { x: leaveChannel, y: startY },
      { x: leaveChannel, y: laneFrom },
      { x: outerX, y: laneFrom },
      { x: outerX, y: laneTo },
      { x: arriveChannel, y: laneTo },
      { x: arriveChannel, y: entryY },
      { x: to.x, y: entryY }
    ]);
  };

  const edges: TopologyEdge[] = [];
  const seenDepends = new Set<string>();
  for (const pair of dependsPairs) {
    const from = nodeById.get(pair.from);
    const to = nodeById.get(pair.to);
    if (!from || !to) continue;
    const key = `${pair.from}>${pair.to}`;
    if (seenDepends.has(key)) continue;
    seenDepends.add(key);
    edges.push({
      id: `depends:${key}`,
      kind: "depends",
      from: pair.from,
      to: pair.to,
      label: pair.label,
      path: routeEdge(from, to)
    });
  }

  // Shared volumes: star from the first container so a volume used by many stays one fan, not a clique.
  const volumeUsers = new Map<string, TopologyNode[]>();
  for (const node of nodes) {
    for (const mount of node.container.mounts) {
      if (mount.type !== "volume" || !mount.name) continue;
      const list = volumeUsers.get(mount.name);
      if (list) list.push(node);
      else volumeUsers.set(mount.name, [node]);
    }
  }
  const volumePairs = new Map<string, { from: TopologyNode; to: TopologyNode; labels: Set<string> }>();
  for (const [volume, users] of [...volumeUsers.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    if (users.length < 2) continue;
    const ordered = [...users].sort((left, right) => left.x - right.x || left.y - right.y || left.id.localeCompare(right.id));
    const hub = ordered[0]!;
    for (const other of ordered.slice(1)) {
      const first = hub.id.localeCompare(other.id) <= 0 ? hub : other;
      const second = first === hub ? other : hub;
      const key = `${first.id}|${second.id}`;
      const existing = volumePairs.get(key);
      if (existing) existing.labels.add(volume);
      else volumePairs.set(key, { from: first, to: second, labels: new Set([volume]) });
    }
  }
  for (const [key, pair] of volumePairs) {
    edges.push({
      id: `volume:${key}`,
      kind: "volume",
      from: pair.from.id,
      to: pair.to.id,
      label: [...pair.labels].sort().join(", "),
      path: routeEdge(pair.from, pair.to)
    });
  }

  const bridges: TopologyBridge[] = [];
  const networkGroups = new Map<string, string[]>();
  for (const group of groups) {
    for (const network of group.networks) {
      const list = networkGroups.get(network);
      if (list) list.push(group.id);
      else networkGroups.set(network, [group.id]);
    }
  }
  const groupById = new Map(groups.map((group) => [group.id, group] as const));
  for (const [network, groupIds] of [...networkGroups.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    if (groupIds.length < 2) continue;
    for (let index = 0; index < groupIds.length - 1; index += 1) {
      const groupA = groupById.get(groupIds[index]!)!;
      const groupB = groupById.get(groupIds[index + 1]!)!;
      const metaA = groupRoutes.get(groupA.id)!;
      const metaB = groupRoutes.get(groupB.id)!;
      const startX = groupA.x + groupA.width - 12;
      const endX = groupB.x + groupB.width - 12;
      const laneA = metaA.topLaneY;
      const laneB = metaB.topLaneY;
      const path = laneA === laneB
        ? polyline([
          { x: startX, y: groupA.y },
          { x: startX, y: laneA },
          { x: endX, y: laneA },
          { x: endX, y: groupB.y }
        ])
        : polyline([
          { x: startX, y: groupA.y },
          { x: startX, y: laneA },
          { x: outerX, y: laneA },
          { x: outerX, y: laneB },
          { x: endX, y: laneB },
          { x: endX, y: groupB.y }
        ]);
      bridges.push({
        id: `network:${network}:${groupA.id}:${groupB.id}`,
        network,
        groupA: groupA.id,
        groupB: groupB.id,
        path
      });
    }
  }

  return {
    width: layoutRight + 28,
    height: layoutBottom + 16,
    groups,
    nodes,
    ports,
    edges,
    buses,
    bridges
  };
}
