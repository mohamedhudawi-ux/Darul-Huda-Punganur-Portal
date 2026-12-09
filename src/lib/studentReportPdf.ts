import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  Assessment,
  CampusSettings,
  CCEMark,
  Question,
  SkillClubMark,
  StudentTask,
  TaskTemplate,
  User,
  getGradeFromPercentage,
} from '../types';
import { matchesMonth } from './utils';

export interface StudentReportPdfParams {
  student: User;
  users: User[];
  questions: Question[];
  assessments: Assessment[];
  cceMarks: CCEMark[];
  skillClubMarks: SkillClubMark[];
  studentTasks: StudentTask[];
  taskTemplates: TaskTemplate[];
  settings: CampusSettings;
}

export function generateStudentReportPdf({
  student,
  users,
  questions,
  assessments,
  cceMarks,
  skillClubMarks,
  studentTasks,
  taskTemplates,
  settings,
}: StudentReportPdfParams): { doc: jsPDF; blob: Blob; fileName: string } {
  const mentor = users.find(u => u.id === student.mentorId);
  const showTotalMarks = !!settings.isTotalReportGenerated;
  const month = settings.reportMonth || settings.currentAssessmentMonth || 'August';

  let studentMarks = cceMarks.filter(m => m.studentId === student.id);
  if (!showTotalMarks) {
    const monthMatched = studentMarks.filter(m => matchesMonth(m.month, month));
    if (monthMatched.length > 0) {
      studentMarks = studentMarks.filter(m => !m.month || matchesMonth(m.month, month));
    }
  }

  const subjects = Array.from(new Set(studentMarks.map(m => m.subject))).sort((a, b) =>
    a.localeCompare(b)
  );

  const aggregatedMarks = subjects.map(subject => {
    const marks = studentMarks.filter(m => m.subject === subject);
    const hasAbsent = marks.some(m => m.score === 'Ab');
    const allAbsent = marks.every(m => m.score === 'Ab');
    const totalScore = marks.reduce(
      (sum, m) => sum + (m.score === 'Ab' ? 0 : Number(m.score) || 0),
      0
    );
    const totalMax = marks.reduce((sum, m) => sum + (Number(m.maxScore) || 0), 0);
    const outOf30 = totalMax > 0 ? (totalScore / totalMax) * 30 : 0;
    const percentage = totalMax > 0 ? (totalScore / totalMax) * 100 : 0;
    const breakdown = marks
      .map(m => `${m.cceLevel}: ${m.score === 'Ab' ? 'Ab' : m.score}/${m.maxScore}`)
      .join(', ');
    return {
      subject,
      outOf30,
      percentage,
      totalScore,
      totalMax,
      hasAbsent,
      allAbsent,
      breakdown,
    };
  });

  const academicTotalScore = aggregatedMarks.reduce((sum, m) => sum + m.totalScore, 0);
  const academicTotalMax = aggregatedMarks.reduce((sum, m) => sum + m.totalMax, 0);
  const academicTotalCCE = aggregatedMarks.reduce((sum, m) => sum + m.outOf30, 0);
  const academicMaxCCE = aggregatedMarks.length * 30;
  const academicTotalPct = academicMaxCCE > 0 ? (academicTotalCCE / academicMaxCCE) * 100 : 0;
  const overallAcademicGrade =
    aggregatedMarks.length > 0 ? getGradeFromPercentage(academicTotalPct) : null;

  // Wellbeing / Character Parameters
  const wellbeingList: { category: string; field: string; score: number | null; gradeLabel: string }[] = [];
  (settings.assessmentCategories || []).forEach(category => {
    const categoryFields = (settings.categoryFields || {})[category] || [];
    categoryFields.forEach(field => {
      const normalizedField = (field || '').trim().toLowerCase();
      const fieldQuestionIds = questions
        .filter(
          q =>
            q.category === category &&
            (q.field || '').trim().toLowerCase() === normalizedField
        )
        .map(q => q.id);

      if (fieldQuestionIds.length === 0) return;

      const categoryAssessments = assessments.filter(
        a =>
          a.studentId === student.id &&
          a.category === category &&
          matchesMonth(a.month, month)
      );

      const latestScores: Record<string, number> = {};
      categoryAssessments
        .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
        .forEach(a => {
          Object.entries(a.scores || {}).forEach(([qId, score]) => {
            if (score !== undefined) latestScores[qId] = Number(score);
          });
        });

      const scoresInField = fieldQuestionIds
        .map(id => latestScores[id])
        .filter(s => s !== undefined);
      const fieldAvg =
        scoresInField.length > 0
          ? scoresInField.reduce((a, b) => a + b, 0) / scoresInField.length
          : null;
      const grade = fieldAvg !== null ? getGradeFromPercentage(fieldAvg) : null;

      wellbeingList.push({
        category: category.replace(' Wellbeing', '').replace('Wellbeing', ''),
        field,
        score: fieldAvg,
        gradeLabel: grade ? grade.label : 'Pending',
      });
    });
  });

  const validWellbeingScores = wellbeingList
    .filter(item => item.score !== null)
    .map(item => item.score as number);
  const wellbeingAvg =
    validWellbeingScores.length > 0
      ? validWellbeingScores.reduce((a, b) => a + b, 0) / validWellbeingScores.length
      : null;
  const overallWellbeingGrade =
    wellbeingAvg !== null ? getGradeFromPercentage(wellbeingAvg) : null;

  const allHolisticPct: number[] = [];
  if (aggregatedMarks.length > 0) allHolisticPct.push(academicTotalPct);
  if (wellbeingAvg !== null) allHolisticPct.push(wellbeingAvg);
  const holisticOverallAvg =
    allHolisticPct.length > 0
      ? allHolisticPct.reduce((a, b) => a + b, 0) / allHolisticPct.length
      : null;
  const holisticOverallGrade =
    holisticOverallAvg !== null ? getGradeFromPercentage(holisticOverallAvg) : null;

  const studentClubMarks = skillClubMarks.filter(
    m => m.studentId === student.id && (showTotalMarks ? true : matchesMonth(m.month, month))
  );
  const totalClubScore = studentClubMarks.reduce(
    (s, m) => s + (m.score === 'Ab' ? 0 : Number(m.score) || 0),
    0
  );

  const studentCompletedTasks = studentTasks.filter(
    t => t.studentId === student.id && t.completed && (showTotalMarks ? true : matchesMonth(t.month, month))
  );

  // Build A4 Portrait PDF
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(marginX, 10, pageWidth - marginX * 2, 22, 'F');

  let textX = marginX + 5;
  if (settings.logoUrl && settings.logoUrl.startsWith('data:image/')) {
    try {
      const formatMatch = settings.logoUrl.match(/^data:image\/([a-zA-Z0-9+]+);/);
      const imgFormat = formatMatch
        ? formatMatch[1].toUpperCase().replace('JPEG', 'JPG')
        : 'PNG';
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(marginX + 4, 13, 16, 16, 2, 2, 'F');
      doc.addImage(settings.logoUrl, imgFormat, marginX + 4.5, 13.5, 15, 15);
      textX = marginX + 24;
    } catch {
      // ignore invalid image
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text((settings.name || 'GRAND CAMPUS ASSURANCE').toUpperCase(), textX, 18.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(251, 191, 36);
  doc.text('OFFICIAL ACADEMIC & CHARACTER PROGRESS TRANSCRIPT', textX, 24);

  doc.setTextColor(203, 213, 225);
  doc.setFontSize(7.5);
  doc.text(
    `${settings.academicYear || 'Academic Year'}  |  ${settings.currentSemester || 'Semester'}  |  ${
      showTotalMarks ? 'Annual Cumulative' : `Cycle: ${month}`
    }`,
    textX,
    29
  );

  // Student Info Card
  let cursorY = 36;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(marginX, cursorY, pageWidth - marginX * 2, 16, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(student.name || 'Student', marginX + 4, cursorY + 6.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Class ${student.classGrade || '-'}  •  Section ${student.section || '-'}  •  Admission ID: ${
      student.admissionNumber || student.id.slice(0, 6).toUpperCase()
    }`,
    marginX + 4,
    cursorY + 12.5
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(30, 64, 175);
  doc.text(
    `Mentor: ${mentor?.name || 'Assigned Mentor'}`,
    pageWidth - marginX - 4,
    cursorY + 6.5,
    { align: 'right' }
  );

  // Summary Boxes
  cursorY += 20;
  const boxW = (pageWidth - marginX * 2 - 6) / 3;
  const summaryBoxes = [
    {
      title: 'ACADEMIC (CCE)',
      val:
        aggregatedMarks.length > 0
          ? `${academicTotalCCE.toFixed(1)} / ${academicMaxCCE} (${academicTotalPct.toFixed(0)}%)`
          : 'No Records',
      badge: overallAcademicGrade?.label || 'Pending',
      bg: [239, 246, 255] as [number, number, number],
      fg: [30, 58, 138] as [number, number, number],
    },
    {
      title: 'CONDUCT & WELLBEING',
      val: wellbeingAvg !== null ? `${wellbeingAvg.toFixed(0)}% Index` : 'Pending Evaluation',
      badge: overallWellbeingGrade?.label || 'In Progress',
      bg: [236, 253, 245] as [number, number, number],
      fg: [6, 95, 70] as [number, number, number],
    },
    {
      title: 'HOLISTIC INDEX',
      val:
        holisticOverallAvg !== null
          ? `${holisticOverallAvg.toFixed(0)}% Overall`
          : 'In Progress',
      badge: holisticOverallGrade ? `Grade ${holisticOverallGrade.label}` : 'Pending',
      bg: [238, 242, 255] as [number, number, number],
      fg: [49, 46, 129] as [number, number, number],
    },
  ];

  summaryBoxes.forEach((box, idx) => {
    const bx = marginX + idx * (boxW + 3);
    doc.setFillColor(box.bg[0], box.bg[1], box.bg[2]);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(bx, cursorY, boxW, 15, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(box.title, bx + 3, cursorY + 4.5);

    doc.setFontSize(9);
    doc.setTextColor(box.fg[0], box.fg[1], box.fg[2]);
    doc.text(box.val, bx + 3, cursorY + 9.5);

    doc.setFontSize(7.5);
    doc.text(box.badge, bx + 3, cursorY + 13.5);
  });

  cursorY += 19;

  // Academic Performance Table (CCE Marks + Breakdown)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('A. Academic Performance (CCE Marks)', marginX, cursorY);
  cursorY += 2.5;

  const academicBody =
    aggregatedMarks.length > 0
      ? aggregatedMarks.map(m => [
          m.subject,
          m.breakdown || '-',
          m.allAbsent
            ? 'Ab'
            : `${m.totalScore}/${m.totalMax}${m.hasAbsent ? ' (Ab)' : ''}`,
          m.allAbsent ? '0.0' : m.outOf30.toFixed(1),
          getGradeFromPercentage(m.percentage).label,
        ])
      : [['No CCE marks recorded for this period', '-', '-', '-', '-']];

  const academicFoot =
    aggregatedMarks.length > 0
      ? [
          [
            'Academic Aggregate',
            '',
            `${academicTotalScore}/${academicTotalMax}`,
            `${academicTotalCCE.toFixed(1)}/${academicMaxCCE}`,
            overallAcademicGrade?.label || '-',
          ],
        ]
      : undefined;

  autoTable(doc, {
    startY: cursorY,
    head: [['Subject', 'CCE Breakdown', 'Raw Score', 'CCE (30)', 'Grade']],
    body: academicBody,
    foot: academicFoot,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      fontSize: 8,
      cellPadding: 2,
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      textColor: [15, 23, 42],
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
    },
    footStyles: {
      fillColor: [239, 246, 255],
      textColor: [30, 58, 138],
      fontStyle: 'bold',
    },
    columnStyles: {
      0: { cellWidth: 34, fontStyle: 'bold' },
      1: { cellWidth: 68 },
      2: { halign: 'right', cellWidth: 26 },
      3: { halign: 'right', cellWidth: 24, fontStyle: 'bold' },
      4: { halign: 'right', cellWidth: 34, fontStyle: 'bold' },
    },
  });

  cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 20) + 7;

  // Wellbeing & Conduct Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('B. Wellbeing & Conduct Evaluation', marginX, cursorY);
  cursorY += 2.5;

  const wellbeingBody =
    wellbeingList.length > 0
      ? wellbeingList.map(item => [item.category, item.field, item.gradeLabel])
      : [['-', 'No character assessment parameters configured', '-']];

  autoTable(doc, {
    startY: cursorY,
    head: [['Category', 'Evaluated Parameter', 'Rating / Grade']],
    body: wellbeingBody,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      fontSize: 8,
      cellPadding: 2,
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      textColor: [15, 23, 42],
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
    },
    columnStyles: {
      0: { cellWidth: 42, fontStyle: 'bold' },
      2: { halign: 'right', cellWidth: 44, fontStyle: 'bold' },
    },
  });

  cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 20) + 7;

  // Completed Tasks & Skill Clubs
  const tasksSummary =
    studentCompletedTasks.length > 0
      ? studentCompletedTasks
          .map(t => {
            const title =
              t.customTitle ||
              taskTemplates.find(tmpl => tmpl.id === t.templateId)?.title ||
              'Growth Task';
            return t.quantity ? `${title} (${t.quantity})` : title;
          })
          .join('  •  ')
      : 'No monthly tasks logged';

  autoTable(doc, {
    startY: cursorY,
    head: [['Monthly Growth: Completed Tasks', 'Extra-Curricular: Skill Clubs']],
    body: [
      [
        tasksSummary,
        studentClubMarks.length > 0
          ? `${totalClubScore} pts earned`
          : 'No skill club points recorded',
      ],
    ],
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      fontSize: 8,
      cellPadding: 2.5,
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      textColor: [15, 23, 42],
    },
    headStyles: {
      fillColor: [51, 65, 85],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
    },
    columnStyles: {
      1: { cellWidth: 55, fontStyle: 'bold' },
    },
  });

  cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 15) + 6;

  if (cursorY > pageHeight - 36) {
    doc.addPage();
    cursorY = 20;
  }

  // Evaluation Key & Disclaimer
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(51, 65, 85);
  doc.text(
    'Evaluation Key:  O (90-100% Outstanding)  •  A+ (80-89% Excellent)  •  A (70-79% Very Good)  •  B+ (60-69% Good)  •  B (50-59% Satisfactory)  •  C (<50% Needs Focus)',
    marginX,
    cursorY
  );
  cursorY += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text(
    "Disclaimer: The result published online is provisional and cannot be used for any official external purpose.",
    marginX,
    cursorY
  );

  // Signatures
  const sigY = Math.max(cursorY + 18, pageHeight - 28);
  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.3);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);

  const cols = [
    { x: marginX + 26, title: 'Assigned Mentor', sub: mentor?.name || 'Class Mentor' },
    { x: pageWidth / 2, title: 'Parent / Guardian', sub: 'Signature & Date' },
    { x: pageWidth - marginX - 26, title: 'Office of Academic Affairs', sub: 'Institutional Seal' },
  ];

  cols.forEach(c => {
    doc.line(c.x - 22, sigY, c.x + 22, sigY);
    doc.text(c.title, c.x, sigY + 4.5, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(c.sub, c.x, sigY + 8.5, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
  });

  // Footer
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `${settings.name || 'Grand Campus Assurance'}  •  Verified ID: ${student.id.slice(0, 10).toUpperCase()}  •  Generated: ${new Date().toLocaleDateString()}`,
    marginX,
    pageHeight - 7
  );

  const safeName = (student.name || 'Student').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `Report_Card_${safeName}_${month}.pdf`;
  const blob = doc.output('blob');

  return { doc, blob, fileName };
}
