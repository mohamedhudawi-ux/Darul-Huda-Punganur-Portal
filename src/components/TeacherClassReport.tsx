import React, { useMemo, useState, useEffect } from 'react';
import { useStore } from '../lib/store';
import {
  FileText,
  Download,
  FileSpreadsheet,
  Printer,
  BookOpen,
  Users,
  TrendingUp,
  Award,
  AlertCircle,
  X,
  Eye,
  Check,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { CCEMark, getGradeFromPercentage, User } from '../types';
import { BaseCceLevel, CCE_CONFIGS, mapStudentMarksToSlots } from './CCEMarksManager';

interface SubjectSlot {
  level: BaseCceLevel;
  time: number;
  label: string;
}

interface StudentSubjectDetail {
  subject: string;
  slots: Record<BaseCceLevel, Record<number, CCEMark>>;
  rawScore: number;
  rawMax: number;
  outOf30: number;
  percentage: number;
  hasMarks: boolean;
  allAbsent: boolean;
  hasAbsent: boolean;
  gradeLabel: string;
}

interface StudentCombinedRow {
  student: User;
  bySubject: Record<string, StudentSubjectDetail>;
  totalRawScore: number;
  totalRawMax: number;
  totalOutOf30: number;
  maxTotalOutOf30: number;
  subjectsWithMarks: number;
  overallPct: number;
  gradeLabel: string;
  allAbsent: boolean;
  hasAnyMarks: boolean;
}

interface SubjectBlockStats {
  subject: string;
  activeSlots: SubjectSlot[];
  enteredCount: number;
  absentCount: number;
  avgOutOf30: number | null;
  avgPct: number | null;
  highestOutOf30: number | null;
  highestStudent: string | null;
}

function sanitizeSheetName(name: string, used: Set<string>): string {
  const cleaned = name.replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 28) || 'Subject';
  let candidate = cleaned;
  let counter = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${counter})`;
    candidate = `${cleaned.slice(0, 31 - suffix.length)}${suffix}`;
    counter++;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

export function TeacherClassReport() {
  const { users, subjects, cceMarks, settings } = useStore();

  const [classGrade, setClassGrade] = useState('');
  const [section, setSection] = useState('');
  const [selectedSubjects, setSelectedSubjects] = useState<string[]>([]);
  const [isPdfPreviewOpen, setIsPdfPreviewOpen] = useState(false);
  const [previewViewMode, setPreviewViewMode] = useState<'pdf' | 'summary'>('pdf');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);

  const students = useMemo(
    () => users.filter(u => u.role === 'student'),
    [users]
  );

  const availableClasses = useMemo(() => {
    const fromStudents = students.map(s => s.classGrade).filter(Boolean) as string[];
    const fromSubjects = (subjects || []).map(s => s.classGrade).filter(Boolean) as string[];
    return Array.from(new Set([...fromStudents, ...fromSubjects])).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    );
  }, [students, subjects]);

  const availableSections = useMemo(() => {
    if (!classGrade) return [];
    const fromStudents = students
      .filter(s => s.classGrade === classGrade && s.section)
      .map(s => s.section as string);
    const fromSubjects = (subjects || [])
      .filter(s => s.classGrade === classGrade && s.section)
      .map(s => s.section as string);
    return Array.from(new Set([...fromStudents, ...fromSubjects])).sort((a, b) =>
      a.localeCompare(b)
    );
  }, [students, subjects, classGrade]);

  const filteredStudents = useMemo(() => {
    if (!classGrade) return [];
    return students
      .filter(
        s =>
          s.classGrade === classGrade &&
          (section ? s.section === section : true)
      )
      .sort((a, b) => {
        const sA = String(a.section || '');
        const sB = String(b.section || '');
        if (sA !== sB) return sA.localeCompare(sB);
        return (a.name || '').localeCompare(b.name || '');
      });
  }, [students, classGrade, section]);

  const availableSubjects = useMemo(() => {
    if (!classGrade) return [];
    const configured = (subjects || [])
      .filter(
        s =>
          s.classGrade === classGrade &&
          (section ? !s.section || s.section === section : true)
      )
      .map(s => s.name);

    const studentIds = new Set(filteredStudents.map(s => s.id));
    const fromMarks = (cceMarks || [])
      .filter(m => studentIds.has(m.studentId) && m.subject)
      .map(m => m.subject);

    return Array.from(new Set([...configured, ...fromMarks]))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
  }, [subjects, cceMarks, filteredStudents, classGrade, section]);

  const activeSelectedSubjects = useMemo(
    () =>
      availableSubjects.filter(sub => selectedSubjects.includes(sub)),
    [availableSubjects, selectedSubjects]
  );

  const toggleSubject = (sub: string) => {
    setSelectedSubjects(prev =>
      prev.includes(sub) ? prev.filter(s => s !== sub) : [...prev, sub]
    );
  };

  const handleSelectAllSubjects = () => {
    setSelectedSubjects(availableSubjects);
  };

  const handleClearSubjects = () => {
    setSelectedSubjects([]);
  };

  const reportData = useMemo(() => {
    if (!classGrade || activeSelectedSubjects.length === 0) {
      return {
        rows: [] as StudentCombinedRow[],
        subjectStats: {} as Record<string, SubjectBlockStats>,
        enteredAnyCount: 0,
        absentAllCount: 0,
        avgOutOf30: null as number | null,
        avgPct: null as number | null,
        highestScore: null as number | null,
        highestMax: 30,
        highestStudent: null as string | null,
      };
    }

    const rows: StudentCombinedRow[] = filteredStudents.map(student => {
      const bySubject: Record<string, StudentSubjectDetail> = {};
      let totalRawScore = 0;
      let totalRawMax = 0;
      let totalOutOf30 = 0;
      let maxTotalOutOf30 = 0;
      let subjectsWithMarks = 0;
      let hasAnyMarks = false;
      let allSubjectsAbsent = true;

      activeSelectedSubjects.forEach(sub => {
        const studentSubMarks = cceMarks.filter(
          m => m.studentId === student.id && m.subject === sub
        );
        const slots = mapStudentMarksToSlots(studentSubMarks);
        const hasMarks = studentSubMarks.length > 0;
        const hasAbsent = studentSubMarks.some(m => m.score === 'Ab');
        const allAbsent = hasMarks && studentSubMarks.every(m => m.score === 'Ab');

        const rawScore = studentSubMarks.reduce(
          (sum, m) => sum + (m.score === 'Ab' ? 0 : Number(m.score) || 0),
          0
        );
        const rawMax = studentSubMarks.reduce(
          (sum, m) => sum + (Number(m.maxScore) || 0),
          0
        );
        const outOf30 = rawMax > 0 ? (rawScore / rawMax) * 30 : 0;
        const percentage = rawMax > 0 ? (rawScore / rawMax) * 100 : 0;
        const gradeLabel =
          hasMarks && rawMax > 0
            ? allAbsent
              ? 'Ab'
              : getGradeFromPercentage(percentage).label
            : '-';

        if (hasMarks) {
          hasAnyMarks = true;
          if (!allAbsent) allSubjectsAbsent = false;
        }
        if (hasMarks && rawMax > 0) {
          totalRawScore += rawScore;
          totalRawMax += rawMax;
          totalOutOf30 += outOf30;
          maxTotalOutOf30 += 30;
          subjectsWithMarks += 1;
        }

        bySubject[sub] = {
          subject: sub,
          slots,
          rawScore,
          rawMax,
          outOf30,
          percentage,
          hasMarks,
          allAbsent,
          hasAbsent,
          gradeLabel,
        };
      });

      const denom =
        subjectsWithMarks > 0 ? maxTotalOutOf30 : activeSelectedSubjects.length * 30;
      const overallPct = maxTotalOutOf30 > 0 ? (totalOutOf30 / maxTotalOutOf30) * 100 : 0;
      const allAbsent = hasAnyMarks && allSubjectsAbsent;
      const gradeLabel =
        subjectsWithMarks > 0
          ? allAbsent
            ? 'Ab'
            : getGradeFromPercentage(overallPct).label
          : '-';

      return {
        student,
        bySubject,
        totalRawScore,
        totalRawMax,
        totalOutOf30,
        maxTotalOutOf30: denom,
        subjectsWithMarks,
        overallPct,
        gradeLabel,
        allAbsent,
        hasAnyMarks,
      };
    });

    const subjectStats: Record<string, SubjectBlockStats> = {};
    activeSelectedSubjects.forEach(sub => {
      const activeSlots: SubjectSlot[] = [];
      CCE_CONFIGS.forEach(cfg => {
        for (let t = 1; t <= cfg.maxTimes; t++) {
          const hasAnyDataForSlot = rows.some(
            r => Boolean(r.bySubject[sub]?.slots[cfg.id]?.[t])
          );
          if (t === 1 || hasAnyDataForSlot) {
            const label =
              cfg.id === 'CCE 1' || cfg.id === 'CCE 2'
                ? `${cfg.name} (T${t})`
                : cfg.name;
            activeSlots.push({ level: cfg.id, time: t, label });
          }
        }
      });

      const subValidRows = rows
        .map(r => ({ student: r.student, detail: r.bySubject[sub] }))
        .filter(item => item.detail && item.detail.hasMarks && item.detail.rawMax > 0);
      const enteredCount = rows.filter(r => r.bySubject[sub]?.hasMarks).length;
      const absentCount = rows.filter(r => r.bySubject[sub]?.allAbsent).length;

      const avgOutOf30 =
        subValidRows.length > 0
          ? subValidRows.reduce((sum, item) => sum + item.detail.outOf30, 0) /
            subValidRows.length
          : null;
      const avgPct =
        subValidRows.length > 0
          ? subValidRows.reduce((sum, item) => sum + item.detail.percentage, 0) /
            subValidRows.length
          : null;

      let highestOutOf30: number | null = null;
      let highestStudent: string | null = null;
      subValidRows.forEach(item => {
        if (!item.detail.allAbsent && (highestOutOf30 === null || item.detail.outOf30 > highestOutOf30)) {
          highestOutOf30 = item.detail.outOf30;
          highestStudent = item.student.name;
        }
      });

      subjectStats[sub] = {
        subject: sub,
        activeSlots,
        enteredCount,
        absentCount,
        avgOutOf30,
        avgPct,
        highestOutOf30,
        highestStudent,
      };
    });

    const isMulti = activeSelectedSubjects.length > 1;
    const validCombined = rows.filter(r => r.subjectsWithMarks > 0);
    const enteredAnyCount = rows.filter(r => r.hasAnyMarks).length;
    const absentAllCount = rows.filter(r => r.allAbsent).length;

    const avgOutOf30 =
      !isMulti && activeSelectedSubjects.length === 1
        ? subjectStats[activeSelectedSubjects[0]]?.avgOutOf30 ?? null
        : validCombined.length > 0
        ? validCombined.reduce((sum, r) => sum + r.totalOutOf30, 0) / validCombined.length
        : null;

    const avgPct =
      validCombined.length > 0
        ? validCombined.reduce((sum, r) => sum + r.overallPct, 0) / validCombined.length
        : null;

    let highestScore: number | null = null;
    let highestMax = activeSelectedSubjects.length * 30;
    let highestStudent: string | null = null;
    validCombined.forEach(r => {
      if (!r.allAbsent && (highestScore === null || r.totalOutOf30 > highestScore)) {
        highestScore = r.totalOutOf30;
        highestMax = r.maxTotalOutOf30;
        highestStudent = r.student.name;
      }
    });

    return {
      rows,
      subjectStats,
      enteredAnyCount,
      absentAllCount,
      avgOutOf30,
      avgPct,
      highestScore,
      highestMax,
      highestStudent,
    };
  }, [filteredStudents, cceMarks, classGrade, activeSelectedSubjects]);

  const isMultiSubject = activeSelectedSubjects.length > 1;
  const canShowReport = Boolean(classGrade && activeSelectedSubjects.length > 0);
  const subjectsHeaderTitle =
    activeSelectedSubjects.length === 1
      ? activeSelectedSubjects[0]
      : `${activeSelectedSubjects.length} Selected Subjects`;

  const buildReportPdf = () => {
    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4',
    });

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const marginX = 10;
    const classLabel = `Class: Grade ${classGrade}${section ? ` (Section ${section})` : ' (All Sections)'}`;
    const generatedStamp = new Date().toLocaleDateString();

    const drawHeader = (titleText: string, subText: string) => {
      doc.setFillColor(15, 23, 42);
      doc.rect(marginX, 8, pageWidth - marginX * 2, 19, 'F');

      let textStartX = marginX + 4;
      if (settings.logoUrl && settings.logoUrl.startsWith('data:image/')) {
        try {
          const formatMatch = settings.logoUrl.match(/^data:image\/([a-zA-Z0-9+]+);/);
          const imgFormat = formatMatch
            ? formatMatch[1].toUpperCase().replace('JPEG', 'JPG')
            : 'PNG';
          doc.setFillColor(255, 255, 255);
          doc.roundedRect(marginX + 3, 10.5, 14, 14, 1.5, 1.5, 'F');
          doc.addImage(settings.logoUrl, imgFormat, marginX + 3.5, 11, 13, 13);
          textStartX = marginX + 20;
        } catch {
          // ignore invalid image
        }
      }

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.text((settings.name || 'GRAND CAMPUS ASSURANCE').toUpperCase(), textStartX, 15.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(251, 191, 36);
      doc.text(titleText.toUpperCase(), textStartX, 20.5);

      doc.setTextColor(203, 213, 225);
      doc.setFontSize(7.2);
      doc.text(subText, textStartX, 24.5);

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.text(classLabel, pageWidth - marginX - 4, 15.5, { align: 'right' });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(226, 232, 240);
      doc.text(
        `Session: ${settings.academicYear || '2025-2026'}  |  Students: ${reportData.rows.length}  |  Generated: ${generatedStamp}`,
        pageWidth - marginX - 4,
        21,
        { align: 'right' }
      );
      return 31;
    };

    if (isMultiSubject) {
      // Page 1: Combined Multi-Subject Summary
      const startY = drawHeader(
        `Combined Subject Report (${activeSelectedSubjects.length} Subjects)`,
        `Subjects: ${activeSelectedSubjects.join(', ')}`
      );

      const compactFont = activeSelectedSubjects.length > 7 ? 6.5 : 7.5;
      const summaryHead = [
        [
          '#',
          'Student Name & Adm No.',
          ...(!section ? ['Sec'] : []),
          ...activeSelectedSubjects.map(s => `${s}\n(Out of 30)`),
          'Total\n(CCE / Max)',
          'Overall %',
          'Grade',
        ],
      ];

      const summaryBody = reportData.rows.map((row, idx) => [
        String(idx + 1),
        `${row.student.name}\nAdm: ${row.student.admissionNumber || 'N/A'}`,
        ...(!section ? [row.student.section || '-'] : []),
        ...activeSelectedSubjects.map(sub => {
          const d = row.bySubject[sub];
          if (!d || !d.hasMarks) return '-';
          if (d.allAbsent) return `Ab\n(0/${d.rawMax})`;
          return `${d.outOf30.toFixed(1)}\n(${d.rawScore}/${d.rawMax})`;
        }),
        row.subjectsWithMarks > 0
          ? `${row.totalOutOf30.toFixed(1)} / ${row.maxTotalOutOf30}\n(${row.totalRawScore}/${row.totalRawMax})`
          : '-',
        row.subjectsWithMarks > 0 ? `${row.overallPct.toFixed(1)}%` : '-',
        row.gradeLabel,
      ]);

      const summaryFoot = [
        [
          '',
          'Class Average',
          ...(!section ? [''] : []),
          ...activeSelectedSubjects.map(sub => {
            const avg = reportData.subjectStats[sub]?.avgOutOf30;
            return avg !== null && avg !== undefined ? avg.toFixed(1) : '-';
          }),
          reportData.avgOutOf30 !== null ? reportData.avgOutOf30.toFixed(1) : '-',
          reportData.avgPct !== null ? `${reportData.avgPct.toFixed(1)}%` : '-',
          '',
        ],
      ];

      autoTable(doc, {
        startY,
        head: summaryHead,
        body: summaryBody,
        foot: summaryFoot,
        showFoot: 'lastPage',
        margin: { left: marginX, right: marginX, bottom: 16 },
        theme: 'grid',
        styles: {
          fontSize: compactFont,
          cellPadding: 1.6,
          valign: 'middle',
          halign: 'center',
          lineColor: [203, 213, 225],
          lineWidth: 0.2,
          textColor: [15, 23, 42],
        },
        headStyles: {
          fillColor: [30, 41, 59],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
        },
        footStyles: {
          fillColor: [241, 245, 249],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252],
        },
        columnStyles: {
          0: { cellWidth: 8, fontStyle: 'bold' },
          1: { cellWidth: 44, halign: 'left', fontStyle: 'bold' },
        },
      });

      // Detailed pages for each selected subject
      activeSelectedSubjects.forEach(sub => {
        doc.addPage();
        const subStartY = drawHeader(
          `Subject Detailed Report: ${sub}`,
          `All CCE Levels Breakdown (CCE 1–4 & Mid Term)`
        );
        const stats = reportData.subjectStats[sub];
        const slots = stats?.activeSlots || [];

        autoTable(doc, {
          startY: subStartY,
          head: [
            [
              '#',
              'Student Name',
              'Admission No.',
              ...(!section ? ['Sec'] : []),
              ...slots.map(s => s.label),
              'Raw Total',
              'Out of 30',
              '%',
              'Grade',
            ],
          ],
          body: reportData.rows.map((row, idx) => {
            const d = row.bySubject[sub];
            return [
              String(idx + 1),
              row.student.name,
              row.student.admissionNumber || 'N/A',
              ...(!section ? [row.student.section || '-'] : []),
              ...slots.map(slot => {
                const mark = d?.slots[slot.level]?.[slot.time];
                if (!mark) return '-';
                return mark.score === 'Ab'
                  ? `Ab / ${mark.maxScore}`
                  : `${mark.score} / ${mark.maxScore}`;
              }),
              d && d.hasMarks ? `${d.rawScore} / ${d.rawMax}` : '-',
              d && d.rawMax > 0 ? (d.allAbsent ? 'Ab' : d.outOf30.toFixed(1)) : '-',
              d && d.rawMax > 0 ? `${d.percentage.toFixed(1)}%` : '-',
              d?.gradeLabel || '-',
            ];
          }),
          foot: [
            [
              '',
              'Class Average',
              '',
              ...(!section ? [''] : []),
              ...slots.map(() => ''),
              '',
              stats?.avgOutOf30 !== null && stats?.avgOutOf30 !== undefined
                ? stats.avgOutOf30.toFixed(1)
                : '-',
              stats?.avgPct !== null && stats?.avgPct !== undefined
                ? `${stats.avgPct.toFixed(1)}%`
                : '-',
              '',
            ],
          ],
          showFoot: 'lastPage',
          margin: { left: marginX, right: marginX, bottom: 16 },
          theme: 'grid',
          styles: {
            fontSize: 7.5,
            cellPadding: 1.7,
            valign: 'middle',
            halign: 'center',
            lineColor: [203, 213, 225],
            lineWidth: 0.2,
            textColor: [15, 23, 42],
          },
          headStyles: {
            fillColor: [30, 41, 59],
            textColor: [255, 255, 255],
            fontStyle: 'bold',
          },
          footStyles: {
            fillColor: [241, 245, 249],
            textColor: [15, 23, 42],
            fontStyle: 'bold',
          },
          alternateRowStyles: {
            fillColor: [248, 250, 252],
          },
          columnStyles: {
            0: { cellWidth: 8, fontStyle: 'bold' },
            1: { cellWidth: 46, halign: 'left', fontStyle: 'bold' },
          },
        });
      });
    } else {
      // Single Subject PDF
      const sub = activeSelectedSubjects[0];
      const stats = reportData.subjectStats[sub];
      const slots = stats?.activeSlots || [];
      const startY = drawHeader(
        `Subject Total Report: ${sub}`,
        `Teacher Subject Report (All CCE Levels & Totals) — Entered: ${stats?.enteredCount || 0}/${reportData.rows.length}`
      );

      autoTable(doc, {
        startY,
        head: [
          [
            '#',
            'Student Name',
            'Admission No.',
            ...(!section ? ['Sec'] : []),
            ...slots.map(s => s.label),
            'Raw Total',
            'Out of 30',
            '%',
            'Grade',
          ],
        ],
        body: reportData.rows.map((row, idx) => {
          const d = row.bySubject[sub];
          return [
            String(idx + 1),
            row.student.name,
            row.student.admissionNumber || 'N/A',
            ...(!section ? [row.student.section || '-'] : []),
            ...slots.map(slot => {
              const mark = d?.slots[slot.level]?.[slot.time];
              if (!mark) return '-';
              return mark.score === 'Ab'
                ? `Ab / ${mark.maxScore}`
                : `${mark.score} / ${mark.maxScore}`;
            }),
            d && d.hasMarks ? `${d.rawScore} / ${d.rawMax}` : '-',
            d && d.rawMax > 0 ? (d.allAbsent ? 'Ab' : d.outOf30.toFixed(1)) : '-',
            d && d.rawMax > 0 ? `${d.percentage.toFixed(1)}%` : '-',
            d?.gradeLabel || '-',
          ];
        }),
        foot: [
          [
            '',
            'Class Average',
            '',
            ...(!section ? [''] : []),
            ...slots.map(() => ''),
            '',
            stats?.avgOutOf30 !== null && stats?.avgOutOf30 !== undefined
              ? stats.avgOutOf30.toFixed(1)
              : '-',
            stats?.avgPct !== null && stats?.avgPct !== undefined
              ? `${stats.avgPct.toFixed(1)}%`
              : '-',
            '',
          ],
        ],
        showFoot: 'lastPage',
        margin: { left: marginX, right: marginX, bottom: 16 },
        theme: 'grid',
        styles: {
          fontSize: 7.5,
          cellPadding: 1.8,
          valign: 'middle',
          halign: 'center',
          lineColor: [203, 213, 225],
          lineWidth: 0.2,
          textColor: [15, 23, 42],
        },
        headStyles: {
          fillColor: [30, 41, 59],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
        },
        footStyles: {
          fillColor: [241, 245, 249],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252],
        },
        columnStyles: {
          0: { cellWidth: 8, fontStyle: 'bold' },
          1: { cellWidth: 46, halign: 'left', fontStyle: 'bold' },
        },
      });
    }

    const totalPages = doc.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.setFontSize(7);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text(
        `${settings.name || 'Grand Campus Assurance'}  •  ${subjectsHeaderTitle}`,
        marginX,
        pageHeight - 6
      );
      doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 6, {
        align: 'right',
      });
    }

    const safeTag =
      activeSelectedSubjects.length === 1
        ? activeSelectedSubjects[0].replace(/[^a-zA-Z0-9_-]/g, '_')
        : `${activeSelectedSubjects.length}_Subjects`;
    const safeGrade = classGrade.replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeSec = section ? `_Sec_${section.replace(/[^a-zA-Z0-9_-]/g, '_')}` : '';
    const fileName = `Subject_Report_${safeTag}_Grade_${safeGrade}${safeSec}.pdf`;

    return { doc, blob: doc.output('blob'), fileName };
  };

  const generatedPdf = useMemo(() => {
    if (!isPdfPreviewOpen || !canShowReport || reportData.rows.length === 0) return null;
    return buildReportPdf();
  }, [isPdfPreviewOpen, canShowReport, classGrade, section, activeSelectedSubjects, reportData, settings]);

  useEffect(() => {
    if (!generatedPdf) {
      setPdfUrl(null);
      return;
    }
    const url = URL.createObjectURL(generatedPdf.blob);
    setPdfUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [generatedPdf]);

  const handleExportExcel = () => {
    if (!canShowReport || reportData.rows.length === 0) return;

    const wb = XLSX.utils.book_new();
    const usedSheetNames = new Set<string>();

    if (isMultiSubject) {
      const summaryRows = reportData.rows.map((row, idx) => {
        const rec: Record<string, string | number> = {
          '#': idx + 1,
          'Student Name': row.student.name,
          'Admission Number': row.student.admissionNumber || 'N/A',
          Section: row.student.section || '-',
        };
        activeSelectedSubjects.forEach(sub => {
          const d = row.bySubject[sub];
          rec[`${sub} (Out of 30)`] =
            !d || !d.hasMarks
              ? '-'
              : d.allAbsent
              ? 'Ab'
              : Number(d.outOf30.toFixed(1));
        });
        rec['Combined Total (CCE)'] =
          row.subjectsWithMarks > 0 ? Number(row.totalOutOf30.toFixed(1)) : '-';
        rec['Max Possible'] = row.subjectsWithMarks > 0 ? row.maxTotalOutOf30 : '-';
        rec['Overall %'] =
          row.subjectsWithMarks > 0 ? `${row.overallPct.toFixed(1)}%` : '-';
        rec['Grade'] = row.gradeLabel;
        return rec;
      });
      const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
      XLSX.utils.book_append_sheet(wb, wsSummary, sanitizeSheetName('Combined Summary', usedSheetNames));
    }

    activeSelectedSubjects.forEach(sub => {
      const slots = reportData.subjectStats[sub]?.activeSlots || [];
      const excelRows = reportData.rows.map((row, idx) => {
        const d = row.bySubject[sub];
        const record: Record<string, string | number> = {
          '#': idx + 1,
          'Student Name': row.student.name,
          'Admission Number': row.student.admissionNumber || 'N/A',
          Section: row.student.section || '-',
        };
        slots.forEach(slot => {
          const mark = d?.slots[slot.level]?.[slot.time];
          record[slot.label] = !mark
            ? '-'
            : mark.score === 'Ab'
            ? `Ab / ${mark.maxScore}`
            : `${mark.score} / ${mark.maxScore}`;
        });
        record['Raw Total'] = d && d.hasMarks ? `${d.rawScore} / ${d.rawMax}` : '-';
        record['Out of 30'] =
          d && d.rawMax > 0 ? (d.allAbsent ? 'Ab' : Number(d.outOf30.toFixed(1))) : '-';
        record['Percentage'] = d && d.rawMax > 0 ? `${d.percentage.toFixed(1)}%` : '-';
        record['Grade'] = d?.gradeLabel || '-';
        return record;
      });
      const ws = XLSX.utils.json_to_sheet(excelRows);
      XLSX.utils.book_append_sheet(wb, ws, sanitizeSheetName(sub, usedSheetNames));
    });

    const safeTag =
      activeSelectedSubjects.length === 1
        ? activeSelectedSubjects[0].replace(/[^a-zA-Z0-9_-]/g, '_')
        : `${activeSelectedSubjects.length}_Subjects`;
    const safeGrade = classGrade.replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeSec = section ? `_Sec_${section.replace(/[^a-zA-Z0-9_-]/g, '_')}` : '';
    XLSX.writeFile(wb, `Subject_Report_${safeTag}_Grade_${safeGrade}${safeSec}.xlsx`);
  };

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 print:hidden">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-100">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-xl font-black text-slate-900 tracking-tight">
                Subject Class Report
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                Select Class, Section, and one or more Subjects to view and download the complete marks report.
              </p>
            </div>
          </div>

          {canShowReport && reportData.rows.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportExcel}
                className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-sm"
              >
                <FileSpreadsheet className="w-4 h-4" /> Export Excel
              </button>
              <button
                type="button"
                onClick={() => {
                  const { doc, fileName } = buildReportPdf();
                  doc.save(fileName);
                }}
                className="flex items-center gap-2 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-sm"
              >
                <Download className="w-4 h-4" /> Download PDF
              </button>
              <button
                type="button"
                onClick={() => setIsPdfPreviewOpen(true)}
                className="flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-sm"
              >
                <Printer className="w-4 h-4" /> Preview / Print
              </button>
            </div>
          )}
        </div>

        {/* Strictly Class, Section, and Multi-Subject Selectors Only */}
        <div className="space-y-4 bg-slate-50 p-4 rounded-2xl border border-slate-200 print:hidden">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-black text-slate-600 uppercase tracking-wider mb-1.5">
                Class
              </label>
              <select
                value={classGrade}
                onChange={e => {
                  setClassGrade(e.target.value);
                  setSection('');
                  setSelectedSubjects([]);
                }}
                className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-sm font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              >
                <option value="">Select Class</option>
                {availableClasses.map(grade => (
                  <option key={grade} value={grade}>
                    Grade {grade}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-black text-slate-600 uppercase tracking-wider mb-1.5">
                Section
              </label>
              <select
                value={section}
                onChange={e => {
                  setSection(e.target.value);
                  setSelectedSubjects([]);
                }}
                disabled={!classGrade}
                className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-sm font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 disabled:bg-slate-100 disabled:text-slate-400"
              >
                <option value="">All Sections</option>
                {availableSections.map(sec => (
                  <option key={sec} value={sec}>
                    Section {sec}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Multi-Select Subject Picker */}
          <div className="pt-2 border-t border-slate-200/80">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-2">
                <span className="text-xs font-black text-slate-600 uppercase tracking-wider">
                  Subjects
                </span>
                {activeSelectedSubjects.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 text-[10px] font-black uppercase tracking-wider">
                    {activeSelectedSubjects.length} Selected
                  </span>
                )}
              </div>

              {classGrade && availableSubjects.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAllSubjects}
                    className="text-[11px] font-black uppercase tracking-wider text-indigo-600 hover:text-indigo-800 px-2 py-1 rounded-lg hover:bg-indigo-50 transition-colors"
                  >
                    Select All ({availableSubjects.length})
                  </button>
                  {activeSelectedSubjects.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearSubjects}
                      className="text-[11px] font-black uppercase tracking-wider text-slate-500 hover:text-rose-600 px-2 py-1 rounded-lg hover:bg-rose-50 transition-colors"
                    >
                      Clear
                    </button>
                  )}
                </div>
              )}
            </div>

            {!classGrade ? (
              <div className="text-xs font-medium text-slate-400 bg-white border border-dashed border-slate-200 rounded-xl px-4 py-3">
                Select a class first to choose one or more subjects.
              </div>
            ) : availableSubjects.length === 0 ? (
              <div className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
                No subjects found for Grade {classGrade}
                {section ? ` - Section ${section}` : ''}.
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {availableSubjects.map(sub => {
                  const isSelected = activeSelectedSubjects.includes(sub);
                  return (
                    <button
                      key={sub}
                      type="button"
                      onClick={() => toggleSubject(sub)}
                      className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition-all active:scale-95 ${
                        isSelected
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm shadow-indigo-200'
                          : 'bg-white text-slate-700 border-slate-300 hover:border-indigo-400 hover:bg-indigo-50/50'
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center border ${
                          isSelected
                            ? 'bg-white border-white text-indigo-600'
                            : 'border-slate-300 bg-slate-50'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                      <span>{sub}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Report Content */}
      {!canShowReport ? (
        <div className="bg-white p-12 rounded-2xl border border-dashed border-slate-200 text-center">
          <div className="w-16 h-16 bg-indigo-50 text-indigo-400 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <BookOpen className="w-8 h-8" />
          </div>
          <h4 className="text-base font-black text-slate-800 mb-1">
            Select Class, Section & Subject(s)
          </h4>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Choose a class and check one or more subjects above to display the combined totals and complete CCE marks breakdown.
          </p>
        </div>
      ) : reportData.rows.length === 0 ? (
        <div className="bg-white p-12 rounded-2xl border border-dashed border-slate-200 text-center">
          <AlertCircle className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <h4 className="text-base font-black text-slate-700 mb-1">No Students Found</h4>
          <p className="text-sm text-slate-500">
            There are no students registered in Grade {classGrade}
            {section ? ` - Section ${section}` : ''}.
          </p>
        </div>
      ) : (
        <div className="space-y-6 print-report-container class-report-print">
          {/* Summary Stats */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 print:hidden">
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                  Total Students
                </p>
                <p className="text-2xl font-black text-slate-900 mt-1">
                  {reportData.rows.length}
                </p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center">
                <Users className="w-5 h-5" />
              </div>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                  {isMultiSubject ? 'Students With Marks' : 'Marks Entered'}
                </p>
                <p className="text-2xl font-black text-emerald-700 mt-1">
                  {reportData.enteredAnyCount}{' '}
                  <span className="text-sm font-bold text-slate-400">
                    / {reportData.rows.length}
                  </span>
                </p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <BookOpen className="w-5 h-5" />
              </div>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                  Class Average
                </p>
                <p className="text-2xl font-black text-indigo-700 mt-1">
                  {reportData.avgPct !== null ? `${reportData.avgPct.toFixed(1)}%` : '-'}
                </p>
                {reportData.avgOutOf30 !== null && !isMultiSubject && (
                  <p className="text-[10px] font-bold text-slate-500">
                    {reportData.avgOutOf30.toFixed(1)} / 30 avg
                  </p>
                )}
              </div>
              <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <TrendingUp className="w-5 h-5" />
              </div>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div className="min-w-0 pr-2">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                  {isMultiSubject ? 'Highest Combined' : 'Highest (Out of 30)'}
                </p>
                <p className="text-2xl font-black text-amber-600 mt-1">
                  {reportData.highestScore !== null
                    ? `${reportData.highestScore.toFixed(1)}`
                    : '-'}
                  {reportData.highestScore !== null && (
                    <span className="text-xs font-bold text-slate-400 ml-1">
                      / {reportData.highestMax}
                    </span>
                  )}
                </p>
                {reportData.highestStudent && (
                  <p className="text-[10px] font-bold text-slate-500 truncate">
                    {reportData.highestStudent}
                  </p>
                )}
              </div>
              <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                <Award className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Printable Header */}
          <div className="hidden print:flex items-center justify-between mb-4 border-b-2 border-slate-900 pb-3 px-2">
            <div>
              <h2 className="text-lg font-black text-slate-900 uppercase tracking-wider">
                {settings.name || 'Grand Campus Assurance'}
              </h2>
              <p className="text-[9px] font-extrabold text-slate-600 uppercase tracking-widest">
                {isMultiSubject
                  ? `Combined Report: ${activeSelectedSubjects.join(', ')}`
                  : `Subject Total Report: ${activeSelectedSubjects[0]}`}
              </p>
            </div>
            <div className="text-right">
              <div className="text-[10px] font-black text-slate-900 uppercase">
                Grade {classGrade} {section ? `(Sec ${section})` : '(All Sections)'}
              </div>
              <div className="text-[9px] font-bold text-slate-600 uppercase">
                Academic Year: {settings.academicYear || '2025-2026'}
              </div>
            </div>
          </div>

          {/* Combined Summary Table (shown when 2+ subjects selected) */}
          {isMultiSubject && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-6 py-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 print:hidden">
                <div>
                  <h4 className="text-sm font-black uppercase tracking-widest">
                    Combined Summary — {activeSelectedSubjects.length} Selected Subjects
                  </h4>
                  <p className="text-[11px] font-bold text-slate-300 mt-0.5">
                    Grade {classGrade} • {section ? `Section ${section}` : 'All Sections'} •{' '}
                    {activeSelectedSubjects.join(', ')}
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto print:overflow-visible">
                <table className="w-full text-left border-collapse min-w-max">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-200 text-slate-700">
                      <th className="px-4 py-3 text-[10px] font-black uppercase tracking-wider text-center w-10">
                        #
                      </th>
                      <th className="px-4 py-3 text-[10px] font-black uppercase tracking-wider sticky left-0 bg-slate-100 z-10 min-w-[180px]">
                        Student Name & ID
                      </th>
                      {!section && (
                        <th className="px-3 py-3 text-[10px] font-black uppercase tracking-wider text-center border-l border-slate-200">
                          Sec
                        </th>
                      )}
                      {activeSelectedSubjects.map(sub => (
                        <th
                          key={sub}
                          className="px-3 py-3 text-[10px] font-black uppercase tracking-wider text-center border-l border-slate-200 min-w-[90px]"
                        >
                          <div>{sub}</div>
                          <div className="text-[9px] font-bold text-slate-400 normal-case">
                            (Out of 30)
                          </div>
                        </th>
                      ))}
                      <th className="px-4 py-3 text-[10px] font-black uppercase tracking-wider text-center border-l border-slate-200 bg-blue-50 text-blue-900">
                        Combined Total
                      </th>
                      <th className="px-3 py-3 text-[10px] font-black uppercase tracking-wider text-center border-l border-slate-200">
                        Overall %
                      </th>
                      <th className="px-4 py-3 text-[10px] font-black uppercase tracking-wider text-center border-l border-slate-200">
                        Grade
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {reportData.rows.map((row, idx) => (
                      <tr key={row.student.id} className="hover:bg-slate-50 transition-colors group">
                        <td className="px-4 py-3 text-xs font-bold text-slate-400 text-center">
                          {idx + 1}
                        </td>
                        <td className="px-4 py-3 sticky left-0 bg-white group-hover:bg-slate-50 z-10 border-r border-slate-100">
                          <div className="text-xs font-black text-slate-900">{row.student.name}</div>
                          <div className="text-[10px] font-bold text-slate-400">
                            Adm: {row.student.admissionNumber || 'N/A'}
                          </div>
                        </td>
                        {!section && (
                          <td className="px-3 py-3 text-xs font-bold text-slate-600 text-center border-l border-slate-50">
                            {row.student.section || '-'}
                          </td>
                        )}
                        {activeSelectedSubjects.map(sub => {
                          const d = row.bySubject[sub];
                          return (
                            <td
                              key={sub}
                              className="px-3 py-3 text-xs text-center border-l border-slate-50"
                            >
                              {!d || !d.hasMarks ? (
                                <span className="text-slate-300">-</span>
                              ) : d.allAbsent ? (
                                <span className="text-rose-600 font-black">Ab</span>
                              ) : (
                                <div>
                                  <div className="font-black text-slate-900">
                                    {d.outOf30.toFixed(1)}
                                  </div>
                                  <div className="text-[10px] text-slate-500">
                                    ({d.rawScore}/{d.rawMax})
                                  </div>
                                </div>
                              )}
                            </td>
                          );
                        })}
                        <td className="px-4 py-3 text-xs font-black text-blue-900 text-center border-l border-slate-200 bg-blue-50/40">
                          {row.subjectsWithMarks > 0 ? (
                            <div>
                              <div>
                                {row.totalOutOf30.toFixed(1)} / {row.maxTotalOutOf30}
                              </div>
                              <div className="text-[10px] font-bold text-blue-700/80">
                                ({row.totalRawScore}/{row.totalRawMax})
                              </div>
                            </div>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="px-3 py-3 text-xs font-bold text-slate-700 text-center border-l border-slate-100">
                          {row.subjectsWithMarks > 0 ? `${row.overallPct.toFixed(1)}%` : '-'}
                        </td>
                        <td className="px-4 py-3 text-center border-l border-slate-100">
                          {row.gradeLabel === '-' ? (
                            <span className="text-xs text-slate-300 italic">Pending</span>
                          ) : row.gradeLabel === 'Ab' ? (
                            <span className="text-[10px] font-black uppercase text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                              Absent
                            </span>
                          ) : (
                            <span className="text-[10px] font-black uppercase text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                              {row.gradeLabel}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50 border-t-2 border-slate-200 font-black text-slate-900">
                      <td
                        colSpan={!section ? 3 : 2}
                        className="px-4 py-3 text-xs uppercase tracking-wider"
                      >
                        Class Average
                      </td>
                      {activeSelectedSubjects.map(sub => {
                        const avg = reportData.subjectStats[sub]?.avgOutOf30;
                        return (
                          <td
                            key={`avg_${sub}`}
                            className="px-3 py-3 text-xs text-center border-l border-slate-200"
                          >
                            {avg !== null && avg !== undefined ? avg.toFixed(1) : '-'}
                          </td>
                        );
                      })}
                      <td className="px-4 py-3 text-xs text-center text-blue-900 border-l border-slate-200 bg-blue-50/50">
                        {reportData.avgOutOf30 !== null ? reportData.avgOutOf30.toFixed(1) : '-'}
                      </td>
                      <td className="px-3 py-3 text-xs text-center border-l border-slate-200">
                        {reportData.avgPct !== null ? `${reportData.avgPct.toFixed(1)}%` : '-'}
                      </td>
                      <td className="px-4 py-3 border-l border-slate-200" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* Detailed Per-Subject Tables */}
          {activeSelectedSubjects.map(sub => {
            const stats = reportData.subjectStats[sub];
            const slots = stats?.activeSlots || [];

            return (
              <div
                key={sub}
                className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden"
              >
                <div className="px-6 py-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 print:bg-slate-200 print:text-slate-900">
                  <div>
                    <h4 className="text-sm font-black uppercase tracking-widest">
                      {sub} — {isMultiSubject ? 'Detailed CCE Breakdown' : 'Total Marks Report'}
                    </h4>
                    <p className="text-[11px] font-bold text-slate-300 mt-0.5 print:text-slate-600">
                      Grade {classGrade} • {section ? `Section ${section}` : 'All Sections'} • Marks
                      Entered: {stats?.enteredCount || 0} / {reportData.rows.length}
                    </p>
                  </div>
                  {(stats?.absentCount || 0) > 0 && (
                    <span className="text-[10px] font-black uppercase tracking-wider bg-rose-500/20 text-rose-200 border border-rose-400/30 px-2.5 py-1 rounded-lg print:hidden">
                      {stats.absentCount} All-Absent
                    </span>
                  )}
                </div>

                <div className="overflow-x-auto print:overflow-visible">
                  <table className="w-full text-left border-collapse min-w-max">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-200 text-slate-700">
                        <th className="px-4 py-3 text-[10px] font-black uppercase tracking-wider text-center w-10">
                          #
                        </th>
                        <th className="px-4 py-3 text-[10px] font-black uppercase tracking-wider sticky left-0 bg-slate-100 z-10 min-w-[180px]">
                          Student Name & ID
                        </th>
                        {!section && (
                          <th className="px-3 py-3 text-[10px] font-black uppercase tracking-wider text-center border-l border-slate-200">
                            Sec
                          </th>
                        )}
                        {slots.map(slot => (
                          <th
                            key={`${slot.level}_${slot.time}`}
                            className="px-3 py-3 text-[10px] font-black uppercase tracking-wider text-center border-l border-slate-200"
                          >
                            {slot.label}
                          </th>
                        ))}
                        <th className="px-4 py-3 text-[10px] font-black uppercase tracking-wider text-center border-l border-slate-200">
                          Raw Total
                        </th>
                        <th className="px-4 py-3 text-[10px] font-black uppercase tracking-wider text-center border-l border-slate-200 bg-blue-50 text-blue-900">
                          Out of 30
                        </th>
                        <th className="px-3 py-3 text-[10px] font-black uppercase tracking-wider text-center border-l border-slate-200">
                          %
                        </th>
                        <th className="px-4 py-3 text-[10px] font-black uppercase tracking-wider text-center border-l border-slate-200">
                          Grade
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {reportData.rows.map((row, idx) => {
                        const d = row.bySubject[sub];
                        return (
                          <tr
                            key={`${sub}_${row.student.id}`}
                            className="hover:bg-slate-50 transition-colors group"
                          >
                            <td className="px-4 py-3 text-xs font-bold text-slate-400 text-center">
                              {idx + 1}
                            </td>
                            <td className="px-4 py-3 sticky left-0 bg-white group-hover:bg-slate-50 z-10 border-r border-slate-100">
                              <div className="text-xs font-black text-slate-900">
                                {row.student.name}
                              </div>
                              <div className="text-[10px] font-bold text-slate-400">
                                Adm: {row.student.admissionNumber || 'N/A'}
                              </div>
                            </td>
                            {!section && (
                              <td className="px-3 py-3 text-xs font-bold text-slate-600 text-center border-l border-slate-50">
                                {row.student.section || '-'}
                              </td>
                            )}
                            {slots.map(slot => {
                              const mark = d?.slots[slot.level]?.[slot.time];
                              return (
                                <td
                                  key={`${slot.level}_${slot.time}`}
                                  className="px-3 py-3 text-xs text-center border-l border-slate-50"
                                >
                                  {!mark ? (
                                    <span className="text-slate-300">-</span>
                                  ) : mark.score === 'Ab' ? (
                                    <span className="text-rose-600 font-black">
                                      Ab / {mark.maxScore}
                                    </span>
                                  ) : (
                                    <span className="font-medium text-slate-600">
                                      <strong className="text-slate-900">{mark.score}</strong> /{' '}
                                      {mark.maxScore}
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                            <td className="px-4 py-3 text-xs font-bold text-slate-800 text-center border-l border-slate-100">
                              {d && d.hasMarks ? `${d.rawScore} / ${d.rawMax}` : '-'}
                            </td>
                            <td className="px-4 py-3 text-xs font-black text-blue-900 text-center border-l border-slate-200 bg-blue-50/40">
                              {d && d.rawMax > 0
                                ? d.allAbsent
                                  ? 'Ab'
                                  : d.outOf30.toFixed(1)
                                : '-'}
                            </td>
                            <td className="px-3 py-3 text-xs font-bold text-slate-700 text-center border-l border-slate-100">
                              {d && d.rawMax > 0 ? `${d.percentage.toFixed(1)}%` : '-'}
                            </td>
                            <td className="px-4 py-3 text-center border-l border-slate-100">
                              {!d || d.gradeLabel === '-' ? (
                                <span className="text-xs text-slate-300 italic">Pending</span>
                              ) : d.gradeLabel === 'Ab' ? (
                                <span className="text-[10px] font-black uppercase text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                                  Absent
                                </span>
                              ) : (
                                <span className="text-[10px] font-black uppercase text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                                  {d.gradeLabel}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-50 border-t-2 border-slate-200 font-black text-slate-900">
                        <td
                          colSpan={!section ? 3 : 2}
                          className="px-4 py-3 text-xs uppercase tracking-wider"
                        >
                          Class Average
                        </td>
                        {slots.map(slot => (
                          <td
                            key={`foot_${sub}_${slot.level}_${slot.time}`}
                            className="px-3 py-3 border-l border-slate-200"
                          />
                        ))}
                        <td className="px-4 py-3 border-l border-slate-200" />
                        <td className="px-4 py-3 text-xs text-center text-blue-900 border-l border-slate-200 bg-blue-50/50">
                          {stats?.avgOutOf30 !== null && stats?.avgOutOf30 !== undefined
                            ? stats.avgOutOf30.toFixed(1)
                            : '-'}
                        </td>
                        <td className="px-3 py-3 text-xs text-center border-l border-slate-200">
                          {stats?.avgPct !== null && stats?.avgPct !== undefined
                            ? `${stats.avgPct.toFixed(1)}%`
                            : '-'}
                        </td>
                        <td className="px-4 py-3 border-l border-slate-200" />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* PDF Preview Modal */}
      {isPdfPreviewOpen && generatedPdf && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 print:hidden">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-6xl h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-base font-black uppercase tracking-tight">
                  Report PDF: {subjectsHeaderTitle}
                </h3>
                <p className="text-[11px] font-bold text-slate-300">
                  Grade {classGrade} • {section ? `Section ${section}` : 'All Sections'} •{' '}
                  {reportData.rows.length} Students
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex bg-slate-800 p-1 rounded-xl border border-slate-700">
                  <button
                    type="button"
                    onClick={() => setPreviewViewMode('pdf')}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase flex items-center gap-1.5 ${
                      previewViewMode === 'pdf'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" /> PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewViewMode('summary')}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase flex items-center gap-1.5 ${
                      previewViewMode === 'summary'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" /> Table
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => generatedPdf.doc.save(generatedPdf.fileName)}
                  className="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2"
                >
                  <Download className="w-4 h-4" /> Download PDF
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3.5 py-2 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <Printer className="w-4 h-4" /> Print
                </button>
                <button
                  type="button"
                  onClick={() => setIsPdfPreviewOpen(false)}
                  className="p-2 rounded-xl bg-white/10 hover:bg-rose-500 text-slate-200 hover:text-white transition-all"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100 p-3 sm:p-4 overflow-hidden flex flex-col">
              {previewViewMode === 'pdf' && pdfUrl ? (
                <iframe
                  src={pdfUrl}
                  title="Subject Report PDF Preview"
                  className="w-full flex-1 rounded-2xl border border-slate-300 bg-white shadow-inner"
                />
              ) : (
                <div className="flex-1 overflow-auto bg-white rounded-2xl border border-slate-200 p-4 space-y-6">
                  {isMultiSubject && (
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-black uppercase text-[10px]">
                          <th className="px-3 py-2">#</th>
                          <th className="px-3 py-2">Student</th>
                          {activeSelectedSubjects.map(s => (
                            <th
                              key={`prev_${s}`}
                              className="px-3 py-2 text-center border-l border-slate-200"
                            >
                              {s}
                            </th>
                          ))}
                          <th className="px-3 py-2 text-center border-l border-slate-200 bg-blue-50">
                            Total
                          </th>
                          <th className="px-3 py-2 text-center border-l border-slate-200">%</th>
                          <th className="px-3 py-2 text-center border-l border-slate-200">Grade</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {reportData.rows.map((row, idx) => (
                          <tr key={`prev_row_${row.student.id}`}>
                            <td className="px-3 py-2 font-bold text-slate-500">{idx + 1}</td>
                            <td className="px-3 py-2 font-bold text-slate-900">
                              {row.student.name}{' '}
                              <span className="text-[10px] text-slate-400">
                                ({row.student.admissionNumber || 'N/A'})
                              </span>
                            </td>
                            {activeSelectedSubjects.map(s => {
                              const d = row.bySubject[s];
                              return (
                                <td
                                  key={`prev_cell_${s}`}
                                  className="px-3 py-2 text-center border-l border-slate-100"
                                >
                                  {!d || !d.hasMarks
                                    ? '-'
                                    : d.allAbsent
                                    ? 'Ab'
                                    : d.outOf30.toFixed(1)}
                                </td>
                              );
                            })}
                            <td className="px-3 py-2 text-center border-l border-slate-200 bg-blue-50/40 font-black text-blue-900">
                              {row.subjectsWithMarks > 0
                                ? `${row.totalOutOf30.toFixed(1)} / ${row.maxTotalOutOf30}`
                                : '-'}
                            </td>
                            <td className="px-3 py-2 text-center border-l border-slate-100 font-bold">
                              {row.subjectsWithMarks > 0 ? `${row.overallPct.toFixed(1)}%` : '-'}
                            </td>
                            <td className="px-3 py-2 text-center border-l border-slate-100 font-bold">
                              {row.gradeLabel}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}

                  {activeSelectedSubjects.map(sub => {
                    const slots = reportData.subjectStats[sub]?.activeSlots || [];
                    return (
                      <div key={`prev_sub_${sub}`}>
                        <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 mb-2">
                          {sub}
                        </h4>
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-black uppercase text-[10px]">
                              <th className="px-3 py-2">#</th>
                              <th className="px-3 py-2">Student</th>
                              {slots.map(s => (
                                <th
                                  key={`${sub}_${s.level}_${s.time}`}
                                  className="px-3 py-2 text-center border-l border-slate-200"
                                >
                                  {s.label}
                                </th>
                              ))}
                              <th className="px-3 py-2 text-center border-l border-slate-200">
                                Raw Total
                              </th>
                              <th className="px-3 py-2 text-center border-l border-slate-200 bg-blue-50">
                                Out of 30
                              </th>
                              <th className="px-3 py-2 text-center border-l border-slate-200">
                                Grade
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {reportData.rows.map((row, idx) => {
                              const d = row.bySubject[sub];
                              return (
                                <tr key={`${sub}_prev_${row.student.id}`}>
                                  <td className="px-3 py-2 font-bold text-slate-500">{idx + 1}</td>
                                  <td className="px-3 py-2 font-bold text-slate-900">
                                    {row.student.name}
                                  </td>
                                  {slots.map(s => {
                                    const mark = d?.slots[s.level]?.[s.time];
                                    return (
                                      <td
                                        key={`${sub}_pv_${s.level}_${s.time}`}
                                        className="px-3 py-2 text-center border-l border-slate-100"
                                      >
                                        {!mark
                                          ? '-'
                                          : mark.score === 'Ab'
                                          ? `Ab/${mark.maxScore}`
                                          : `${mark.score}/${mark.maxScore}`}
                                      </td>
                                    );
                                  })}
                                  <td className="px-3 py-2 text-center border-l border-slate-100 font-bold">
                                    {d && d.hasMarks ? `${d.rawScore}/${d.rawMax}` : '-'}
                                  </td>
                                  <td className="px-3 py-2 text-center border-l border-slate-200 bg-blue-50/40 font-black text-blue-900">
                                    {d && d.rawMax > 0
                                      ? d.allAbsent
                                        ? 'Ab'
                                        : d.outOf30.toFixed(1)
                                      : '-'}
                                  </td>
                                  <td className="px-3 py-2 text-center border-l border-slate-100 font-bold">
                                    {d?.gradeLabel || '-'}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
