// The book the lessons go with: "Sıfırdan İşlemciye", the author's Turkish digital design textbook (public repository
// SafakSahinn/sifirdan-islemciye). A lesson names the book sections it builds on (Lesson.book); the panel footer shows
// them and opens them in the system browser. Section numbers are the book's own (its table of contents); when the
// book grows and renumbers, the lessons' `book` entries follow.
import type { BookRef } from './types';

/** The built PDF of the book on GitHub (GitHub shows it in its viewer) */
export const BOOK_PDF_URL = 'https://github.com/SafakSahinn/sifirdan-islemciye/blob/master/latex/ana-kitap.pdf';

/** The book's repository */
export const BOOK_REPO_URL = 'https://github.com/SafakSahinn/sifirdan-islemciye';

/** Where a book reference opens */
export const bookUrl = (ref: BookRef): string => ref.url ?? BOOK_PDF_URL;

/** Only https links leave the app (a hand-written lesson file could name anything) */
export const isOpenableUrl = (url: string): boolean => {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
};
