"use client";

import React, { useState } from "react";
import { getChordPitchClasses, getGuitarVoicings } from "@/lib/musicTheory";

interface ChordDiagramProps {
  chordName: string;
  capo?: number;
  compact?: boolean;
  lightPaper?: boolean;
}

export default function ChordDiagram({
  chordName,
  capo = 0,
  compact = false,
  lightPaper = false,
}: ChordDiagramProps) {
  const [voicingIdx, setVoicingIdx] = useState(0);
  const voicings = getGuitarVoicings(chordName);
  const pitchClasses = getChordPitchClasses(chordName);

  if (!chordName || chordName === "N" || chordName === "X") {
    return (
      <div className="rounded-2xl bg-[#161618] p-4 text-center text-xs text-[#A1A1A6] ring-1 ring-white/[0.08]">
        No active chord diagram
      </div>
    );
  }

  const activeVoicing = voicings.length > 0 ? voicings[voicingIdx % voicings.length] : null;
  const baseFret = activeVoicing?.baseFret || 1;
  const strings = [0, 1, 2, 3, 4, 5];
  const frets = [1, 2, 3, 4];

  const containerCls = lightPaper
    ? "rounded-xl border border-neutral-200 bg-neutral-50 p-2.5 text-neutral-900"
    : "rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08]";

  const nutStroke = lightPaper ? "#171717" : "#F5F5F7";
  const fretStroke = lightPaper ? "#D4D4D8" : "#3A3A3C";
  const stringStroke = lightPaper ? "#737373" : "#636366";
  const dotFill = lightPaper ? "#7E22CE" : "#A855F7";

  return (
    <div className={containerCls}>
      <div className="mb-2 flex items-center justify-between">
        <div>
          <span className={`font-mono text-sm font-bold ${lightPaper ? "text-neutral-900" : "text-purple-400"}`}>
            {chordName}
          </span>
          {capo > 0 && <span className="ml-2 text-[10px] text-purple-500">Capo {capo}</span>}
        </div>
        {voicings.length > 1 && (
          <button
            type="button"
            onClick={() => setVoicingIdx((v) => v + 1)}
            className={`rounded-full px-2 py-0.5 text-[10px] ${
              lightPaper
                ? "bg-neutral-200 text-neutral-700 hover:bg-neutral-300"
                : "bg-[#232326] text-[#A1A1A6] hover:text-white"
            }`}
          >
            {(voicingIdx % voicings.length) + 1}/{voicings.length}
          </button>
        )}
      </div>

      {activeVoicing ? (
        <div className="flex flex-col items-center">
          <svg viewBox="0 0 120 115" className={compact ? "w-20 h-20" : "w-32 h-28"}>
            {baseFret === 1 ? (
              <line x1="20" y1="22" x2="100" y2="22" stroke={nutStroke} strokeWidth="3.5" />
            ) : (
              <text x="6" y="38" fill="#8E8E93" fontSize="9" fontFamily="monospace">
                {baseFret}fr
              </text>
            )}

            {frets.map((f) => (
              <line
                key={f}
                x1="20"
                y1={22 + f * 20}
                x2="100"
                y2={22 + f * 20}
                stroke={fretStroke}
                strokeWidth="1"
              />
            ))}

            {strings.map((s) => (
              <line
                key={s}
                x1={20 + s * 16}
                y1="22"
                x2={20 + s * 16}
                y2="102"
                stroke={stringStroke}
                strokeWidth={s < 2 ? "1.6" : "1.1"}
              />
            ))}

            {activeVoicing.frets.map((fret, sIdx) => {
              const x = 20 + sIdx * 16;
              if (fret === -1) {
                return (
                  <text key={sIdx} x={x - 3} y="15" fill="#8E8E93" fontSize="10" fontFamily="monospace">
                    x
                  </text>
                );
              }
              if (fret === 0) {
                return <circle key={sIdx} cx={x} cy="12" r="3.5" fill="none" stroke="#8E8E93" strokeWidth="1.4" />;
              }
              const relFret = baseFret > 1 ? fret - baseFret + 1 : fret;
              const y = 22 + (relFret - 0.5) * 20;
              const finger = activeVoicing.fingers?.[sIdx];
              return (
                <g key={sIdx}>
                  <circle cx={x} cy={y} r="6.2" fill={dotFill} />
                  {finger && finger > 0 ? (
                    <text x={x} y={y + 3} textAnchor="middle" fill="#FFFFFF" fontSize="8" fontWeight="bold">
                      {finger}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
          {activeVoicing.label && <span className="text-[10px] text-[#8E8E93]">{activeVoicing.label}</span>}
        </div>
      ) : (
        <p className="py-3 text-center text-[11px] text-[#8E8E93]">
          Diagram unavailable for this voicing
        </p>
      )}

      {!compact && pitchClasses.length > 0 && (
        <div className="mt-3 border-t border-white/[0.08] pt-3">
          <p className="mb-1.5 text-[10px] uppercase tracking-wider text-[#A1A1A6]">Piano Voicing</p>
          <div className="relative mx-auto flex h-10 w-36 select-none overflow-hidden rounded-lg ring-1 ring-white/[0.1]">
            {[0, 2, 4, 5, 7, 9, 11].map((pc) => {
              const active = pitchClasses.includes(pc);
              return (
                <div
                  key={pc}
                  className={`flex-1 border-r border-neutral-400/40 last:border-r-0 ${
                    active ? "bg-purple-400" : "bg-neutral-100"
                  }`}
                />
              );
            })}
            {[
              { pc: 1, left: "10%" },
              { pc: 3, left: "24%" },
              { pc: 6, left: "53%" },
              { pc: 8, left: "67%" },
              { pc: 10, left: "81%" },
            ].map(({ pc, left }) => {
              const active = pitchClasses.includes(pc);
              return (
                <div
                  key={pc}
                  style={{ left }}
                  className={`absolute top-0 h-6 w-[10%] rounded-b border border-black ${
                    active ? "bg-purple-600" : "bg-neutral-900"
                  }`}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
