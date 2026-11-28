import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { PNG } from 'pngjs';
import JSZip from 'jszip';
import { createDatabase } from '../backend/database/db.ts';
import { LocalStorageService } from '../backend/core/storage.ts';
import { ExamRepository } from '../backend/services/examination/exam_repository.ts';
import {
  DocumentConversionService,
  DocumentValidationError,
} from '../backend/services/document_processing/conversion_service.ts';

function createSamplePngBuffer(width = 160, height = 100): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (width * y + x) << 2;
      const border = x < 4 || y < 4 || x > width - 5 || y > height - 5;
      png.data[idx] = border ? 30 : 235;
      png.data[idx + 1] = border ? 60 : 240;
      png.data[idx + 2] = border ? 90 : 245;
      png.data[idx + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

async function buildCefrMock22Pdf(): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const mapPng = await pdfDoc.embedPng(createSamplePngBuffer(220, 140));

  // Page 1: Title + Listening Part 1 & Part 2
  const p1 = pdfDoc.addPage([595, 842]);
  let y = 790;
  const writeLine = (page: typeof p1, text: string, x = 50, size = 11, isBold = false) => {
    page.drawText(text, {
      x,
      y,
      size,
      font: isBold ? boldFont : font,
      color: rgb(0.1, 0.1, 0.1),
    });
    y -= size + 7;
  };

  writeLine(p1, 'CEFR MOCK 22 EXAMINATION', 50, 18, true);
  y -= 6;
  writeLine(p1, 'LISTENING', 50, 15, true);
  writeLine(p1, 'Part 1', 50, 13, true);
  writeLine(p1, 'You will hear short recordings. Choose the correct letter, A, B, or C.', 50, 11);
  writeLine(p1, '1. Where did the woman leave her umbrella?', 50, 11);
  writeLine(p1, 'A. At the railway station', 65, 11);
  writeLine(p1, 'B. In the coffee shop', 65, 11);
  writeLine(p1, 'C. On the bus', 65, 11);
  writeLine(p1, '2. What time does the museum tour start?', 50, 11);
  writeLine(p1, 'A. 10:15', 65, 11);
  writeLine(p1, 'B. 10:45', 65, 11);
  writeLine(p1, 'C. 11:30', 65, 11);
  y -= 8;
  writeLine(p1, 'Part 2', 50, 13, true);
  writeLine(p1, 'Complete the notes below. Write ONE WORD AND/OR A NUMBER for each answer.', 50, 11);
  writeLine(p1, '3. Annual Science Fair takes place in the _______ Hall.', 50, 11);
  writeLine(p1, '4. Entry ticket price for students: _______ pounds.', 50, 11);

  // Page 2: Listening Part 3 (Matching) & Part 4 (Map Labeling with embedded image)
  const p2 = pdfDoc.addPage([595, 842]);
  y = 790;
  writeLine(p2, 'Part 3', 50, 13, true);
  writeLine(p2, 'Match each speaker with the statement A-E.', 50, 11);
  writeLine(p2, 'A. Prefers studying in the morning', 65, 11);
  writeLine(p2, 'B. Uses flashcards for vocabulary', 65, 11);
  writeLine(p2, 'C. Watches documentaries for listening practice', 65, 11);
  writeLine(p2, 'D. Practices speaking with a tutor', 65, 11);
  writeLine(p2, '5. Speaker 1', 50, 11);
  writeLine(p2, '6. Speaker 2', 50, 11);
  y -= 8;
  writeLine(p2, 'Part 4', 50, 13, true);
  writeLine(p2, 'Label the map below. Write the correct letter, A-F, next to questions 7-8.', 50, 11);
  p2.drawImage(mapPng, { x: 60, y: y - 145, width: 220, height: 140 });
  y -= 160;
  writeLine(p2, '7. Main Library', 50, 11);
  writeLine(p2, '8. Sports Pavilion', 50, 11);

  // Page 3: Reading Section (Passages + Single choice + TFNG + Gap-fill)
  const p3 = pdfDoc.addPage([595, 842]);
  y = 790;
  writeLine(p3, 'READING', 50, 15, true);
  writeLine(p3, 'Part 1', 50, 13, true);
  writeLine(p3, 'Read the text below and answer Questions 1-4.', 50, 11);
  writeLine(p3, 'Urban Rooftop Farming', 50, 12, true);
  writeLine(
    p3,
    'Over the past decade, urban rooftop gardens have transformed unused concrete roofs across major cities into productive green spaces that supply fresh vegetables to local neighborhoods while reducing building heat absorption during summer months.',
    50,
    10
  );
  // Draw wrapped paragraph lines separately so pdf-lib doesn't clip
  y += 17;
  p3.drawRectangle({ x: 45, y: y - 5, width: 500, height: 22, color: rgb(1, 1, 1) });
  writeLine(p3, 'Over the past decade, urban rooftop gardens have transformed unused concrete roofs across major cities', 50, 10);
  writeLine(p3, 'into productive green spaces that supply fresh vegetables to local neighborhoods and cool buildings.', 50, 10);
  y -= 6;
  writeLine(p3, '1. What is the main benefit of rooftop gardens mentioned in the text?', 50, 11);
  writeLine(p3, 'A. They replace all rural farms', 65, 11);
  writeLine(p3, 'B. They supply fresh vegetables and cool buildings', 65, 11);
  writeLine(p3, 'C. They increase concrete production', 65, 11);
  writeLine(p3, 'Part 2', 50, 13, true);
  writeLine(p3, 'Do the following statements agree with the passage? Choose TRUE, FALSE, or NOT GIVEN.', 50, 11);
  writeLine(p3, '2. Urban rooftop gardens have existed for over a century in every city.', 50, 11);
  writeLine(p3, '3. Rooftop gardens can reduce building heat during summer.', 50, 11);
  writeLine(p3, 'Part 3', 50, 13, true);
  writeLine(p3, 'Complete the summary. Write ONE WORD for the answer.', 50, 11);
  writeLine(p3, '4. Unused concrete roofs are turned into productive _______ spaces.', 50, 11);

  // Page 4: Two-column Answer Key at the end (Listening column on left, Reading column on right)
  const p4 = pdfDoc.addPage([595, 842]);
  y = 790;
  writeLine(p4, 'ANSWER KEY', 50, 16, true);
  const startY = y;
  const drawCol = (lines: string[], x: number) => {
    let cy = startY;
    for (const line of lines) {
      p4.drawText(line, { x, y: cy, size: 11, font, color: rgb(0.1, 0.1, 0.1) });
      cy -= 18;
    }
  };
  drawCol(
    [
      'LISTENING',
      '1. B',
      '2. A',
      '3. Central',
      '4. 12 / twelve',
      '5. C',
      '6. A',
      '7. D',
      '8. F',
    ],
    55
  );
  drawCol(['READING', '1. B', '2. FALSE', '3. TRUE', '4. green'], 310);

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

async function buildSecondExamDocx(): Promise<Buffer> {
  const zip = new JSZip();
  const diagramPng = createSamplePngBuffer(180, 110);

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/diagram1.png"/>
</Relationships>`
  );

  zip.file('word/media/diagram1.png', diagramPng);

  const p = (text: string, style?: string) => `
    <w:p>
      ${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}
      <w:r><w:t>${text}</w:t></w:r>
    </w:p>`;

  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
            xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
  <w:body>
    ${p('CEFR PRACTICE SET B2 — DOCX EDITION', 'Title')}
    ${p('LISTENING', 'Heading1')}
    ${p('Part 1', 'Heading2')}
    ${p('Choose TWO letters, A-E, for question 1.')}
    ${p('1. Which TWO facilities are closed on Sunday?')}
    ${p('A. Swimming pool')}
    ${p('B. Tennis court')}
    ${p('C. Cafeteria')}
    ${p('D. Library')}
    ${p('E. Gym')}
    ${p('READING', 'Heading1')}
    ${p('Part 1', 'Heading2')}
    ${p('Read the passage and answer the short-answer questions.')}
    ${p('Solar desalination plants use concentrated sunlight to evaporate seawater and collect purified freshwater for coastal towns without relying heavily on fossil fuels.')}
    <w:p>
      <w:r>
        <w:drawing>
          <wp:inline>
            <a:graphic>
              <a:graphicData>
                <a:blip r:embed="rIdImg1"/>
              </a:graphicData>
            </a:graphic>
          </wp:inline>
        </w:drawing>
      </w:r>
    </w:p>
    ${p('2. What energy source do solar desalination plants rely on?')}
    ${p('3. Which coastal need do they supply?')}
    ${p('ANSWER KEY', 'Heading1')}
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Listening</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Reading</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>1. A, D</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>2. sunlight</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t></w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>3. freshwater / fresh water</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`;

  zip.file('word/document.xml', docXml);
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('SAFFRON Document Conversion, Answer-Key Isolation, and Authoritative Scoring', () => {
  let tmpDir: string;
  let db: ReturnType<typeof createDatabase>;
  let storage: LocalStorageService;
  let repo: ExamRepository;
  let converter: DocumentConversionService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saffron-test-'));
    storage = new LocalStorageService({ rootDir: tmpDir });
    db = createDatabase(path.join(tmpDir, 'test.db'));
    repo = new ExamRepository(db, storage);
    converter = new DocumentConversionService(storage, repo);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('converts a real CEFR MOCK 22 PDF with separate Listening/Reading, map image, and 2-column answer keys', async () => {
    const pdfBuf = await buildCefrMock22Pdf();
    const preview = await converter.convertDocument('CEFR_MOCK_22.pdf', pdfBuf);

    expect(preview.title).toContain('CEFR MOCK 22');
    expect(preview.source_format).toBe('pdf');
    expect(preview.sections.map((s) => s.section_type)).toEqual(['listening', 'reading']);

    const listening = preview.sections.find((s) => s.section_type === 'listening')!;
    const reading = preview.sections.find((s) => s.section_type === 'reading')!;

    expect(listening.parts).toHaveLength(4);
    expect(listening.parts[0].title).toMatch(/Part 1/i);
    expect(listening.parts[1].questions[0].question_type).toBe('gap_fill');
    expect(listening.parts[2].questions[0].question_type).toBe('matching');
    expect(listening.parts[3].questions[0].question_type).toBe('map_labeling');
    expect(listening.parts[3].assets.length).toBeGreaterThanOrEqual(1);

    expect(reading.parts).toHaveLength(3);
    expect(reading.parts[0].passage_content).toContain('urban rooftop gardens');
    expect(reading.parts[0].questions[0].question_type).toBe('single_choice');
    expect(reading.parts[1].questions[0].options.map((o) => o.id)).toEqual([
      'TRUE',
      'FALSE',
      'NOT GIVEN',
    ]);
    expect(reading.parts[2].questions[0].question_type).toBe('gap_fill');

    // Verify Answer Keys are extracted separately for Listening (1-8) and Reading (1-4)
    const lKeys = preview.answer_keys.filter((k) => k.section_type === 'listening');
    const rKeys = preview.answer_keys.filter((k) => k.section_type === 'reading');
    expect(lKeys).toHaveLength(8);
    expect(rKeys).toHaveLength(4);

    const lQ4 = lKeys.find((k) => k.question_number === 4)!;
    expect(lQ4.correct_answer).toBe('12');
    expect(lQ4.accepted_alternatives).toContain('twelve');

    const rQ2 = rKeys.find((k) => k.question_number === 2)!;
    expect(rQ2.correct_answer).toBe('FALSE');

    // Verify warnings report missing audio (since PDF has no embedded audio)
    expect(preview.warnings.some((w) => w.code === 'missing_audio')).toBe(true);

    // Approve & verify candidate-facing payload NEVER contains answer keys
    repo.approveExamination(preview.id);
    const candidateExam = repo.getCandidateExamination(preview.id)!;
    expect(JSON.stringify(candidateExam)).not.toContain('correct_answer');
    expect(JSON.stringify(candidateExam)).not.toContain('answer_keys');

    // Start Full Mock attempt & verify attempt state has no answer keys
    const attempt = repo.startAttempt(preview.id, 'full_mock');
    expect(JSON.stringify(attempt)).not.toContain('correct_answer');
    expect(attempt.mode).toBe('full_mock');

    // Save responses (testing case/whitespace normalization and accepted alternative 'twelve')
    const lQs = listening.parts.flatMap((p) => p.questions);
    const rQs = reading.parts.flatMap((p) => p.questions);

    repo.saveResponse(attempt.id, lQs[0].id, 'B', false); // correct
    repo.saveResponse(attempt.id, lQs[1].id, 'C', false); // incorrect (key A)
    repo.saveResponse(attempt.id, lQs[2].id, '  central ', false); // correct (case + trim)
    repo.saveResponse(attempt.id, lQs[3].id, 'twelve', false); // correct (alternative)
    // lQs[4..7] left unanswered (4 unanswered)

    repo.saveResponse(attempt.id, rQs[0].id, 'B', false); // correct
    repo.saveResponse(attempt.id, rQs[1].id, 'FALSE', false); // correct
    repo.saveResponse(attempt.id, rQs[2].id, 'TRUE', false); // incorrect? wait key is TRUE -> correct!
    repo.saveResponse(attempt.id, rQs[3].id, 'GREEN.', false); // correct (case + punctuation stripped)

    // Cannot view result before submission
    expect(repo.getResult(attempt.id)).toBeNull();

    const result = repo.submitAttempt(attempt.id);
    expect(result.listening_score).toBe(3);
    expect(result.listening_total).toBe(8);
    expect(result.reading_score).toBe(4);
    expect(result.reading_total).toBe(4);
    expect(result.overall_raw_score).toBe(7);
    expect(result.overall_total).toBe(12);
    expect(result.correct_count).toBe(7);
    expect(result.incorrect_count).toBe(1);
    expect(result.unanswered_count).toBe(4);
  });

  it('converts a distinct second DOCX exam with table answer keys, embedded diagram, and multiple_choice scoring', async () => {
    const docxBuf = await buildSecondExamDocx();
    const preview = await converter.convertDocument('Practice_Set_B2.docx', docxBuf);

    expect(preview.source_format).toBe('docx');
    expect(preview.sections.map((s) => s.section_type)).toEqual(['listening', 'reading']);

    const lPart1 = preview.sections[0].parts[0];
    expect(lPart1.questions[0].question_type).toBe('multiple_choice');
    expect(lPart1.questions[0].options).toHaveLength(5);

    const rPart1 = preview.sections[1].parts[0];
    expect(rPart1.passage_content).toContain('Solar desalination plants');
    expect(rPart1.assets).toHaveLength(1);
    expect(rPart1.questions).toHaveLength(2);

    const lKey1 = preview.answer_keys.find((k) => k.section_type === 'listening' && k.question_number === 1)!;
    expect(lKey1.correct_answer).toEqual(['A', 'D']);

    const rKey3 = preview.answer_keys.find((k) => k.section_type === 'reading' && k.question_number === 3)!;
    expect(rKey3.correct_answer).toBe('freshwater');
    expect(rKey3.accepted_alternatives).toContain('fresh water');

    repo.approveExamination(preview.id);
    const attempt = repo.startAttempt(preview.id, 'full_mock');
    repo.saveResponse(attempt.id, lPart1.questions[0].id, ['D', 'A'], false); // order-independent set match
    repo.saveResponse(attempt.id, rPart1.questions[0].id, 'sunlight', false);
    repo.saveResponse(attempt.id, rPart1.questions[1].id, 'fresh water', false);

    const result = repo.submitAttempt(attempt.id);
    expect(result.overall_raw_score).toBe(3);
    expect(result.overall_total).toBe(3);
  });

  it('rejects unsupported extensions, spoofed file headers, and path traversal attempts', async () => {
    await expect(
      converter.convertDocument('fake.txt', Buffer.from('hello world'))
    ).rejects.toThrow(DocumentValidationError);

    await expect(
      converter.convertDocument('spoof.pdf', Buffer.from('NOT_A_PDF_HEADER'))
    ).rejects.toThrow(DocumentValidationError);

    expect(() => storage.getAssetPath('../../etc/passwd')).toThrow(/path traversal/i);
  });
});
