import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { CampusSettings, CCEMark, SubjectConfig, User, getGradeFromPercentage } from '../types';
import { BaseCceLevel, CCE_CONFIGS, mapStudentMarksToSlots } from '../components/CCEMarksManager';

export interface CCEMasterGenerationParams {
  students: User[];
  subjects: SubjectConfig[];
  cceMarks: CCEMark[];
  settings: CampusSettings;
  classGrade: string;
  section: string;
  includeDetailedBreakdown?: boolean;
}

export interface StudentSubjectSummary {
  subject: string;
  rawScore: number;
  rawMax: number;
  outOf30: number;
  percentage: number;
  hasMarks: boolean;
  allAbsent: boolean;
  hasAbsent: boolean;
  slots: Record<BaseCceLevel, Record<number, CCEMark>>;
}

export interface StudentMasterRow {
  student: User;
  subjectSummaries: Record<string, StudentSubjectSummary>;
  totalOutOf30: number;
  maxTotalOutOf30: number;
  totalRawScore: number;
  totalRawMax: number;
  overallPct: number;
  gradeLabel: string;
}

export interface SubjectActiveSlot {
  level: BaseCceLevel;
  time: number;
  label: string;
}

export interface CCEMasterComputedData {
  sortedStudents: User[];
  classSubjects: string[];
  rows: StudentMasterRow[];
  subjectClassAverages: Record<string, number | null>;
  overallClassAvgPct: number | null;
  subjectActiveSlots: Record<string, SubjectActiveSlot[]>;
}

export function computeCCEMasterData({
  students,
  subjects,
  cceMarks,
  classGrade,
  section,
}: Pick<CCEMasterGenerationParams, 'students' | 'subjects' | 'cceMarks' | 'classGrade' | 'section'>): CCEMasterComputedData {
  const sortedStudents = [...students].sort((a, b) => {
    const gA = String(a.classGrade || '');
    const gB = String(b.classGrade || '');
    if (gA !== gB) return gA.localeCompare(gB, undefined, { numeric: true });
    const sA = String(a.section || '');
    const sB = String(b.section || '');
    if (sA !== sB) return sA.localeCompare(sB);
    return (a.name || '').localeCompare(b.name || '');
  });

  const studentIdSet = new Set(sortedStudents.map(s => s.id));
  const isAllClasses = !classGrade || classGrade === '__ALL__';

  const filteredConfigSubjects = (subjects || [])
    .filter(s =>
      (isAllClasses ? true : s.classGrade === classGrade) &&
      (section ? !s.section || s.section === section : true)
    )
    .map(s => s.name);

  const allConfigSubjects = (subjects || []).map(s => s.name);
  const markSubjects = (cceMarks || [])
    .filter(m => studentIdSet.has(m.studentId))
    .map(m => m.subject);

  const classSubjects = Array.from(
    new Set([
      ...(filteredConfigSubjects.length > 0 ? filteredConfigSubjects : allConfigSubjects),
      ...markSubjects,
    ])
  )
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));

  const marksByStudent = new Map<string, CCEMark[]>();
  (cceMarks || []).forEach(mark => {
    if (!studentIdSet.has(mark.studentId)) return;
    const list = marksByStudent.get(mark.studentId) || [];
    list.push(mark);
    marksByStudent.set(mark.studentId, list);
  });

  const rows: StudentMasterRow[] = sortedStudents.map(student => {
    const studentMarks = marksByStudent.get(student.id) || [];
    const subjectSummaries: Record<string, StudentSubjectSummary> = {};

    let totalOutOf30 = 0;
    let maxTotalOutOf30 = 0;
    let totalRawScore = 0;
    let totalRawMax = 0;
    let subjectsWithMarksCount = 0;

    classSubjects.forEach(sub => {
      const subMarks = studentMarks.filter(m => m.subject === sub);
      const slots = mapStudentMarksToSlots(subMarks);
      const hasMarks = subMarks.length > 0;
      const hasAbsent = subMarks.some(m => m.score === 'Ab');
      const allAbsent = hasMarks && subMarks.every(m => m.score === 'Ab');

      const rawScore = subMarks.reduce(
        (sum, m) => sum + (m.score === 'Ab' ? 0 : Number(m.score) || 0),
        0
      );
      const rawMax = subMarks.reduce((sum, m) => sum + (Number(m.maxScore) || 0), 0);
      const outOf30 = rawMax > 0 ? (rawScore / rawMax) * 30 : 0;
      const percentage = rawMax > 0 ? (rawScore / rawMax) * 100 : 0;

      if (hasMarks && rawMax > 0) {
        totalOutOf30 += outOf30;
        maxTotalOutOf30 += 30;
        totalRawScore += rawScore;
        totalRawMax += rawMax;
        subjectsWithMarksCount += 1;
      }

      subjectSummaries[sub] = {
        subject: sub,
        rawScore,
        rawMax,
        outOf30,
        percentage,
        hasMarks,
        allAbsent,
        hasAbsent,
        slots,
      };
    });

    const denominatorOut30 = subjectsWithMarksCount > 0 ? maxTotalOutOf30 : classSubjects.length * 30;
    const overallPct =
      maxTotalOutOf30 > 0 ? (totalOutOf30 / maxTotalOutOf30) * 100 : 0;
    const gradeLabel =
      subjectsWithMarksCount > 0 ? getGradeFromPercentage(overallPct).label : '-';

    return {
      student,
      subjectSummaries,
      totalOutOf30,
      maxTotalOutOf30: denominatorOut30,
      totalRawScore,
      totalRawMax,
      overallPct,
      gradeLabel,
    };
  });

  const subjectClassAverages: Record<string, number | null> = {};
  classSubjects.forEach(sub => {
    const valid = rows
      .map(r => r.subjectSummaries[sub])
      .filter(s => s && s.hasMarks && s.rawMax > 0);
    subjectClassAverages[sub] =
      valid.length > 0
        ? valid.reduce((acc, s) => acc + s.outOf30, 0) / valid.length
        : null;
  });

  const rowsWithMarks = rows.filter(r => r.totalRawMax > 0);
  const overallClassAvgPct =
    rowsWithMarks.length > 0
      ? rowsWithMarks.reduce((acc, r) => acc + r.overallPct, 0) / rowsWithMarks.length
      : null;

  // Determine active CCE slots per subject so every recorded CCE mark is displayed
  const subjectActiveSlots: Record<string, SubjectActiveSlot[]> = {};
  classSubjects.forEach(sub => {
    const activeSlots: SubjectActiveSlot[] = [];
    CCE_CONFIGS.forEach(cfg => {
      for (let t = 1; t <= cfg.maxTimes; t++) {
        const hasAnyDataForSlot = rows.some(
          r => Boolean(r.subjectSummaries[sub]?.slots[cfg.id]?.[t])
        );
        // Always include Time 1 for all 5 levels, and Time 2/3 when data exists
        if (t === 1 || hasAnyDataForSlot) {
          const label =
            cfg.id === 'CCE 1' || cfg.id === 'CCE 2'
              ? `${cfg.name} (T${t})`
              : cfg.name;
          activeSlots.push({ level: cfg.id, time: t, label });
        }
      }
    });
    subjectActiveSlots[sub] = activeSlots;
  });

  return {
    sortedStudents,
    classSubjects,
    rows,
    subjectClassAverages,
    overallClassAvgPct,
    subjectActiveSlots,
  };
}

function drawPageHeader(
  doc: jsPDF,
  settings: CampusSettings,
  title: string,
  subtitle: string,
  classLabel: string,
  periodLabel: string
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 10;

  // Dark header banner
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(marginX, 8, pageWidth - marginX * 2, 18, 'F');

  let textStartX = marginX + 4;

  // Safely embed data-URL logo if available
  if (settings.logoUrl && settings.logoUrl.startsWith('data:image/')) {
    try {
      const formatMatch = settings.logoUrl.match(/^data:image\/([a-zA-Z0-9+]+);/);
      const imgFormat = formatMatch ? formatMatch[1].toUpperCase().replace('JPEG', 'JPG') : 'PNG';
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(marginX + 3, 10, 14, 14, 1.5, 1.5, 'F');
      doc.addImage(settings.logoUrl, imgFormat, marginX + 3.5, 10.5, 13, 13);
      textStartX = marginX + 20;
    } catch {
      // Fallback gracefully if logo cannot be decoded
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text((settings.name || 'GRAND CAMPUS ASSURANCE').toUpperCase(), textStartX, 15.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(251, 191, 36); // amber-400
  doc.text(title.toUpperCase(), textStartX, 20.5);

  if (subtitle) {
    doc.setTextColor(203, 213, 225); // slate-300
    doc.setFontSize(7.5);
    doc.text(subtitle, textStartX, 24);
  }

  // Right-aligned metadata
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(classLabel, pageWidth - marginX - 4, 15.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(226, 232, 240);
  doc.text(periodLabel, pageWidth - marginX - 4, 21, { align: 'right' });

  return 30;
}

export function generateCCEMasterPdf({
  students,
  subjects,
  cceMarks,
  settings,
  classGrade,
  section,
  includeDetailedBreakdown = true,
}: CCEMasterGenerationParams): { doc: jsPDF; blob: Blob; fileName: string; data: CCEMasterComputedData } {
  const data = computeCCEMasterData({
    students,
    subjects,
    cceMarks,
    classGrade,
    section,
  });

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 10;
  const isAllClasses = !classGrade || classGrade === '__ALL__';
  const classLabel = isAllClasses
    ? 'Class: All Classes'
    : `Class: Grade ${classGrade}${section ? ` (Section ${section})` : ' (All Sections)'}`;
  const reportMonth = settings.reportMonth || settings.currentAssessmentMonth || 'All Terms';
  const academicYear = settings.academicYear || '2025-2026';
  const periodLabel = `Session: ${academicYear}  |  Period: ${reportMonth}  |  Students: ${data.rows.length}`;
  const generatedStamp = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  // ---------------------------------------------------------
  // PAGE 1: MASTER CCE SUMMARY SHEET (ALL SUBJECTS OUT OF 30)
  // ---------------------------------------------------------
  const startY = drawPageHeader(
    doc,
    settings,
    'Official All-CCE Marks Master Sheet',
    `Summary of Subject Marks (Converted Out of 30 & Raw Totals) — Generated ${generatedStamp}`,
    classLabel,
    periodLabel
  );

  const summaryHead = [
    '#',
    'Student Name & Adm No.',
    ...data.classSubjects.map(s => `${s}\n(Out of 30)`),
    'Total\n(CCE / Max)',
    'Overall %',
    'Grade',
  ];

  const summaryBody = data.rows.map((row, idx) => {
    const adm = row.student.admissionNumber ? `Adm: ${row.student.admissionNumber}` : 'Adm: N/A';
    const clsTag = isAllClasses && row.student.classGrade
      ? ` | G${row.student.classGrade}${row.student.section ? `-${row.student.section}` : ''}`
      : '';

    const subCells = data.classSubjects.map(sub => {
      const s = row.subjectSummaries[sub];
      if (!s || !s.hasMarks) return '-';
      if (s.allAbsent) return `Ab\n(0/${s.rawMax})`;
      return `${s.outOf30.toFixed(1)}\n(${s.rawScore}/${s.rawMax})`;
    });

    const totalStr =
      row.totalRawMax > 0
        ? `${row.totalOutOf30.toFixed(1)} / ${row.maxTotalOutOf30}\n(${row.totalRawScore}/${row.totalRawMax})`
        : '-';
    const pctStr = row.totalRawMax > 0 ? `${row.overallPct.toFixed(1)}%` : '-';

    return [
      String(idx + 1),
      `${row.student.name}\n${adm}${clsTag}`,
      ...subCells,
      totalStr,
      pctStr,
      row.gradeLabel,
    ];
  });

  const summaryFoot = [
    [
      '',
      'Class Average',
      ...data.classSubjects.map(sub => {
        const avg = data.subjectClassAverages[sub];
        return avg !== null ? avg.toFixed(1) : '-';
      }),
      '',
      data.overallClassAvgPct !== null ? `${data.overallClassAvgPct.toFixed(1)}%` : '-',
      '',
    ],
  ];

  const subjectCount = data.classSubjects.length;
  const compactFont = subjectCount > 9 ? 6.5 : subjectCount > 6 ? 7 : 7.5;

  autoTable(doc, {
    startY,
    head: [summaryHead],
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
      fillColor: [30, 41, 59], // slate-800
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: compactFont,
      halign: 'center',
    },
    footStyles: {
      fillColor: [241, 245, 249], // slate-100
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: compactFont,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 8, halign: 'center', fontStyle: 'bold' },
      1: { cellWidth: 42, halign: 'left', fontStyle: 'bold' },
      [2 + subjectCount]: { fontStyle: 'bold', fillColor: [239, 246, 255] },
      [3 + subjectCount]: { fontStyle: 'bold' },
      [4 + subjectCount]: { cellWidth: 22, fontStyle: 'bold' },
    },
  });

  // Signatures block below summary table
  const summaryEndY = ((doc as any).lastAutoTable?.finalY || startY + 30) + 12;
  const pageHeight = doc.internal.pageSize.getHeight();
  let sigY = summaryEndY;
  if (sigY > pageHeight - 18) {
    doc.addPage();
    sigY = 25;
  }

  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.3);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 41, 59);

  const sigPositions = [
    { x: 35, label: 'Class Teacher / Mentor' },
    { x: pageWidth / 2, label: 'OAA (Office of Academic Affairs)' },
    { x: pageWidth - 35, label: 'Principal / Head of Institution' },
  ];

  sigPositions.forEach(sig => {
    doc.line(sig.x - 25, sigY, sig.x + 25, sigY);
    doc.text(sig.label, sig.x, sigY + 4.5, { align: 'center' });
  });

  // ---------------------------------------------------------
  // DETAILED PAGES: ALL INDIVIDUAL CCE MARKS BY SUBJECT
  // ---------------------------------------------------------
  if (includeDetailedBreakdown && data.classSubjects.length > 0) {
    doc.addPage();
    let cursorY = drawPageHeader(
      doc,
      settings,
      'Complete Subject-Wise CCE Marks Register',
      'Detailed Scores Across CCE 1, CCE 2, CCE 3, CCE 4 & Mid Term',
      classLabel,
      periodLabel
    );

    data.classSubjects.forEach((subject, subIdx) => {
      const activeSlots = data.subjectActiveSlots[subject] || [];

      // Ensure enough room for title + header + a couple rows, else start clean page
      if (subIdx > 0 && cursorY > pageHeight - 55) {
        doc.addPage();
        cursorY = drawPageHeader(
          doc,
          settings,
          'Complete Subject-Wise CCE Marks Register',
          'Detailed Scores Across CCE 1, CCE 2, CCE 3, CCE 4 & Mid Term',
          classLabel,
          periodLabel
        );
      }

      // Subject section pill bar
      doc.setFillColor(239, 246, 255); // blue-50
      doc.setDrawColor(191, 219, 254); // blue-200
      doc.roundedRect(marginX, cursorY, pageWidth - marginX * 2, 7.5, 1, 1, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(30, 58, 138); // blue-900
      doc.text(`Subject: ${subject}`, marginX + 3, cursorY + 5);

      const enteredCount = data.rows.filter(r => r.subjectSummaries[subject]?.hasMarks).length;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text(
        `Marks Entered: ${enteredCount} / ${data.rows.length} Students`,
        pageWidth - marginX - 3,
        cursorY + 5,
        { align: 'right' }
      );

      cursorY += 9;

      const subHead = [
        '#',
        'Student Name & Adm No.',
        ...activeSlots.map(slot => slot.label),
        'Raw Total',
        'Out of 30',
        '%',
        'Grade',
      ];

      const subBody = data.rows.map((row, idx) => {
        const subSummary = row.subjectSummaries[subject];
        const adm = row.student.admissionNumber ? `Adm: ${row.student.admissionNumber}` : 'Adm: N/A';

        const slotCells = activeSlots.map(slot => {
          const mark = subSummary?.slots[slot.level]?.[slot.time];
          if (!mark) return '-';
          return mark.score === 'Ab'
            ? `Ab / ${mark.maxScore}`
            : `${mark.score} / ${mark.maxScore}`;
        });

        const rawStr =
          subSummary && subSummary.hasMarks
            ? `${subSummary.rawScore} / ${subSummary.rawMax}`
            : '-';
        const out30Str =
          subSummary && subSummary.rawMax > 0
            ? subSummary.allAbsent
              ? 'Ab'
              : subSummary.outOf30.toFixed(1)
            : '-';
        const pctStr =
          subSummary && subSummary.rawMax > 0
            ? `${subSummary.percentage.toFixed(1)}%`
            : '-';
        const gradeStr =
          subSummary && subSummary.rawMax > 0
            ? getGradeFromPercentage(subSummary.percentage).label
            : '-';

        return [
          String(idx + 1),
          `${row.student.name} (${adm})`,
          ...slotCells,
          rawStr,
          out30Str,
          pctStr,
          gradeStr,
        ];
      });

      autoTable(doc, {
        startY: cursorY,
        head: [subHead],
        body: subBody,
        margin: { left: marginX, right: marginX, bottom: 16 },
        theme: 'grid',
        styles: {
          fontSize: 7.5,
          cellPadding: 1.5,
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
          fontSize: 7.5,
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252],
        },
        columnStyles: {
          0: { cellWidth: 8, fontStyle: 'bold' },
          1: { cellWidth: 52, halign: 'left', fontStyle: 'bold' },
          [2 + activeSlots.length + 1]: { fontStyle: 'bold', fillColor: [239, 246, 255] },
        },
      });

      cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 20) + 8;
    });
  }

  // Page numbers footer on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${settings.name || 'Grand Campus Assurance'}  •  Official CCE Master Sheet`,
      marginX,
      pageHeight - 6
    );
    doc.text(
      `Page ${p} of ${totalPages}`,
      pageWidth - marginX,
      pageHeight - 6,
      { align: 'right' }
    );
  }

  const cleanGrade = isAllClasses ? 'All_Classes' : `Grade_${classGrade}`;
  const cleanSection = section ? `_Sec_${section}` : '';
  const fileName = `CCE_Master_Sheet_${cleanGrade}${cleanSection}.pdf`.replace(/[^a-zA-Z0-9._-]/g, '_');
  const blob = doc.output('blob');

  return { doc, blob, fileName, data };
}
