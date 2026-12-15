export interface PlantedFact {
  position: number;
  line: string;
}

export function denseBlock(options: {
  prefix: string;
  wave: number;
  rows: number;
  facts: PlantedFact[];
  kind:
    'ledger' | 'incident' | 'clause' | 'telemetry' | 'crash' | 'rfc' | 'procurement' | 'migration';
}) {
  const { prefix, wave, rows, facts, kind } = options;
  const lines: string[] = [];
  for (let i = 0; i < rows; i++) {
    const seq = wave * 10_000 + i + 1;
    const region = ['eu-west-1', 'us-east-1', 'ap-south-1', 'eu-central-1'][seq % 4];
    const team = ['core-billing', 'edge-proxy', 'data-ingest', 'auth-vault', 'sync-worker'][
      seq % 5
    ];
    if (kind === 'ledger') {
      lines.push(
        `${prefix}-${seq} | dept=${team} | region=${region} | amount=${((seq * 37) % 890) + 12}.${String((seq * 13) % 100).padStart(2, '0')} | status=cleared | ref=PO-${(seq * 19) % 99991} | note=standard recurring infrastructure line item verified`,
      );
    } else if (kind === 'incident') {
      lines.push(
        `ts=2026-12-${String((wave % 9) + 1).padStart(2, '0')}T${String(i % 24).padStart(2, '0')}:${String((i * 7) % 60).padStart(2, '0')}:11Z lvl=INFO svc=${team} region=${region} req=${prefix}-${seq} latency_ms=${40 + ((seq * 29) % 210)} status=200 msg=healthy heartbeat checkpoint completed`,
      );
    } else if (kind === 'clause') {
      lines.push(
        `Section ${wave}.${i + 1} (${prefix}-${seq}): Standard operational terms for ${team} in ${region}; routine service availability target 99.5%, quarterly review cycle, standard 30-day administrative notice window, no special carveout.`,
      );
    } else if (kind === 'telemetry') {
      lines.push(
        `${prefix}-${seq},${region},${team},${120 + ((seq * 17) % 340)},${((seq * 11) % 95) / 10},ok,routine-batch-sample-verified-no-drift`,
      );
    } else if (kind === 'crash') {
      lines.push(
        `trace=${prefix}-${seq} component=${team} host=${region}-node-${(seq % 14) + 1} build=2026.12.${wave} mem_mb=${512 + ((seq * 23) % 400)} state=nominal gc_pause_ms=${4 + (seq % 19)} detail=background worker loop healthy`,
      );
    } else if (kind === 'rfc') {
      lines.push(
        `RFC-${prefix}-${seq} [${team}/${region}]: Background architectural note ${i + 1} confirming backwards compatibility with existing v2 endpoints, standard rollout cadence, telemetry dashboards unchanged.`,
      );
    } else if (kind === 'procurement') {
      lines.push(
        `QUOTE-${prefix}-${seq} | category=${team} | region=${region} | unit_usd=${15 + ((seq * 13) % 85)} | term=annual | tier=standard | compliance=soc2-type2 | status=baseline-reference`,
      );
    } else {
      lines.push(
        `acct=${prefix}-${seq} cohort=${team} region=${region} records=${200 + ((seq * 41) % 900)} checksum=ok-${(seq * 97) % 999983} stage=synced note=normal automated batch verification passed`,
      );
    }
  }
  const sorted = [...facts].sort((a, b) => a.position - b.position);
  let offset = 0;
  for (const fact of sorted) {
    const index = Math.max(0, Math.min(lines.length, fact.position + offset));
    lines.splice(index, 0, fact.line);
    offset++;
  }
  return lines.join('\n');
}

export const compactionCheck = (minimum = 5) => ({
  id: 'hit-at-least-five-compactions',
  minimum,
});
