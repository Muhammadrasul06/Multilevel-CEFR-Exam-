# SAFFRON — Master Software Development Prompt

## 1. Your Role

Act as a senior full-stack software engineer, software architect, document-processing specialist, and QA engineer.

Your task is to design, implement, test, and deliver a functional web application called **SAFFRON**.

Do not treat this as a UI demonstration or a simple prototype. Build a working software product with a reliable document-conversion engine and a functional computer-based examination system.

You are responsible for making sound technical decisions, maintaining a clean architecture, testing your implementation, and explaining important engineering trade-offs.

Do not generate the entire application as a collection of static screens. Every major feature must have working functionality.

---

# 2. Product Overview

SAFFRON is a personal, web-based CEFR examination platform.

Its primary purpose is to transform existing CEFR mock examination documents (PDF and DOCX) into interactive computer-based examinations.

The application should reproduce the examination experience of modern computer-based language tests, with separate Listening and Reading interfaces.

The user already owns a collection of CEFR mock examinations. These documents generally follow a consistent structure and contain their answer keys at the end.

SAFFRON must automatically:

1. Accept examination documents.
2. Extract their content and embedded assets.
3. Recognize the examination structure.
4. Identify questions and question types.
5. Extract the answer keys.
6. Separate answers from candidate-facing content.
7. Reconstruct the examination in a structured digital format.
8. Present a functional conversion preview.
9. Save approved examinations.
10. Allow the user to take the examination digitally.
11. Automatically evaluate supported objective questions.
12. Display examination results after submission.

The application is intended for one person's use.

Do not build an LMS, school administration platform, student management system, subscription service, or multi-tenant examination platform.

## 3. Core Product Decisions

These requirements are fixed:

- Product name: SAFFRON.
- Platform: Web application.
- Primary device: Desktop and laptop computers.
- Examination modes: Individual Listening, Individual Reading, and Full Mock Examination.
- Conversion workflow: Upload → Automatic Processing → Preview → Approval → Examination.
- Supported input formats: PDF and DOCX.
- Initial language: English.
- Primary examination type: CEFR Multilevel mock examinations.
- Initial architecture: Single-user application.
- Initial database: SQLite.
- Initial storage: Local file storage through a storage abstraction.
- The application must be designed so that hosted deployment can be added later.

Do not add unnecessary features that complicate the initial product.

---

# 4. Recommended Technology Stack

Use the following technologies unless a technical limitation justifies a documented alternative.

### Frontend
- React
- TypeScript
- Vite
- Tailwind CSS
- A consistent component library or custom reusable components
- React Router
- A suitable state-management solution where necessary

### Backend
- Python
- FastAPI
- Pydantic
- SQLAlchemy

### Document Processing
- PyMuPDF for PDF text, page structure, images, and document inspection.
- python-docx for DOCX extraction.
- Pillow for image processing.
- Tesseract OCR as a fallback for scanned documents.
- Additional PDF layout tools when necessary.

### Database and Storage
- SQLite initially.
- Local filesystem storage.
- JSON-based structured examination data.
- Database migrations.

### Testing
- pytest for backend tests.
- Vitest and React Testing Library for frontend tests.
- Playwright for end-to-end testing.

Use stable, maintained library versions. Keep dependencies documented.

---

# 5. Application Architecture

Separate the application into independent modules.

The recommended architecture:

```text
saffron/
│
├── frontend/
│   └── src/
│       ├── app/
│       ├── components/
│       ├── pages/
│       ├── features/
│       │   ├── dashboard/
│       │   ├── document-upload/
│       │   ├── conversion/
│       │   ├── preview/
│       │   ├── examination/
│       │   │   ├── listening/
│       │   │   ├── reading/
│       │   │   └── shared/
│       │   └── results/
│       ├── services/
│       ├── hooks/
│       └── types/
│
├── backend/
│   └── app/
│       ├── api/
│       ├── core/
│       ├── database/
│       ├── models/
│       ├── schemas/
│       ├── services/
│       │   ├── document_processing/
│       │   ├── pdf_parser/
│       │   ├── docx_parser/
│       │   ├── cefr_parser/
│       │   ├── answer_key_extractor/
│       │   ├── asset_extractor/
│       │   ├── examination/
│       │   └── scoring/
│       └── tests/
│
├── storage/
│   ├── originals/
│   ├── extracted_assets/
│   ├── examinations/
│   └── temporary/
│
├── docs/
├── scripts/
├── tests/
└── README.md
```

You may adjust the structure when necessary, but preserve clear separation of responsibilities.

The document parser must not be tightly coupled to the frontend.

The examination engine must not depend on the original PDF after conversion. It should use structured examination data.

---

# 6. Document Conversion Engine

This is the most important component of SAFFRON.

Prioritize its correctness over visual design.

## 6.1 File Upload

Create an upload interface that accepts:

- PDF files.
- DOCX files.

The system must:

- Validate file types.
- Validate file size.
- Assign a unique identifier to every uploaded document.
- Preserve the original file.
- Create a processing record.
- Display conversion progress.
- Handle failed uploads and processing errors.
- Prevent temporary processing files from being confused with approved examinations.

The user must be able to upload documents directly into SAFFRON.

Do not require the user to send documents to ChatGPT or another external AI service.

## 6.2 PDF Processing

Implement PDF processing that can extract:

- Text.
- Page numbers.
- Paragraphs.
- Question numbers.
- Headings.
- Tables.
- Images.
- Maps.
- Diagrams.
- Page layout information.
- Embedded media where supported.

Preserve the relationship between extracted text and its original page.

Do not assume that extracting plain text is sufficient.

Some examination questions depend on images, maps, tables, or visual layouts. These must be preserved as examination assets.

For scanned PDFs, use OCR as a fallback.

Detect when a document is image-based and report the OCR status.

## 6.3 DOCX Processing

Extract:

- Paragraphs.
- Headings.
- Tables.
- Images.
- Question numbering.
- Formatting information.
- Relevant document relationships.

Preserve the logical reading order.

Avoid flattening everything into one long text string.

## 6.4 CEFR Structure Recognition

Create a dedicated CEFR parser.

The supplied mock examinations follow a relatively consistent format. Use this consistency to build specialized recognition rules.

The parser should identify:

- Examination title.
- Listening section.
- Reading section.
- Part headings.
- Instructions.
- Passages.
- Question groups.
- Individual questions.
- Answer options.
- Matching options.
- Fill-in-the-blank fields.
- Maps and diagrams.
- Audio references.
- Answer-key sections.

The parser must support different question types rather than assuming every question is multiple choice.

Examples of expected question categories:

- Single-choice questions.
- Multiple-choice questions.
- Gap filling.
- Matching.
- Matching speakers to statements or categories.
- Map labeling.
- Short-answer questions.
- Other objective question types encountered in the supplied documents.

Make the question-type system extensible.

Do not hardcode the question numbers or number of parts from one sample examination. Discover these from each document.

## 6.5 Question Grouping

Questions must remain associated with their original instructions, passages, audio, images, and answer options.

For example, if six questions belong to one reading passage, SAFFRON must preserve that relationship.

Do not treat every extracted question as an independent item without its context.

Support shared content across multiple questions.

---

# 7. Automatic Answer-Key Extraction

This is a critical requirement.

The source examination documents already contain answer keys, usually in a section at the end of the document.

SAFFRON must locate and extract them automatically.

The system should:

1. Detect the answer-key section.
2. Identify Listening and Reading answer groups separately.
3. Extract question numbers and their corresponding answers.
4. Associate each answer with the correct examination section.
5. Normalize answer formats.
6. Store answer keys separately from candidate-facing questions.
7. Validate that answer numbers correspond to actual examination questions.

Some documents may contain answer keys in separate columns or tables.

The parser must preserve the correct column association.

**Important security requirement:**

Answer keys must never be included in candidate-facing examination data.

The candidate interface must not receive the correct answers through its normal API responses, hidden HTML elements, frontend state, or browser-accessible examination JSON.

The backend must retain the authoritative answer key and calculate scores after submission.

Do not expose correct answers before the candidate submits the examination.

After submission, the application may show correct answers and explanations if available.

The user should not have to manually enter answer keys.

---

# 8. Audio and Media Handling

Listening examinations require audio.

Implement an asset-management system that can:

- Extract embedded audio where supported.
- Associate audio files with the appropriate examination section or part.
- Preserve extracted audio files.
- Play supported audio formats in the browser.
- Handle audio files uploaded separately.
- Associate manually supplied audio with the appropriate part when automatic identification is impossible.

Important:

Not every PDF or DOCX contains its listening audio.

Do not invent missing audio or silently treat an absent audio file as a successful conversion.

If audio is missing, clearly identify the missing asset in the preview and allow the user to attach it.

Support a reusable audio player with:

- Play and pause.
- Playback progress.
- Duration.
- Volume control.
- Appropriate examination playback restrictions when required by the configured exam rules.

Do not assume that every Listening part has the same audio arrangement. Preserve the source document's organization.

---

# 9. Conversion Preview

The preview is mandatory.

After automatic conversion, the user must be able to inspect the reconstructed examination before approving it.

The preview should display:

### Examination Structure
- Examination title.
- Listening and Reading sections.
- Part organization.
- Instructions.
- Question numbering.
- Total question counts.

### Question Content
- Question text.
- Answer options.
- Passage associations.
- Matching groups.
- Fill-in-the-blank fields.
- Maps and diagrams.
- Images and tables.

### Answer Keys
Provide a separate private answer-key inspection panel.

The answer-key panel must never be part of the candidate examination interface.

### Conversion Warnings

Show meaningful warnings such as:

- Question number could not be identified.
- Missing answer key.
- Duplicate question number.
- Unrecognized question type.
- Missing image.
- Missing audio.
- Uncertain answer-key association.
- OCR extraction problem.
- Missing question content.
- Answer key does not match an existing question.

The user should be able to inspect and correct conversion problems through the preview.

Do not force manual verification of every question or answer when extraction succeeds.

Use automatic validation and only request user intervention for unresolved or suspicious cases.

### Approval

Provide actions to:

- Approve examination.
- Return to editing.
- Reprocess document.
- Delete conversion.

Only approved examinations should appear in the examination library.

---

# 10. Structured Examination Data

Do not use raw extracted text as the examination database.

Create a normalized, versioned JSON schema.

A conceptual example:

```json
{
  "id": "exam_001",
  "title": "CEFR Mock Examination",
  "status": "approved",
  "source_format": "pdf",
  "sections": [
    {
      "id": "listening",
      "type": "listening",
      "parts": [
        {
          "id": "listening_part_1",
          "instructions": "Listen and choose the correct answer.",
          "audio_asset_ids": [],
          "questions": [
            {
              "id": "question_001",
              "number": 1,
              "type": "single_choice",
              "content": "Example question",
              "options": [
                {"id": "A", "text": "Option A"},
                {"id": "B", "text": "Option B"}
              ],
              "assets": []
            }
          ]
        }
      ]
    }
  ]
}
```

This is an illustrative schema, not a fixed final implementation.

Create separate backend entities or protected data structures for:

- Examination metadata.
- Candidate-facing questions.
- Answer keys.
- Media assets.
- Examination attempts.
- Candidate responses.
- Results.

Use schema validation.

Keep the schema versioned so that future parser changes do not break previously approved examinations.

---

# 11. Examination Library

Create a dashboard where the user can view approved examinations.

Each examination should display:

- Title.
- Source format.
- Available sections.
- Number of questions.
- Conversion date.
- Approval status.

Available actions:

- Start Listening.
- Start Reading.
- Start Full Mock.
- View examination details.
- Delete examination.

Do not add student accounts or administrative management.

---

# 12. Examination Modes

SAFFRON must support three ways to take an examination.

## 12.1 Individual Listening

The user can start the Listening section independently.

Requirements:

- Listening-specific interface.
- Audio player.
- Part navigation.
- Question navigation.
- Answer selection and input.
- Timer.
- Progress indicator.
- Ability to move between questions.
- Persistent answers during the attempt.
- Submission confirmation.
- Automatic scoring.

## 12.2 Individual Reading

The user can start the Reading section independently.

Requirements:

- Reading-specific interface.
- Passage display.
- Associated questions.
- Question navigation.
- Answer fields.
- Timer.
- Progress indicator.
- Persistent answers.
- Submission confirmation.
- Automatic scoring.

## 12.3 Full Mock Examination

The user can start a complete mock examination.

Requirements:

- Start both sections as one examination attempt.
- Follow the configured section order.
- Apply configured time limits.
- Preserve answers between sections.
- Prevent accidental loss of examination progress.
- Record the complete attempt.
- Calculate section and overall results.

Do not invent examination durations or rules. Store them as configurable examination settings.

---

# 13. Examination Interface Design

The interface should feel like a professional computer-based language examination.

Use a clean, minimal design.

Avoid excessive animations, unnecessary decoration, and dashboard-style cards inside the actual examination.

### Shared Interface

Include:

- Examination title.
- Section or part indicator.
- Countdown timer.
- Question navigation.
- Answer status.
- Progress indicator.
- Submit button.

### Listening Interface

Prioritize:

- Audio player.
- Instructions.
- Questions.
- Answer fields.
- Clear navigation.

### Reading Interface

Use a split-screen layout:

- Left panel: reading passage.
- Right panel: questions and answer fields.

The user should be able to scroll through the passage and questions independently.

Ensure that the interface works at common laptop screen sizes.

### Question Navigation

Use clear visual states:

- Unanswered.
- Answered.
- Current question.
- Flagged for review, if supported.

The user should be able to navigate directly to a question.

Do not lose answers when changing questions or parts.

### Examination Timer

The timer must:

- Use a reliable time source.
- Continue correctly during navigation.
- Persist the attempt state.
- Handle page refreshes.
- Handle temporary browser interruptions.
- Automatically submit when the configured time expires, if that is the configured examination rule.

Do not rely exclusively on a frontend countdown variable.

---

# 14. Question Rendering System

Create reusable question components.

Each question type must have its own appropriate rendering and response handling.

Examples:

| Question type | Candidate interaction |
|---|---|
| Single choice | Select one option |
| Multiple choice | Select permitted options |
| Gap filling | Enter text |
| Matching | Match items with options |
| Map labeling | Select or enter labels |
| Short answer | Enter a short response |

The system must preserve the source question's structure.

Do not convert all question types into multiple-choice questions.

Create a registry or equivalent extensible mechanism so new question types can be added without rewriting the examination engine.

---

# 15. Automatic Scoring

The backend must perform authoritative scoring.

Support:

- Single-choice comparison.
- Multiple-choice comparison.
- Matching.
- Fill-in-the-blank comparison.
- Map-label answers.
- Short-answer comparison where an exact objective key exists.

For text answers, consider:

- Case normalization.
- Leading and trailing spaces.
- Configured accepted alternatives.
- Punctuation handling where appropriate.

Do not automatically mark an answer correct merely because it resembles the expected answer.

Where a question has multiple accepted answers, store those alternatives explicitly.

Do not claim to implement an official CEFR score conversion unless the correct official scoring methodology has been supplied and implemented.

Initially, report:

- Correct answers.
- Incorrect answers.
- Unanswered questions.
- Raw score.
- Section score.

Keep scoring rules configurable.

---

# 16. Results Interface

After submission, show:

- Examination title.
- Completion date.
- Listening score.
- Reading score.
- Overall raw score.
- Correct answers.
- Incorrect answers.
- Unanswered questions.
- Question-by-question review.

Allow the user to review the correct answer after submission.

Do not expose answer keys before submission.

Store examination attempts so the user can review previous results.

---

# 17. Database Design

Create a proper relational data model.

At minimum, include:

### Examination
- ID.
- Title.
- Source document.
- Source format.
- Schema version.
- Status.
- Creation date.
- Approval date.

### Examination Section
- ID.
- Examination ID.
- Section type.
- Configuration.
- Time limit.

### Part
- ID.
- Section ID.
- Instructions.
- Ordering.

### Question
- ID.
- Part ID.
- Question number.
- Question type.
- Content.
- Options.
- Associated assets.
- Ordering.

### Answer Key
- ID.
- Question ID.
- Correct answer.
- Accepted alternatives.
- Scoring configuration.

### Asset
- ID.
- Examination ID.
- Asset type.
- Storage location.
- Original filename.
- Metadata.

### Examination Attempt
- ID.
- Examination ID.
- Mode.
- Start time.
- Submission time.
- Status.

### Candidate Response
- ID.
- Attempt ID.
- Question ID.
- Submitted response.

### Result
- ID.
- Attempt ID.
- Section scores.
- Overall raw score.
- Scoring details.

Use foreign keys, transactions, and appropriate indexes.

---

# 18. Security and Data Integrity

Although SAFFRON is a single-user application, security still matters.

Implement:

- File-type validation.
- File-size limits.
- Safe file naming.
- Protection against path traversal.
- Secure file handling.
- Input validation.
- Backend authorization boundaries.
- Protection of answer-key data.
- Safe error messages.
- Database transaction handling.
- Regular backups or an export mechanism.

Never trust frontend-submitted scores.

Never allow candidate-facing API endpoints to return correct answers before submission.

Do not send original examination documents to external services unless the user explicitly enables such a feature.

Prefer local processing.

---

# 19. User Interface and Visual Direction

Design SAFFRON as a modern, professional examination tool.

The visual identity should communicate precision, clarity, concentration, and reliability.

### Design principles

- Minimalist.
- Desktop-first.
- Clear typography.
- Consistent spacing.
- Restrained color palette.
- High readability.
- No unnecessary visual clutter.
- Accessible contrast.
- Responsive layout.

The dashboard and conversion interface can use a modern application layout.

The actual examination interface should be more restrained and distraction-free.

Keep components reusable and avoid duplicating UI logic.

Do not sacrifice usability for visual effects.

---

# 20. Error Handling

Every major operation must have clear error handling.

Examples:

- Unsupported file format.
- Corrupted PDF.
- Corrupted DOCX.
- Scanned document requiring OCR.
- Failed OCR.
- Missing answer key.
- Ambiguous answer-key layout.
- Missing listening audio.
- Unsupported question type.
- Missing image.
- Database failure.
- Failed examination submission.

Errors must be visible and understandable.

Do not silently discard extracted content.

If conversion is incomplete, mark it as incomplete rather than pretending it succeeded.

---

# 21. Development Methodology

Build SAFFRON incrementally.

Do not attempt to implement every feature in one generation.

Follow these phases.

## Phase 1 — Foundation

- Set up the repository.
- Configure frontend and backend.
- Configure database.
- Create storage services.
- Implement API communication.
- Build the initial dashboard.
- Establish project documentation.

Deliverable: Running application with a working frontend/backend connection.

## Phase 2 — Document Processing

- Implement PDF extraction.
- Implement DOCX extraction.
- Implement image extraction.
- Implement OCR fallback.
- Implement page and layout preservation.
- Create document-processing tests.

Deliverable: A working document extraction engine.

## Phase 3 — CEFR Parser

- Implement section recognition.
- Implement part recognition.
- Implement question recognition.
- Implement question-type classification.
- Implement answer-option extraction.
- Implement passage and question grouping.
- Implement map and image association.
- Implement answer-key extraction.
- Implement answer-key separation.

Deliverable: Structured examination JSON generated from real source documents.

## Phase 4 — Conversion Preview

- Build the conversion preview.
- Display extracted sections and questions.
- Display images and maps.
- Display audio status.
- Display answer-key information privately.
- Display extraction warnings.
- Implement correction tools.
- Implement approval and saving.

Deliverable: A functional PDF/DOCX-to-examination conversion workflow.

## Phase 5 — Reading Examination Engine

- Implement Reading interface.
- Implement passage rendering.
- Implement question rendering.
- Implement answer persistence.
- Implement timer.
- Implement navigation.
- Implement submission.
- Implement scoring.

Deliverable: A complete individual Reading examination.

## Phase 6 — Listening Examination Engine

- Implement audio playback.
- Implement Listening interface.
- Implement question navigation.
- Implement answer persistence.
- Implement timer.
- Implement submission.
- Implement scoring.

Deliverable: A complete individual Listening examination.

## Phase 7 — Full Mock Examination

- Combine Listening and Reading.
- Implement examination transitions.
- Implement shared attempt management.
- Implement complete submission.
- Implement combined results.

Deliverable: A complete Full Mock examination.

## Phase 8 — Quality Assurance

- Test real PDF files.
- Test real DOCX files.
- Test scanned documents.
- Test images and maps.
- Test answer-key extraction.
- Test all supported question types.
- Test examination navigation.
- Test browser refresh.
- Test timer behavior.
- Test scoring.
- Test data persistence.
- Fix discovered problems.

Deliverable: A stable, usable application.

---

# 22. Mandatory Testing Requirements

Use the supplied CEFR mock examination documents as real test fixtures when available.

In particular, test the parser against the provided CEFR MOCK 22 example.

Do not hardcode its questions or answers into the application.

The purpose is to prove that the parser can reconstruct the document, not to reproduce one particular test.

Verify:

1. Listening and Reading are identified separately.
2. Part headings are preserved.
3. Question numbering is correct.
4. Question groups remain intact.
5. Images and maps are preserved.
6. The answer-key section is identified.
7. Listening and Reading keys are separated correctly.
8. Answer keys are not included in candidate-facing data.
9. The reconstructed examination can be previewed.
10. An approved examination can be started.
11. Responses are saved.
12. Objective answers are scored correctly.

Create automated regression tests using the example document.

Also test with at least one additional examination to ensure the parser is not overfitted to one file.

If a document cannot be parsed reliably, explain exactly which structures failed.

Do not mark a test as passed merely because the application rendered a page.

---

# 23. Acceptance Criteria

SAFFRON is not considered functional until all of the following are true:

- A user can upload a real PDF.
- A user can upload a real DOCX.
- The backend extracts document content.
- The parser recognizes the CEFR structure.
- Questions are reconstructed in the correct order.
- Question types are correctly represented.
- Images and maps are preserved.
- Answer keys are extracted automatically.
- Listening and Reading answer keys remain separate.
- Correct answers are protected from candidates.
- A conversion preview is available.
- The user can approve and save an examination.
- The examination appears in the library.
- Individual Listening works.
- Individual Reading works.
- Full Mock works.
- Answers persist during an examination.
- Timers function correctly.
- Submission works.
- Scoring is performed by the backend.
- Results can be reviewed.
- Data persists after restarting the application.

Do not claim that an acceptance criterion is complete until it has been tested.

---

# 24. Instructions for the AI Coding Agent

Follow these rules throughout development.

1. Inspect the repository before making changes.
2. If no repository exists, initialize the project.
3. Create a clear implementation plan.
4. Implement one phase at a time.
5. Do not replace working functionality with mock data.
6. Do not create buttons that do nothing.
7. Do not use static JSON as a substitute for document processing.
8. Do not fake successful document conversion.
9. Do not expose answer keys in candidate-facing APIs.
10. Do not hardcode the contents of the sample examination.
11. Write tests alongside the implementation.
12. Run tests after significant changes.
13. Fix errors before moving to dependent phases.
14. Document important architectural decisions.
15. Keep the application runnable throughout development.
16. Do not introduce unnecessary services or dependencies.
17. Do not add multi-user functionality.
18. Do not use external AI APIs as a mandatory dependency for ordinary document conversion.
19. Do not invent missing examination content.
20. Clearly distinguish implemented functionality from planned functionality.

When something is ambiguous, inspect the source document and existing implementation before making assumptions.

If a technical decision materially affects the architecture, explain the alternatives and recommend one.

---

# 25. First Task — Start Here

Do not immediately generate the entire application.

Begin by doing the following:

**Step 1:** Inspect the development environment and repository.

**Step 2:** Produce a concise technical implementation plan.

**Step 3:** Define the initial database schema and examination JSON schema.

**Step 4:** Design the CEFR document-processing pipeline.

**Step 5:** Identify the libraries needed for PDF, DOCX, OCR, and asset extraction.

**Step 6:** Implement the initial project foundation.

**Step 7:** Create the first document-parser prototype.

The first major milestone is to successfully convert the supplied CEFR MOCK 22 document into structured examination data, including its question groups, visual assets, and separately extracted answer keys.

Only after this milestone works should you invest heavily in the examination interface.

## Final Product Principle

SAFFRON is fundamentally a document-to-examination conversion system with a computer-based examination engine.

The conversion engine is the foundation. The examination interface is the product experience built on top of it.

**Prioritize correctness, reliability, maintainability, and real functionality over speed of UI generation.**