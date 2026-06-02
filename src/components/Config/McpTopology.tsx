import React, { useEffect, useRef, useState } from 'react';
import { MermaidDiagram } from '../Chat/MermaidDiagram';
import type { McpServer, McpServerStatus } from '../../lib/types';

interface Props {
  servers: McpServer[];
  statusMap: Record<string, McpServerStatus>;
}

function buildMermaidCode(servers: McpServer[], statusMap: Record<string, McpServerStatus>): string {
  if (servers.length === 0) {
    return `graph LR\n  Router["🔀 LLM Router"]\n  Router --> Empty["No MCP servers registered"]`;
  }

  const lines: string[] = ['graph LR', '  Router["🔀 LLM Router"]'];

  for (const s of servers) {
    const status = statusMap[s.id] ?? 'disconnected';
    const icon =
      status === 'connected'    ? '✅' :
      status === 'connecting'   ? '⏳' :
      status === 'error'        ? '❌' : '⭕';
    const safeId = `S_${s.id.replace(/[^a-zA-Z0-9]/g, '_')}`;
    const toolCount = s.toolsCache?.length ?? 0;
    const label = `${icon} ${s.name}\\n${status}${toolCount > 0 ? ` · ${toolCount} tools` : ''}`;
    lines.push(`  ${safeId}["${label}"]`);
    lines.push(`  Router --> ${safeId}`);
  }

  return lines.join('\n');
}

const McpTopology: React.FC<Props> = ({ servers, statusMap }) => {
  const [code, setCode] = useState(() => buildMermaidCode(servers, statusMap));
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevKeyRef = useRef('');

  useEffect(() => {
    const key = JSON.stringify({ ids: servers.map((s) => s.id), statusMap });
    if (key === prevKeyRef.current) return;
    prevKeyRef.current = key;

    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setCode(buildMermaidCode(servers, statusMap));
    }, 450);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [servers, statusMap]);

  return (
    <div className="mcp-topology">
      <MermaidDiagram code={code} />
    </div>
  );
};

export default McpTopology;
