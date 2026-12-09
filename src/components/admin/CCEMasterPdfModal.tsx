import React, { useEffect, useMemo, useState } from 'react';
import { Download, Eye, FileSpreadsheet, FileText, Printer, X } from 'lucide-react';
import { CampusSettings, CCEMark, SubjectConfig, User } from '../../types';
import { generateCCEMasterPdf } from '../../lib/cceMasterPdf';

interface CCEMasterPdfModalProps {
  isOpen: boolean;
  onClose: () => void;
  students: User[];
  subjects: SubjectConfig[];
  cceMarks: CCEMark[];
  settings: CampusSettings;
  classGrade: string;
  section: string;
}

export function CCEMasterPdfModal({
  isOpen,
  onClose,
  students,
  subjects,
  cceMarks,
  settings,
  classGrade,
  section,
}: CCEMasterPdfModalProps) {
  const [includeDetailedBreakdown, setIncludeDetailedBreakdown] = useState(true);
  const [viewMode, setViewMode] = useState<'pdf' | 'table'>('pdf');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);

  const generated = useMemo(() => {
    if (!isOpen || students.length === 0) return null;
    return generateCCEMasterPdf({
      students,
      subjects,
      cceMarks,
      settings,
      classGrade,
      section,
      includeDetailedBreakdown,
    });
  }, [isOpen, students, subjects, cceMarks, settings, classGrade, section, includeDetailedBreakdown]);

  useEffect(() => {
    if (!generated) {
      setPdfUrl(null);
      return;
    }
    const url = URL.createObjectURL(generated.blob);
    setPdfUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [generated]);

  if (!isOpen || !generated) return null;

  const isAllClasses = !classGrade || classGrade === '__ALL__';
  const classTitle = isAllClasses
    ? 'All Classes'
    : `Grade ${classGrade}${section ? ` • Section ${section}` : ' • All Sections'}`;

  const handleDownloadPdf = () => {
    generated.doc.save(generated.fileName);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 print:hidden">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-6xl h-[90vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-blue-600 flex items-center justify-center shadow-lg shadow-blue-900/40">
              <FileText className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="text-base font-black tracking-tight uppercase">
                All-CCE Marks Master Sheet PDF
              </h3>
              <p className="text-[11px] font-bold text-slate-300">
                {classTitle} • {generated.data.rows.length} Students • {generated.data.classSubjects.length} Subjects
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="flex items-center gap-2 bg-white/10 hover:bg-white/15 px-3 py-2 rounded-xl cursor-pointer text-xs font-bold text-slate-100 select-none">
              <input
                type="checkbox"
                checked={includeDetailedBreakdown}
                onChange={e => setIncludeDetailedBreakdown(e.target.checked)}
                className="rounded border-slate-400 text-blue-500 focus:ring-blue-500"
              />
              <span>All CCE Levels Breakdown</span>
            </label>

            <div className="flex bg-slate-800 p-1 rounded-xl border border-slate-700">
              <button
                type="button"
                onClick={() => setViewMode('pdf')}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all ${
                  viewMode === 'pdf'
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <FileText className="w-3.5 h-3.5" /> PDF View
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all ${
                  viewMode === 'table'
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Eye className="w-3.5 h-3.5" /> Marks Table
              </button>
            </div>

            <button
              type="button"
              onClick={handleDownloadPdf}
              className="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-lg shadow-emerald-950/30 transition-all active:scale-95"
            >
              <Download className="w-4 h-4" /> Download PDF
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-2 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all"
              title="Browser Print"
            >
              <Printer className="w-4 h-4" /> Print
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/10 hover:bg-rose-500 text-slate-200 hover:text-white transition-all"
              title="Close Preview"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 bg-slate-100 p-3 sm:p-4 overflow-hidden flex flex-col">
          {viewMode === 'pdf' ? (
            <div className="flex-1 flex flex-col gap-3 min-h-0">
              {pdfUrl ? (
                <iframe
                  src={pdfUrl}
                  title="CCE Master Sheet PDF Preview"
                  className="w-full flex-1 rounded-2xl border border-slate-300 bg-white shadow-inner"
                />
              ) : (
                <div className="flex-1 flex items-center justify-center text-slate-500 font-bold">
                  Generating PDF...
                </div>
              )}
              <div className="bg-white px-4 py-2.5 rounded-xl border border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-600 shrink-0">
                <span className="font-semibold">
                  If the embedded PDF preview appears blank in your browser, click{' '}
                  <strong className="text-slate-900">Download PDF</strong> or switch to{' '}
                  <strong className="text-slate-900">Marks Table</strong>.
                </span>
                <div className="flex items-center gap-2">
                  {pdfUrl && (
                    <a
                      href={pdfUrl}
                      download={generated.fileName}
                      className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-black text-[11px] uppercase tracking-wider flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" /> Save {generated.fileName}
                    </a>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 overflow-auto space-y-6 pr-1">
              {/* Summary Sheet Preview */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="px-5 py-3 bg-slate-800 text-white flex items-center justify-between">
                  <span className="text-xs font-black uppercase tracking-widest flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-400" /> Master Summary (Out of 30 & Raw Marks)
                  </span>
                  <span className="text-[11px] font-bold text-slate-300">{classTitle}</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-black uppercase text-[10px]">
                        <th className="px-3 py-2.5">#</th>
                        <th className="px-3 py-2.5 min-w-[160px]">Student</th>
                        {generated.data.classSubjects.map(sub => (
                          <th key={sub} className="px-3 py-2.5 text-center border-l border-slate-200">
                            {sub}
                          </th>
                        ))}
                        <th className="px-3 py-2.5 text-center border-l border-slate-200 bg-blue-50 text-blue-900">
                          Total
                        </th>
                        <th className="px-3 py-2.5 text-center border-l border-slate-200">%</th>
                        <th className="px-3 py-2.5 text-center border-l border-slate-200">Grade</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {generated.data.rows.map((row, idx) => (
                        <tr key={row.student.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-bold text-slate-500">{idx + 1}</td>
                          <td className="px-3 py-2">
                            <div className="font-black text-slate-900">{row.student.name}</div>
                            <div className="text-[10px] font-bold text-slate-400">
                              Adm: {row.student.admissionNumber || 'N/A'}
                            </div>
                          </td>
                          {generated.data.classSubjects.map(sub => {
                            const s = row.subjectSummaries[sub];
                            return (
                              <td key={sub} className="px-3 py-2 text-center border-l border-slate-100">
                                {!s || !s.hasMarks ? (
                                  <span className="text-slate-300">-</span>
                                ) : s.allAbsent ? (
                                  <span className="text-rose-600 font-black">Ab</span>
                                ) : (
                                  <div>
                                    <div className="font-black text-slate-900">{s.outOf30.toFixed(1)}</div>
                                    <div className="text-[10px] text-slate-500">
                                      ({s.rawScore}/{s.rawMax})
                                    </div>
                                  </div>
                                )}
                              </td>
                            );
                          })}
                          <td className="px-3 py-2 text-center border-l border-slate-200 bg-blue-50/40 font-black text-blue-900">
                            {row.totalRawMax > 0
                              ? `${row.totalOutOf30.toFixed(1)} / ${row.maxTotalOutOf30}`
                              : '-'}
                          </td>
                          <td className="px-3 py-2 text-center border-l border-slate-100 font-bold">
                            {row.totalRawMax > 0 ? `${row.overallPct.toFixed(1)}%` : '-'}
                          </td>
                          <td className="px-3 py-2 text-center border-l border-slate-100 font-black text-indigo-700">
                            {row.gradeLabel}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Subject-wise Detailed CCE Breakdown */}
              {includeDetailedBreakdown &&
                generated.data.classSubjects.map(subject => {
                  const slots = generated.data.subjectActiveSlots[subject] || [];
                  return (
                    <div
                      key={subject}
                      className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden"
                    >
                      <div className="px-5 py-3 bg-blue-50 border-b border-blue-100 flex items-center justify-between">
                        <span className="text-xs font-black uppercase tracking-widest text-blue-900">
                          Subject Breakdown: {subject}
                        </span>
                        <span className="text-[11px] font-bold text-blue-700">
                          All CCE Entries
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-black uppercase text-[10px]">
                              <th className="px-3 py-2">#</th>
                              <th className="px-3 py-2 min-w-[160px]">Student</th>
                              {slots.map(slot => (
                                <th
                                  key={`${slot.level}_${slot.time}`}
                                  className="px-3 py-2 text-center border-l border-slate-200"
                                >
                                  {slot.label}
                                </th>
                              ))}
                              <th className="px-3 py-2 text-center border-l border-slate-200">Raw Total</th>
                              <th className="px-3 py-2 text-center border-l border-slate-200 bg-blue-50 text-blue-900">
                                Out of 30
                              </th>
                              <th className="px-3 py-2 text-center border-l border-slate-200">%</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {generated.data.rows.map((row, idx) => {
                              const subSum = row.subjectSummaries[subject];
                              return (
                                <tr key={row.student.id} className="hover:bg-slate-50">
                                  <td className="px-3 py-2 font-bold text-slate-500">{idx + 1}</td>
                                  <td className="px-3 py-2 font-bold text-slate-900">
                                    {row.student.name}{' '}
                                    <span className="text-[10px] text-slate-400">
                                      ({row.student.admissionNumber || 'N/A'})
                                    </span>
                                  </td>
                                  {slots.map(slot => {
                                    const mark = subSum?.slots[slot.level]?.[slot.time];
                                    return (
                                      <td
                                        key={`${slot.level}_${slot.time}`}
                                        className="px-3 py-2 text-center border-l border-slate-100 font-medium"
                                      >
                                        {!mark ? (
                                          <span className="text-slate-300">-</span>
                                        ) : mark.score === 'Ab' ? (
                                          <span className="text-rose-600 font-black">
                                            Ab / {mark.maxScore}
                                          </span>
                                        ) : (
                                          <span>
                                            <strong className="text-slate-900">{mark.score}</strong> / {mark.maxScore}
                                          </span>
                                        )}
                                      </td>
                                    );
                                  })}
                                  <td className="px-3 py-2 text-center border-l border-slate-100 font-bold">
                                    {subSum && subSum.hasMarks
                                      ? `${subSum.rawScore} / ${subSum.rawMax}`
                                      : '-'}
                                  </td>
                                  <td className="px-3 py-2 text-center border-l border-slate-200 bg-blue-50/40 font-black text-blue-900">
                                    {subSum && subSum.rawMax > 0
                                      ? subSum.allAbsent
                                        ? 'Ab'
                                        : subSum.outOf30.toFixed(1)
                                      : '-'}
                                  </td>
                                  <td className="px-3 py-2 text-center border-l border-slate-100 font-bold">
                                    {subSum && subSum.rawMax > 0
                                      ? `${subSum.percentage.toFixed(1)}%`
                                      : '-'}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
