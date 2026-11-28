import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { LibraryPage } from './pages/LibraryPage.tsx';
import { UploadPage } from './pages/UploadPage.tsx';
import { ConversionPreviewPage } from './pages/ConversionPreviewPage.tsx';
import { ExamRunnerPage } from './pages/ExamRunnerPage.tsx';
import { ResultsPage } from './pages/ResultsPage.tsx';
import { HistoryPage } from './pages/HistoryPage.tsx';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LibraryPage />} />
        <Route path="/upload" element={<UploadPage />} />
        <Route path="/conversions" element={<UploadPage />} />
        <Route path="/conversions/:examId" element={<ConversionPreviewPage />} />
        <Route path="/exam/:attemptId" element={<ExamRunnerPage />} />
        <Route path="/results/:attemptId" element={<ResultsPage />} />
        <Route path="/history" element={<HistoryPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
